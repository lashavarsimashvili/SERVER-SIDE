import { Router } from 'express'
import mongoose from 'mongoose'
import { z } from 'zod'
import { secure } from './auth.js'
import { fail } from './shared.js'

const { Schema } = mongoose
const user = { type: Schema.Types.ObjectId, ref: 'User' }
const schema = new Schema({
  recipient: { ...user, required: true },
  actor: user,
  question: { type: Schema.Types.ObjectId, ref: 'Question', required: true },
  reply: Schema.Types.ObjectId,
  kind: { type: String, enum: ['reply', 'questionLike', 'replyLike', 'best'], required: true },
  excerpt: String,
  active: { type: Boolean, default: true },
  read: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
})
schema.index({ question: 1, reply: 1, kind: 1, actor: 1 }, { unique: true })
schema.index({ recipient: 1, active: 1, _id: -1 })
schema.index({ recipient: 1, active: 1, read: 1 })
const Notice = mongoose.model('Notification', schema)

// Keep one event per actor and target. A re-like restores it without
// changing its original date or making it unread again.
export async function recordNotice(kind, question, actor, reply, active = true) {
  const recipient = kind === 'reply' || !reply ? question.owner : reply.owner
  if (actor && recipient.equals(actor)) return
  const key = { kind, question: question._id, actor, reply: reply?._id ?? null }
  if (!active) {
    await Notice.updateOne(key, { $set: { active: false, read: true } })
    return
  }
  await Notice.updateOne(key, {
    $set: { active: true },
    $setOnInsert: { recipient, excerpt: reply?.text.slice(0, 120) },
  }, { upsert: true })
}

export async function syncBest(question, actor) {
  let best
  for (const r of question.replies) {
    if (r.likes.length > (best?.likes.length ?? 0)) best = r
  }
  await Notice.updateMany(
    { question: question._id, kind: 'best', active: true, reply: { $ne: best?._id ?? null } },
    { $set: { active: false, read: true } },
  )
  if (best && !best.owner.equals(actor))
    await recordNotice('best', question, null, best)
}

export function removeNotices(question, reply) {
  return Notice.deleteMany(reply ? { question, reply } : { question })
}

export const notifications = Router()
notifications.get('/notifications', secure, async (req, res) => {
  const before = z.string().regex(/^[a-f\d]{24}$/i).optional().parse(req.query.before)
  const owner = { recipient: req.user._id, active: true }
  const [rows, unread] = await Promise.all([
    Notice.find(before ? { ...owner, _id: { $lt: before } } : owner)
      .sort('-_id').limit(21)
      .populate('actor', 'name').populate('question', 'title'),
    Notice.countDocuments({ ...owner, read: false }),
  ])
  const items = rows.slice(0, 20).filter(n => n.question).map(n => ({
    id: n.id,
    actor: n.actor?.name,
    kind: n.kind,
    question: n.question.id,
    title: n.question.title,
    reply: n.reply,
    excerpt: n.excerpt,
    read: n.read,
    createdAt: n.createdAt,
  }))
  res.set('Cache-Control', 'private, no-store').json({
    items, unread, next: rows.length > 20 ? rows[19].id : null,
  })
})
notifications.patch('/notifications/read', secure, async (req, res) => {
  await Notice.updateMany(
    { recipient: req.user._id, active: true, read: false },
    { $set: { read: true } },
  )
  res.sendStatus(204)
})
notifications.patch('/notifications/:id/read', secure, async (req, res) => {
  const result = await Notice.updateOne(
    { _id: req.params.id, recipient: req.user._id, active: true },
    { $set: { read: true } },
  )
  if (!result.matchedCount) fail(404, 'შეტყობინება ვერ მოიძებნა.')
  res.sendStatus(204)
})
