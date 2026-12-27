import mongoose from 'mongoose'
import { Router } from 'express'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { secure, admin } from './auth.js'
import { txt, fail } from './shared.js'

const image = z.enum([
  'leaf',
  'purple',
  'white',
  'pink',
  'cut',
  'box',
  'people',
  'summer',
  'winter',
  'book',
  'hero',
])
const item = { title: txt(100), image, description: txt(6000) }
const definitions = {
  grapes: z.object({
    ...item,
    title: txt(60),
    region: txt(60),
    color: txt(35),
  }),
  articles: z.object({ ...item, category: txt(45), summary: txt(240) }),
  diseases: z.object({
    ...item,
    summary: txt(240),
    source: z.string().max(500).url().startsWith('https://'),
  }),
  tasks: z.object({
    month: z.number().int().min(1).max(12),
    title: txt(100),
    items: z
      .array(txt(140))
      .min(1)
      .max(8)
      .refine((a) => new Set(a).size === a.length),
  }),
}
export const collections = {}
for (const [key, definition] of Object.entries(definitions)) {
  const fields = Object.fromEntries(
    Object.keys(definition.shape).map((field) => [
      field,
      field === 'month' ? Number : field === 'items' ? [String] : String,
    ]),
  )
  const schema = new mongoose.Schema(
    { _id: String, order: Number, ...fields },
    { versionKey: false },
  )
  schema.index(key === 'tasks' ? { month: 1 } : { title: 1 }, { unique: true })
  collections[key] = mongoose.model('Guide_' + key, schema, key)
}
export async function seed(data) {
  for (const [key, rows] of Object.entries(data)) {
    const M = collections[key]
    await M.init()
    for (const [order, row] of rows.entries()) {
      const fields = definitions[key].parse(row)
      const _id = key + '-' + (order + 1)
      await M.updateOne(
        { _id },
        { $setOnInsert: { ...fields, order } },
        { upsert: true },
      )
    }
  }
}
export const catalog = Router()
catalog.get('/catalog', async (req, res) => {
  const entries = await Promise.all(
    Object.entries(collections).map(async ([k, M]) => [
      k,
      await M.find().sort({ order: 1, _id: 1 }).lean(),
    ]),
  )
  res.json(Object.fromEntries(entries))
})
catalog.use('/admin/catalog/:kind', secure, admin, (req, res, next) => {
  const key = req.params.kind
  if (!Object.hasOwn(collections, key)) fail(404, 'განყოფილება ვერ მოიძებნა.')
  req.kind = key
  next()
})
function read(req) {
  return definitions[req.kind].parse(req.body)
}
catalog.post('/admin/catalog/:kind', async (req, res) => {
  if (req.kind === 'tasks') fail(400, 'შეცვალე არსებული თვე.')
  res
    .status(201)
    .json(
      await collections[req.kind].create({
        ...read(req),
        _id: randomUUID(),
        order: Date.now(),
      }),
    )
})
catalog.put('/admin/catalog/:kind/:id', async (req, res) => {
  const fields = read(req)
  const filter = { _id: req.params.id }
  if (req.kind === 'tasks') filter.month = fields.month
  const result = await collections[req.kind].findOneAndUpdate(
    filter,
    { $set: fields },
    { returnDocument: 'after' },
  )
  if (!result) fail(404, 'ჩანაწერი ვერ მოიძებნა.')
  res.json(result)
})
catalog.delete('/admin/catalog/:kind/:id', async (req, res) => {
  const M = collections[req.kind]
  if (req.kind === 'tasks')
    fail(400, 'თვის წაშლა შეუძლებელია. შეცვალე სამუშაოების სია.')
  if (req.kind === 'grapes' && (await M.countDocuments()) <= 1)
    fail(409, 'უნდა დარჩეს ერთი ჯიში მაინც.')
  if (!(await M.findByIdAndDelete(req.params.id)))
    fail(404, 'ჩანაწერი ვერ მოიძებნა.')
  res.sendStatus(204)
})
