import { z } from 'zod'
import { rateLimit } from 'express-rate-limit'
import sharp from 'sharp'
export const txt = (n) => z.string().trim().min(1).max(n)
export const region = z.enum([
  'კახეთი',
  'ქართლი',
  'იმერეთი',
  'რაჭა',
  'გურია',
  'სამეგრელო',
  'აჭარა',
  'ლეჩხუმი',
  'მესხეთი',
  'აფხაზეთი',
])
export function fail(status, message) {
  throw Object.assign(new Error(message), { status, exposeToUser: true })
}
export const limit = (n, windowMs = 60000) =>
  rateLimit({
    windowMs,
    limit: n,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: 'ძალიან ბევრი მოთხოვნაა. მოგვიანებით სცადე.' },
  })
export async function picture(raw) {
  if (
    typeof raw !== 'string' ||
    raw.length > 4400000 ||
    !/^data:image\/(jpeg|png|webp);base64,/.test(raw)
  )
    fail(400, 'ატვირთე JPG, PNG ან WebP ფოტო, მაქსიმუმ 3 მბ.')
  try {
    const source = sharp(Buffer.from(raw.split(',')[1], 'base64'), {
      limitInputPixels: 30000000,
    })
    if (!['jpeg', 'png', 'webp'].includes((await source.metadata()).format))
      throw Error()
    return await source
      .rotate()
      .resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer()
  } catch {
    fail(400, 'ფოტოს წაკითხვა ვერ მოხერხდა.')
  }
}
