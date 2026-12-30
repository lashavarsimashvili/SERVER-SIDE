import { getWeather } from './weather.js'
import { vaziInstruction } from './vaziInstruction.js'
import { Router } from 'express'
import { GoogleGenAI } from '@google/genai'
import { z } from 'zod'
import { secure } from './auth.js'
import { getUsage, reserveAI } from './aiUsage.js'
import { limit, txt, picture, fail } from './shared.js'
export const services = Router()
services.get('/weather/:city', async (req, res) => {
  res.json(await getWeather(req.params.city))
})
services.get('/assistant/usage', secure, async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await getUsage(req.user.id))
})
services.post('/assistant', secure, limit(8), async (req, res) => {
  const input = z
    .object({
      message: txt(1500),
      photo: z.string().min(1).max(4400000).optional(),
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
  const slot = await reserveAI(req.user.id, Boolean(photo))
  if (slot.retryAfter)
    return res
      .set('Retry-After', String(slot.retryAfter))
      .status(429)
      .json(slot)
  let text
  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { timeout: 45000, retryOptions: { attempts: 1 } },
    })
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
    text = result.text
  } catch {
    // A failure or timeout after dispatch can still consume provider quota.
    text = null
  } finally {
    await slot
      .release()
      .catch(() => console.error('AI usage lock release failed'))
  }
  if (!text)
    return res.status(502).json({
      message: 'ასისტენტმა ვერ გიპასუხა. სცადე მოგვიანებით.',
      usage: slot.usage,
    })
  res.json({ text, usage: slot.usage })
})
