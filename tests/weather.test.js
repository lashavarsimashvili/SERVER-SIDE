import test from 'node:test'
import assert from 'node:assert/strict'
import { createWeather, normalizeMet } from '../src/weather.js'
const metData = (now) => ({
  properties: {
    timeseries: Array.from({ length: 121 }, (_, i) => ({
      time: new Date(now + i * 3600000).toISOString(),
      data: {
        instant: {
          details: {
            air_temperature: i % 24,
            relative_humidity: 60.1,
            wind_speed: 5,
          },
        },
        next_1_hours: { summary: { symbol_code: 'rain_night' } },
      },
    })),
  },
})
test('Georgian day boundaries, wind speed, humidity and symbols', () => {
  const now = Date.parse('2026-12-28T19:00:00Z')
  const w = normalizeMet(metData(now), now)
  assert.equal(w.current.wind_speed_10m, 18)
  assert.equal(w.current.relative_humidity_2m, 60)
  assert.equal(w.current.is_day, 0)
  assert.equal(w.current.weather_code, 63)
  assert.deepEqual(w.daily.time, [
    '2026-12-28',
    '2026-12-29',
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
  ])
  assert.deepEqual(w.daily.temperature_2m_max, [0, 23, 23, 23, 23])
})
test('Upstream failure falls back once and caches Kakheti', async () => {
  let calls = 0
  const load = createWeather(async (url) => {
    calls++
    if (url.includes('open-meteo')) return new Response(null, { status: 503 })
    assert.match(url, /lat=41.92&lon=45.47/)
    return Response.json(metData(Date.now()))
  })
  const [a, b] = await Promise.all([load('0'), load(0)])
  assert.equal(a.source, 'met.no')
  assert.equal(a, b)
  await load(0)
  assert.equal(calls, 2)
})
test('429 skips the rate-limited provider for other regions until Retry-After', async () => {
  let now = Date.parse('2026-12-28T12:00:00Z')
  let attempts = 0
  const load = createWeather(
    async (url) => {
      if (url.includes('open-meteo')) {
        if (++attempts === 1)
          return new Response(null, {
            status: 429,
            headers: { 'Retry-After': '60' },
          })
        return Response.json(normalizeMet(metData(now), now))
      }
      return Response.json(metData(now))
    },
    () => now,
  )
  assert.equal((await load(0)).source, 'met.no')
  now += 59000
  assert.equal((await load(1)).source, 'met.no')
  assert.equal(attempts, 1)
  now += 1000
  assert.equal((await load(2)).source, 'open-meteo')
  assert.equal(attempts, 2)
})
test('Reject missing data and recover on retry', async () => {
  let valid = false
  const load = createWeather(async () =>
    Response.json(valid ? normalizeMet(metData(Date.now()), Date.now()) : {}),
  )
  await assert.rejects(load(0), { status: 503 })
  valid = true
  assert.equal((await load(0)).source, 'open-meteo')
  await assert.rejects(load(10))
})
test('both providers down: only return recent same-day data for the requested region', async () => {
  const initial = Date.parse('2026-12-28T12:00:00Z')
  let now = initial
  let down = false
  const load = createWeather(
    async () =>
      down
        ? new Response(null, { status: 503 })
        : Response.json(normalizeMet(metData(now), now)),
    () => now,
  )
  const first = await load(0)
  down = true
  now += 16 * 60000
  const recent = await load(0)
  assert.equal(recent.stale, true)
  assert.equal(recent.fetchedAt, new Date(initial).toISOString())
  assert.deepEqual(recent.daily, first.daily)
  await assert.rejects(load(1), { status: 503 })
  now = initial + 3600000
  await assert.rejects(load(0), { status: 503 })
  down = false
  now = Date.parse('2026-12-28T19:55:00Z')
  assert.equal((await load(0)).stale, undefined)
  down = true
  now += 6 * 60000
  await assert.rejects(load(0), { status: 503 })
})
