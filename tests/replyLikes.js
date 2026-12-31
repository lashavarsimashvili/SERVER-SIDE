import assert from 'node:assert/strict'
import { Question } from '../src/models.js'

export async function checkReplyLikes(base, id, headers) {
  const json = { 'Content-Type': 'application/json' }
  const registration = await fetch(base + '/register', {
    method: 'POST',
    headers: json,
    body: JSON.stringify({
      name: 'Second voter',
      email: 'voter@example.test',
      password: 'OnlyTest123!',
    }),
  })
  assert.equal(registration.status, 201)
  const other = { ...json, Authorization: 'Bearer ' + (await registration.json()).token }
  const url = base + '/questions/' + id
  const inbox = base + '/notifications'
  const notices = async (viewer) => (await fetch(inbox, { headers: viewer })).json()
  assert.equal((await fetch(inbox)).status, 401)
  const read = async (headers) => (await (await fetch(url, { headers })).json()).replies
  const vote = (replyId, liked, headers) =>
    fetch(url + '/replies/' + replyId + '/like', {
      method: 'PUT', headers, body: JSON.stringify({ liked }),
    })

  for (const text of ['first', 'second']) {
    const posted = await fetch(url + '/replies', {
      method: 'POST', headers, body: JSON.stringify({ text }),
    })
    assert.equal(posted.status, 201)
  }
  // Replies written before votes were supported have no likes field.
  await Question.updateOne({ _id: id }, { $unset: { 'replies.1.likes': 1 } })
  const [first, second] = await read()
  assert.equal((await notices(headers)).unread, 0)
  assert.equal(second.likes, 0)
  assert.equal((await vote(second.id, true, json)).status, 401)
  assert.equal((await vote(second.id, 'yes', other)).status, 400)
  assert.equal((await vote('000000000000000000000000', true, other)).status, 404)
  const repeated = await Promise.all([vote(second.id, true, other), vote(second.id, true, other)])
  for (const response of repeated)
    assert.deepEqual(await response.json(), { liked: true, likes: 1 })

  const [winner] = await read(other)
  const alerts = await notices(headers)
  assert.equal(alerts.unread, 2)
  assert.deepEqual(alerts.items.map(n => n.kind).sort(), ['best', 'replyLike'])
  const liked = alerts.items.find(n => n.kind === 'replyLike')
  assert.equal(liked.actor, 'Second voter')
  assert.equal(liked.reply, second.id)
  assert.equal(liked.question, id)
  assert.equal((await notices(other)).unread, 0)
  const readUrl = inbox + '/' + liked.id + '/read'
  assert.equal((await fetch(readUrl, { method: 'PATCH', headers: other })).status, 404)
  assert.equal((await fetch(readUrl, { method: 'PATCH', headers })).status, 204)
  assert.equal((await notices(headers)).unread, 1)
  assert.equal(winner.id, second.id)
  assert.equal(winner.liked, true)
  assert.equal((await read())[0].liked, false)
  assert.equal((await read(headers))[0].liked, false)
  const list = await (await fetch(base + '/questions', { headers: other })).json()
  assert.deepEqual(list.items.find(q => q.id === id).replies[0], winner)

  await vote(first.id, true, headers)
  assert.equal((await read())[0].id, first.id)
  await vote(second.id, true, headers)
  assert.equal((await read())[0].likes, 2)
  await vote(second.id, false, other)
  assert.equal((await read())[0].id, first.id)
  assert.equal((await read(other))[1].liked, false)
  assert.equal((await read(headers))[1].liked, true)

  const removed = await fetch(url + '/replies/' + first.id, { method: 'DELETE', headers })
  assert.equal(removed.status, 204)
  assert.equal((await read())[0].id, second.id)
  assert.equal((await vote(first.id, true, headers)).status, 404)
  await vote(second.id, false, headers)
  assert.equal((await read())[0].likes, 0)
  assert.equal((await notices(headers)).items.length, 0)
  const likeQuestion = () => fetch(url + '/like', { method: 'PUT', headers: other })
  await likeQuestion()
  const firstLike = (await notices(headers)).items[0]
  assert.equal(firstLike.actor, 'Second voter')
  assert.equal(firstLike.kind, 'questionLike')
  await likeQuestion()
  assert.equal((await notices(headers)).unread, 0)
  await likeQuestion()
  const restored = await notices(headers)
  assert.equal(restored.items[0].id, firstLike.id)
  assert.equal(restored.unread, 0)
  await fetch(url + '/replies', {
    method: 'POST', headers: other, body: JSON.stringify({ text: 'new reply' }),
  })
  const commented = await notices(headers)
  assert.equal(commented.unread, 1)
  const comment = commented.items[0]
  assert.equal(comment.actor, 'Second voter')
  assert.equal(comment.kind, 'reply')
  assert.equal(comment.excerpt, 'new reply')
  assert.equal(comment.reply, (await read()).find(r => r.text === 'new reply').id)
  assert.equal((await fetch(inbox + '/read', { method: 'PATCH', headers: other })).status, 204)
  assert.equal((await notices(headers)).unread, 1)
  assert.equal((await fetch(inbox + '/read', { method: 'PATCH', headers })).status, 204)
  assert.equal((await notices(headers)).unread, 0)
  await fetch(url + '/replies/' + comment.reply, { method: 'DELETE', headers: other })
  assert.equal((await notices(headers)).items.length, 1)
  await fetch(url, { method: 'DELETE', headers })
  assert.equal((await notices(headers)).items.length, 0)
  console.log('Notifications: ownership, names, read status, deduplication and deletion OK')
  console.log('Reply likes: access, legacy data, duplicate votes, ranking, ties, unlike and deletion OK')
}
