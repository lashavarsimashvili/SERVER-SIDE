import { z } from 'zod'
import { fail } from './shared.js'

const cities = [
  [41.92, 45.47],
  [41.98, 44.11],
  [42.27, 42.7],
  [42.52, 43.15],
  [41.92, 42.01],
  [42.51, 41.87],
  [41.6, 41.94],
  [42.65, 42.77],
  [41.64, 42.98],
  [43, 41.02],
]
const schema = z.object({
  current: z
    .object({
      temperature_2m: z.number(),
      relative_humidity_2m: z.number(),
      wind_speed_10m: z.number(),
      weather_code: z.number(),
      is_day: z.number(),
      time: z.string(),
    })
    .passthrough(),
  daily: z.object({
    time: z.array(z.string()).length(5),
    temperature_2m_max: z.array(z.number()).length(5),
    weather_code: z.array(z.number()).length(5),
  }),
})
const localDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Tbilisi',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
function condition(point) {
  const symbol =
    point.next_1_hours?.summary?.symbol_code ||
    point.next_6_hours?.summary?.symbol_code ||
    ''
  if (symbol.includes('thunder')) return 95
  if (/snow|sleet/.test(symbol)) return 73
  if (symbol.includes('rain')) return 63
  if (symbol.includes('fog')) return 45
  if (symbol.includes('clearsky')) return 0
  if (symbol.includes('fair')) return 1
  if (symbol.includes('partlycloudy')) return 2
  return 3
}
export function normalizeMet(payload, now) {
  const points = payload.properties.timeseries
  const nearest = points.reduce((a, b) =>
    Math.abs(Date.parse(a.time) - now) <= Math.abs(Date.parse(b.time) - now)
      ? a
      : b,
  )
  if (Math.abs(Date.parse(nearest.time) - now) > 7200000) throw Error('stale')
  const details = nearest.data.instant.details
  const daily = { time: [], temperature_2m_max: [], weather_code: [] }
  // MET Norway supplies forecast samples, not daily highs. Group by Georgian calendar date.
  for (let i = 0; i < 5; i++) {
    const date = localDate.format(now + i * 86400000)
    const group = points.filter(
      (p) => localDate.format(Date.parse(p.time)) === date,
    )
    if (!group.length) throw Error('missing day')
    const high = group.reduce((a, b) =>
      a.data.instant.details.air_temperature >
      b.data.instant.details.air_temperature
        ? a
        : b,
    )
    daily.time.push(date)
    daily.temperature_2m_max.push(high.data.instant.details.air_temperature)
    daily.weather_code.push(condition(high.data))
  }
  const symbol = nearest.data.next_1_hours?.summary?.symbol_code || ''
  return {
    current: {
      time: nearest.time,
      temperature_2m: details.air_temperature,
      relative_humidity_2m: Math.round(details.relative_humidity),
      wind_speed_10m: Math.round(details.wind_speed * 36) / 10,
      weather_code: condition(nearest.data),
      is_day: symbol.endsWith('_night') ? 0 : 1,
    },
    daily,
  }
}

const maxCacheAge = 60 * 60 * 1000
function retryTime(header, now) {
  const until = /^\d+$/.test(header)
    ? now + Number(header) * 1000
    : Date.parse(header)
  return Number.isFinite(until) && until > now ? until : now + 5 * 60000
}

export function createWeather(request = fetch, clock = Date.now) {
  const cache = new Map(),
    pending = new Map()
  // All regions share this server's upstream rate limits.
  const retryAfter = new Map()
  async function load(city) {
    const [latitude, longitude] = cities[city]
    const params = new URLSearchParams({
      latitude,
      longitude,
      current:
        'temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,is_day',
      daily: 'temperature_2m_max,weather_code',
      timezone: 'Asia/Tbilisi',
      forecast_days: 5,
    })
    const urls = [
      ['open-meteo', 'https://api.open-meteo.com/v1/forecast?' + params],
      [
        'met.no',
        'https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=' +
          latitude +
          '&lon=' +
          longitude,
      ],
    ]
    for (const [source, url] of urls) {
      if (retryAfter.get(source) > clock()) continue
      try {
        const response = await request(url, {
          headers: {
            'User-Agent':
              'MevenakhisGzamkvlevi/1.0 https://github.com/lashavarsimashvili/SERVER-SIDE',
          },
          signal: AbortSignal.timeout(4000),
        })
        if (!response.ok) {
          if (response.status === 429) {
            const until = retryTime(response.headers.get('retry-after'), clock())
            retryAfter.set(source, Math.max(retryAfter.get(source) || 0, until))
          }
          console.warn('weather', city, source, 'HTTP', response.status)
          continue
        }
        const raw = await response.json()
        const now = clock()
        const value = {
          ...schema.parse(source === 'met.no' ? normalizeMet(raw, now) : raw),
          source,
        }
        const expires = Date.parse(response.headers.get('expires')) || 0
        if (value.daily.time[0] !== localDate.format(now))
          throw Error('wrong day')
        cache.set(city, {
          value,
          fetchedAt: now,
          until: Math.max(now + 900000, expires),
        })
        return value
      } catch (e) {
        console.warn('weather', city, source, e.cause?.code || e.name)
      }
    }
    // A brief outage should not discard a recent result for the same Georgian day.
    const last = cache.get(city)
    const now = clock()
    if (
      last &&
      now - last.fetchedAt < maxCacheAge &&
      last.value.daily.time[0] === localDate.format(now)
    ) {
      return {
        ...last.value,
        stale: true,
        fetchedAt: new Date(last.fetchedAt).toISOString(),
      }
    }
    fail(503, 'ამინდის მონაცემები დროებით მიუწვდომელია.')
  }
  return async function getWeather(id) {
    const city = z.coerce
      .number()
      .int()
      .min(0)
      .max(cities.length - 1)
      .parse(id)
    const hit = cache.get(city)
    if (
      hit?.until > clock() &&
      hit.value.daily.time[0] === localDate.format(clock())
    )
      return hit.value
    if (!pending.has(city))
      pending.set(
        city,
        load(city).finally(() => pending.delete(city)),
      )
    return pending.get(city)
  }
}
export const getWeather = createWeather()
