import { vaziInstruction } from './vaziInstruction.js'
import { Router } from 'express'
import { GoogleGenAI } from '@google/genai'
import { z } from 'zod'
import { secure } from './auth.js'
import { limit, txt, picture, fail } from './shared.js'
export const services = Router()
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
const cache = new Map()
services.get('/weather/:city', async (req, res) => {
  const key = z.coerce.number().int().min(0).max(9).parse(req.params.city)
  const last = cache.get(key)
  if (last?.until > Date.now()) return res.json(last.value)
  const [latitude, longitude] = cities[key]
  const params = new URLSearchParams({
    latitude,
    longitude,
    current:
      'temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,is_day',
    daily: 'temperature_2m_max,weather_code',
    timezone: 'Asia/Tbilisi',
    forecast_days: 5,
  })
  try {
    const r = await fetch('https://api.open-meteo.com/v1/forecast?' + params, {
      signal: AbortSignal.timeout(10000),
    })
    if (!r.ok) throw Error()
    const { current, daily } = await r.json()
    const value = { current, daily }
    cache.set(key, { value, until: Date.now() + 900000 })
    res.json(value)
  } catch {
    fail(503, 'ამინდის მონაცემები დროებით მიუწვდომელია.')
  }
})
services.post('/assistant', secure, limit(8), async (req, res) => {
  const input = z
    .object({
      message: txt(1500),
      photo: z.string().optional(),
      history: z
        .array(z.object({ mine: z.boolean().default(false), text: txt(3000) }))
        .max(6)
        .default([]),
    })
    .safeParse(req.body)
  if (!input.success) {
    const field = input.error.issues[0].path[0]
    if (field === 'history') fail(400, 'ჩატის ისტორია ვერ წავიკითხე. განაახლე გვერდი და სცადე თავიდან.')
    if (field === 'photo') fail(400, 'ფოტოს ფორმატი არასწორია. სცადე სხვა ფოტო.')
    fail(400, 'შეკითხვა უნდა შეიცავდეს 1-დან 1500-მდე სიმბოლოს.')
  }
  const { message, photo, history } = input.data
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) fail(503, 'AI ასისტენტი ჯერ არ არის ჩართული.')
  const parts = [{ text: message }]
  if (photo)
    parts.push({
      inlineData: {
        mimeType: 'image/webp',
        data: (await picture(photo)).toString('base64'),
      },
    })
  try {
    const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: 45000 } })
    const result = await ai.models.generateContent({
      model: process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite',
      contents: [
        ...history.map((m) => ({
          role: m.mine ? 'user' : 'model',
          parts: [{ text: m.text }],
        })),
        { role: 'user', parts },
      ],
      config: {
        maxOutputTokens: 1600,
        systemInstruction: vaziInstruction,
      },
    })
    if (!result.text) throw Error()
    res.json({ text: result.text })
  } catch {
    fail(502, 'ასისტენტმა ვერ გიპასუხა. სცადე მოგვიანებით.')
  }
})
