import { seed } from '../src/catalog.js'
import data from '../src/guide.json' with { type: 'json' }
import newman from 'newman'
import { checkAiUsage } from './aiUsage.js'
import { checkReplyLikes } from './replyLikes.js'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { randomBytes } from 'node:crypto'
import mongoose from 'mongoose'
import { buildApp } from '../src/app.js'
import { User } from '../src/models.js'
import assert from 'node:assert/strict'
import sharp from 'sharp'
process.env.JWT_SECRET = randomBytes(48).toString('hex')
delete process.env.GEMINI_API_KEY
const db = await MongoMemoryServer.create({
  binary: { version: '8.0.12', downloadDir: './node_modules/.cache/mongo' },
})
await mongoose.connect(db.getUri())
const server = buildApp().listen(0, '127.0.0.1')
await new Promise((resolve) => server.once('listening', resolve))
const base = 'http://127.0.0.1:' + server.address().port + '/api'
try {
  const summary = await new Promise((resolve, reject) =>
    newman.run(
      {
        collection: 'tests/Vazi.postman_collection.json',
        envVar: [{ key: 'base', value: base }],
        reporters: ['cli'],
        reporter: {
          cli: { noSummary: true, noAssertions: true, noConsole: true },
        },
      },
      (err, result) => (err ? reject(err) : resolve(result)),
    ),
  )
  console.log(
    'Postman failures:',
    summary.run.failures.map((f) => f.error.message),
  )
  assert.equal(summary.run.failures.length, 0)
  const users = await User.find()
  assert.equal(users.length, 2)
  users[0].role = 'admin'
  await users[0].save()
  const login = await fetch(base + '/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: users[0].email, password: 'OnlyTest123!' }),
  })
  const headers = {
    Authorization: 'Bearer ' + (await login.json()).token,
    'Content-Type': 'application/json',
  }
  assert.equal((await fetch(base + '/admin/users', { headers })).status, 200)
  assert.equal(
    (
      await fetch(base + '/admin/users/' + users[1].id, {
        headers,
        method: 'PATCH',
        body: '{"blocked":true}',
      })
    ).status,
    200,
  )
  await seed(data)
  await seed(data)
  const guide = await (await fetch(base + '/catalog')).json()
  for (const key of Object.keys(data)) {
    assert.equal(guide[key].length, data[key].length)
    for (const [i, entry] of guide[key].entries()) {
      const { _id, order, ...fields } = entry
      assert.deepEqual(fields, data[key][i])
    }
  }
  const url = base + '/admin/catalog/grapes'
  const create = { ...data.grapes[0], title: 'test grape' }
  const payload = { method: 'POST', headers, body: JSON.stringify(create) }
  assert.equal(
    (
      await fetch(url, {
        ...payload,
        headers: { 'Content-Type': 'application/json' },
      })
    ).status,
    401,
  )
  const created = await fetch(url, payload)
  assert.equal(created.status, 201)
  const pathToItem = url + '/' + (await created.json())._id
  assert.equal(
    (
      await fetch(pathToItem, {
        ...payload,
        method: 'PUT',
        body: JSON.stringify({ ...create, title: 'updated' }),
      })
    ).status,
    200,
  )
  assert.equal(
    (await fetch(pathToItem, { headers, method: 'DELETE' })).status,
    204,
  )
  assert.equal(
    (
      await fetch(base + '/admin/catalog/tasks/tasks-1', {
        headers,
        method: 'DELETE',
      })
    ).status,
    400,
  )
  console.log('Catalog migration, repeat run, read, access control, writes OK')

  const photo =
    'data:image/png;base64,' +
    (
      await sharp({
        create: { width: 8, height: 8, channels: 3, background: 'green' },
      })
        .png()
        .toBuffer()
    ).toString('base64')
  const question = await fetch(base + '/questions', {
    headers,
    method: 'POST',
    body: JSON.stringify({
      title: 'test',
      body: 'test',
      region: 'კახეთი',
      category: 'მოვლა',
      photo,
    }),
  })
  assert.equal(question.status, 201)
  const { id, photo: path } = await question.json()
  await checkReplyLikes(base, id, headers)
  assert.equal(
    (await fetch(base + path.slice(4))).headers.get('content-type'),
    'image/webp',
  )
  assert.equal(
    (
      await fetch(base + '/assistant', {
        headers,
        method: 'POST',
        body: JSON.stringify({ message: 'test' }),
      })
    ).status,
    503,
  )
  // No key in tests. A valid request reaches the configuration check (503).
  for (const reply of [{ text: 'First reply' }, { mine: false, text: 'First reply' }]) {
    const followUp = await fetch(base + '/assistant', {
      headers,
      method: 'POST',
      body: JSON.stringify({
        message: 'Second question',
        history: [{ mine: true, text: 'First question' }, reply],
      }),
    })
    assert.equal(followUp.status, 503)
  }
  console.log('Admin, blocking, image and AI configuration tests OK')
  await checkAiUsage(base, headers, photo, users[0].id)
} finally {
  server.close()
  await mongoose.disconnect()
  await db.stop()
}
