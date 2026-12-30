import mongoose from 'mongoose'
import { z } from 'zod'

// A bounded document per day lets a single write enforce both budgets, even
// when several server processes share the database. Only server IDs are keys.
const usageSchema = new mongoose.Schema(
  {
    _id: String,
    total: Number,
    accounts: mongoose.Schema.Types.Mixed,
    expiresAt: { type: Date, expires: 0 },
  },
  { versionKey: false },
)
const Usage = mongoose.model('AiUsage', usageSchema, 'ai_usage')

const setting = (fallback, max) =>
  z.coerce.number().int().min(0).max(max).default(fallback)
const config = z.object({
  AI_USER_PER_MINUTE: setting(3, 60),
  AI_USER_PER_DAY: setting(20, 10000),
  AI_PHOTOS_PER_DAY: setting(5, 10000),
  AI_SITE_PER_DAY: setting(200, 10000),
})
const tbilisi = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tbilisi' })
const minute = 60000
const dayMs = 86400000

async function read(userId) {
  const parsed = config.safeParse(process.env)
  if (!parsed.success) throw new Error('Invalid AI quota configuration')
  const limits = parsed.data
  const now = Date.now()
  const day = tbilisi.format(now)
  const resetAt = Date.parse(day + 'T00:00:00+04:00') + dayMs
  const key = 'accounts.' + userId
  const doc = await Usage.findById(day)
    .select({ total: 1, [key]: 1 })
    .lean()
  const account = doc?.accounts?.[userId]
  return { day, resetAt, key, doc, account, limits, now }
}

function status({ doc, account, resetAt, limits }) {
  const siteRemaining = limits.AI_SITE_PER_DAY - (doc?.total ?? 0)
  const remaining = Math.max(
    0,
    Math.min(siteRemaining, limits.AI_USER_PER_DAY - (account?.used ?? 0)),
  )
  return {
    remaining,
    photosRemaining: Math.min(
      remaining,
      Math.max(0, limits.AI_PHOTOS_PER_DAY - (account?.photos ?? 0)),
    ),
    siteFull: siteRemaining <= 0,
    resetAt,
  }
}

export async function getUsage(userId) {
  return status(await read(userId))
}

export async function reserveAI(userId, withPhoto) {
  const state = await read(userId)
  const { day, resetAt, key, doc, account, limits, now } = state
  let usage = status(state)
  function deny(message, until = resetAt) {
    const retryAfter = Math.max(1, Math.ceil((until - now) / 1000))
    return { message, usage, retryAfter }
  }

  if (usage.siteFull)
    return deny(
      'ვაზი AI-ის საერთო დღიური ლიმიტი ამოიწურა. სცადე თბილისის დროით 00:00-ის შემდეგ.',
    )
  if (!usage.remaining)
    return deny('დღიური ლიმიტი ამოწურე. სცადე თბილისის დროით 00:00-ის შემდეგ.')
  if (withPhoto && !usage.photosRemaining)
    return deny(
      'ფოტოების დღიური ლიმიტი ამოწურე. ტექსტური კითხვის დასმა ისევ შეგიძლია.',
    )
  if (!limits.AI_USER_PER_MINUTE)
    return deny('ვაზი AI დროებით გამორთულია.', now + minute)
  // Midnight resets daily counts, but not a call still in flight or the last 60 seconds.
  let activity = account
  if (!activity && now - (resetAt - dayMs) < minute) {
    const yesterday = await Usage.findById(tbilisi.format(now - dayMs))
      .select({ [key]: 1 })
      .lean()
    activity = yesterday?.accounts?.[userId]
  }
  if (activity?.busyUntil > now)
    return deny('დაელოდე წინა შეკითხვის პასუხს.', now + 2000)
  const recent = (activity?.recent ?? []).filter((t) => t > now - minute)
  if (recent.length >= limits.AI_USER_PER_MINUTE) {
    const next = recent[recent.length - limits.AI_USER_PER_MINUTE] + minute
    const seconds = Math.ceil((next - now) / 1000)
    return deny('წუთის ლიმიტი ამოწურე. სცადე ' + seconds + ' წამში.', next)
  }

  if (!doc) {
    await Usage.updateOne(
      { _id: day },
      { $setOnInsert: { total: 0, expiresAt: new Date(resetAt + 3600000) } },
      { upsert: true },
    )
  }
  const nextAccount = {
    used: (account?.used ?? 0) + 1,
    photos: (account?.photos ?? 0) + Number(withPhoto),
    recent: [...recent, now],
    busyUntil: now + minute,
  }
  // Compare the user's counter as well as the global budget. Only the
  // winning request may call Gemini. An abandoned lock expires automatically.
  const updated = await Usage.findOneAndUpdate(
    {
      _id: day,
      total: { $lt: limits.AI_SITE_PER_DAY },
      [key + '.used']: account?.used ?? null,
    },
    { $inc: { total: 1 }, $set: { [key]: nextAccount } },
    { returnDocument: 'after', projection: { total: 1 } },
  ).lean()
  if (!updated) {
    usage = await getUsage(userId)
    if (usage.siteFull || !usage.remaining)
      return deny(
        'დღიური ლიმიტი ამოიწურა. სცადე თბილისის დროით 00:00-ის შემდეგ.',
      )
    return deny('დაელოდე წინა შეკითხვის პასუხს.', now + 2000)
  }

  return {
    usage: status({ ...state, doc: updated, account: nextAccount }),
    release: () =>
      Usage.updateOne(
        { _id: day, [key + '.used']: nextAccount.used },
        { $unset: { [key + '.busyUntil']: 1 } },
      ),
  }
}
