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
  assert.equal(second.likes, 0)
  assert.equal((await vote(second.id, true, json)).status, 401)
  assert.equal((await vote(second.id, 'yes', other)).status, 400)
  assert.equal((await vote('000000000000000000000000', true, other)).status, 404)
  const repeated = await Promise.all([vote(second.id, true, other), vote(second.id, true, other)])
  for (const response of repeated)
    assert.deepEqual(await response.json(), { liked: true, likes: 1 })

  const [winner] = await read(other)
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
  console.log('Reply likes: access, legacy data, duplicate votes, ranking, ties, unlike and deletion OK')
}
