import { getWeather } from './weather.js'
import { vaziInstruction } from './vaziInstruction.js'
import { Router } from 'express'
import { GoogleGenAI } from '@google/genai'
import { z } from 'zod'
import { secure } from './auth.js'
import { limit, txt, picture, fail } from './shared.js'
export const services = Router()
services.get('/weather/:city', async (req, res) => {
  res.json(await getWeather(req.params.city))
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
    if (field === 'history')
      fail(
        400,
        'ჩატის ისტორია ვერ წავიკითხე. განაახლე გვერდი და სცადე თავიდან.',
      )
    if (field === 'photo')
      fail(400, 'ფოტოს ფორმატი არასწორია. სცადე სხვა ფოტო.')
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
