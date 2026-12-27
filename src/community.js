import { Router } from 'express'
import { z } from 'zod'
import { Question, Listing, present } from './models.js'
import { secure } from './auth.js'
import { txt, region, fail, picture, limit } from './shared.js'
const common = z.object({
  title: txt(105),
  body: txt(1600),
  region,
  photo: z.string().nullable().optional(),
})
const schemas = {
  questions: common.extend({
    category: z.enum(['მოვლა', 'რთველი', 'ჯიშები', 'სხვა']),
  }),
  listings: common.extend({
    category: z.enum(['ღვინო', 'ყურძენი']),
    price: z.number().positive().max(10000000),
    contact: txt(120).refine(
      (s) =>
        /^\+?[\d ()-]{8,24}$/.test(s) ||
        z.string().email().safeParse(s).success,
    ),
  }),
}
export const community = Router()
const write = limit(30)
for (const [path, Model] of Object.entries({
  questions: Question,
  listings: Listing,
})) {
  const route = '/' + path
  const load = (q) =>
    Model === Question
      ? q.populate('owner', 'name').populate('replies.owner', 'name')
      : q.populate('owner', 'name')
  const owned = (req) => ({
    _id: req.params.id,
    ...(req.user.role === 'admin' ? {} : { owner: req.user.id }),
  })
  async function fields(req) {
    const { photo, ...fields } = schemas[path].parse(req.body)
    if (photo !== undefined) {
      fields.photo = photo ? await picture(photo) : null
      fields.hasPhoto = !!photo
    }
    return fields
  }
  function found(d) {
    if (!d) fail(404, 'ჩანაწერი მიუწვდომელია.')
    return d
  }
  community.get(route, async (req, res) => {
    const page = z.coerce
      .number()
      .int()
      .min(1)
      .max(10000)
      .parse(req.query.page ?? 1)
    const list = await load(
      Model.find()
        .sort('-createdAt -_id')
        .skip((page - 1) * 30)
        .limit(31),
    )
    res.json({ items: list.slice(0, 30).map(present), more: list.length > 30 })
  })
  community.get(route + '/:id/image', async (req, res) => {
    const d = await Model.findById(req.params.id).select('+photo')
    if (!d?.photo) fail(404, 'ფოტო ვერ მოიძებნა.')
    res
      .set('Cross-Origin-Resource-Policy', 'cross-origin')
      .type('webp')
      .send(d.photo)
  })
  community.get(route + '/:id', async (req, res) =>
    res.json(present(found(await load(Model.findById(req.params.id))))),
  )
  community.post(route, secure, write, async (req, res) => {
    const d = await Model.create({ ...(await fields(req)), owner: req.user.id })
    res.status(201).json(present(await load(Model.findById(d.id))))
  })
  community.put(route + '/:id', secure, write, async (req, res) => {
    const d = await load(
      Model.findOneAndUpdate(
        owned(req),
        { $set: await fields(req) },
        { returnDocument: 'after' },
      ),
    )
    res.json(present(found(d)))
  })
  community.delete(route + '/:id', secure, async (req, res) => {
    found(await Model.findOneAndDelete(owned(req)))
    res.sendStatus(204)
  })
}
community.post('/questions/:id/replies', secure, write, async (req, res) => {
  const text = txt(1600).parse(req.body?.text)
  const d = await Question.findOneAndUpdate(
    { _id: req.params.id, 'replies.499': { $exists: false } },
    { $push: { replies: { owner: req.user.id, text } } },
  )
  if (!d) fail(409, 'კითხვა დახურულია ან წაშლილია.')
  res.sendStatus(201)
})
community.delete('/questions/:id/replies/:reply', secure, async (req, res) => {
  const d = await Question.updateOne(
    { _id: req.params.id },
    {
      $pull: {
        replies: {
          _id: req.params.reply,
          ...(req.user.role === 'admin' ? {} : { owner: req.user.id }),
        },
      },
    },
  )
  if (!d.modifiedCount) fail(404, 'პასუხი მიუწვდომელია.')
  res.sendStatus(204)
})
community.put('/questions/:id/like', secure, async (req, res) => {
  const id = req.user._id
  const d = await Question.findByIdAndUpdate(
    req.params.id,
    [
      {
        $set: {
          likes: {
            $cond: [
              { $in: [id, '$likes'] },
              { $setDifference: ['$likes', [id]] },
              { $setUnion: ['$likes', [id]] },
            ],
          },
        },
      },
    ],
    { updatePipeline: true, returnDocument: 'after' },
  )
  if (!d) fail(404, 'კითხვა ვერ მოიძებნა.')
  res.json({ liked: d.likes.includes(id), likes: d.likes.length })
})
