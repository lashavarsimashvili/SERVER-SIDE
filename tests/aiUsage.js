import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { getUsage, reserveAI } from '../src/aiUsage.js'

// Run against tests/run.js's isolated database. Only the local Express
// requests use the network. The SDK receives a synthetic response.
export async function checkAiUsage(base, headers, photo, userId) {
  const localFetch = globalThis.fetch
  const post = (body) =>
    localFetch(base + '/assistant', {
      headers,
      method: 'POST',
      body: JSON.stringify(body),
    })
  const get = () => localFetch(base + '/assistant/usage', { headers })
  const newid = () => new mongoose.Types.ObjectId().toString()
  const counters = mongoose.connection.collection('ai_usage')
  const saved = { ...process.env }
  let calls = 0
  try {
    Object.assign(process.env, {
      GEMINI_API_KEY: 'only-for-mocked-requests',
      AI_USER_PER_MINUTE: '3',
      AI_USER_PER_DAY: '20',
      AI_PHOTOS_PER_DAY: '5',
      AI_SITE_PER_DAY: '200',
    })
    globalThis.fetch = async () => {
      calls++
      if (calls === 2)
        return Response.json(
          { error: { message: 'temporary' } },
          { status: 503 },
        )
      return Response.json({
        candidates: [
          { content: { role: 'model', parts: [{ text: 'test reply' }] } },
        ],
      })
    }
    assert.equal((await localFetch(base + '/assistant/usage')).status, 401)
    const initial = await (await get()).json()
    assert.equal(initial.remaining, 20)
    assert.equal(initial.photosRemaining, 5)
    assert.equal(
      new Date(initial.resetAt).toISOString().slice(11),
      '20:00:00.000Z',
    )
    assert.equal(await counters.countDocuments(), 0)

    assert.equal(
      (await post({ message: 'test', photo: 'invalid' })).status,
      400,
    )
    assert.equal(await counters.countDocuments(), 0)
    process.env.AI_PHOTOS_PER_DAY = '1'
    const answer = await post({ message: 'test photo', photo })
    assert.equal(answer.status, 200)
    const { text, usage } = await answer.json()
    assert.equal(text, 'test reply')
    assert.equal(usage.remaining, 19)
    assert.equal(usage.photosRemaining, 0)
    const blocked = await post({ message: 'another photo', photo })
    assert.equal(blocked.status, 429)
    assert.ok(Number(blocked.headers.get('retry-after')) > 0)
    assert.equal(calls, 1)
    assert.equal((await post({ message: 'text only' })).status, 502)
    assert.equal(calls, 2)
    assert.equal((await post({ message: 'text again' })).status, 200)
    assert.equal(calls, 3)
    assert.equal((await (await get()).json()).remaining, 17)
    const burst = await reserveAI(userId, false)
    assert.ok(burst.retryAfter > 0 && burst.retryAfter <= 60)
    assert.match(burst.message, /წუთის/)

    const other = newid()
    process.env.AI_USER_PER_DAY = '2'
    const simultaneous = await Promise.all(
      Array.from({ length: 4 }, () => reserveAI(other, false)),
    )
    const winners = simultaneous.filter((r) => r.release)
    assert.equal(winners.length, 1)
    assert.ok((await reserveAI(other, false)).retryAfter)
    await winners[0].release()
    const last = await reserveAI(other, false)
    assert.equal(last.usage.remaining, 0)
    await last.release()
    assert.ok((await reserveAI(other, false)).retryAfter)
    assert.equal((await getUsage(newid())).remaining, 2)

    // One site-wide slot left. Two different users race for it.
    process.env.AI_SITE_PER_DAY = '6'
    const both = await Promise.all([
      reserveAI(newid(), false),
      reserveAI(newid(), false),
    ])
    assert.equal(both.filter((r) => r.release).length, 1)
    assert.equal(both.filter((r) => r.retryAfter).length, 1)
    await both.find((r) => r.release).release()
    assert.equal((await getUsage(newid())).siteFull, true)
    const stored = await counters.findOne()
    assert.equal(stored.total, 6)
    assert.doesNotMatch(
      JSON.stringify(stored),
      /test photo|data:image|test reply/,
    )
    assert.ok(
      (await counters.indexes()).some(
        (i) => i.key.expiresAt && i.expireAfterSeconds === 0,
      ),
    )

    const now = Date.now
    try {
      const late = newid()
      process.env.AI_SITE_PER_DAY = '7'
      process.env.AI_USER_PER_MINUTE = '1'
      Date.now = () => initial.resetAt - 10000
      const pending = await reserveAI(late, false)
      assert.equal(pending.usage.siteFull, true)
      Date.now = () => initial.resetAt + 1000
      assert.equal((await getUsage(late)).remaining, 2)
      assert.match((await reserveAI(late, false)).message, /წინა შეკითხვის/)
      await pending.release()
      assert.equal((await reserveAI(late, false)).retryAfter, 49)
      Date.now = () => initial.resetAt + 51000
      const tomorrow = await reserveAI(late, false)
      assert.equal(tomorrow.usage.remaining, 1)
      await tomorrow.release()
    } finally {
      Date.now = now
    }
    console.log(
      'AI limits OK: authentication, photos, retry, minute, user, concurrent calls, site',
    )
  } finally {
    globalThis.fetch = localFetch
    for (const key of [
      'GEMINI_API_KEY',
      'AI_USER_PER_MINUTE',
      'AI_USER_PER_DAY',
      'AI_PHOTOS_PER_DAY',
      'AI_SITE_PER_DAY',
    ]) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  }
}
