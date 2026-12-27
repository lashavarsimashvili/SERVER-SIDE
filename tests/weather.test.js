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
