import { Router } from 'express'
import jwt from 'jsonwebtoken'
import bcrypt from 'bcrypt'
import { z } from 'zod'
import { User, account } from './models.js'
import { limit, fail, region, txt } from './shared.js'
export const auth = Router()
const login = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z
    .string()
    .min(8)
    .refine((s) => Buffer.byteLength(s) <= 72),
})
const create = login.extend({ name: txt(42) })
const guard = limit(15, 900000)
function session(res, u) {
  const token = jwt.sign({ v: u.version }, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    subject: u.id,
    expiresIn: '8h',
  })
  res.json({ token, user: account(u) })
}
async function sessionUser(req, required) {
  const token = req.get('authorization')?.replace(/^Bearer /, '')
  if (!token && !required) return null
  let claims
  try {
    claims = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] })
  } catch {
    if (!required) return null
    fail(401, 'გაიარე ავტორიზაცია.')
  }
  const u = await User.findById(claims.sub)
  if (!u || u.blocked || u.version !== claims.v) {
    if (!required) return null
    fail(401, 'სესია დასრულდა. ხელახლა შედი.')
  }
  return u
}
export async function secure(req, res, next) {
  req.user = await sessionUser(req, true)
  next()
}
export async function optionalViewer(req, res, next) {
  res.vary('Authorization').set('Cache-Control', 'private, no-store')
  req.user = await sessionUser(req, false)
  next()
}
export function admin(req, res, next) {
  if (req.user.role !== 'admin') fail(403, 'წვდომა შეზღუდულია.')
  next()
}
auth.post('/register', guard, async (req, res) => {
  const data = create.parse(req.body)
  const u = await User.create({
    ...data,
    password: await bcrypt.hash(data.password, 12),
  })
  session(res.status(201), u)
})
auth.post('/login', guard, async (req, res) => {
  const { email, password } = login.parse(req.body)
  const u = await User.findOne({ email }).select('+password')
  if (!u || !(await bcrypt.compare(password, u.password)) || u.blocked)
    fail(401, 'შეამოწმე მონაცემები ან ანგარიშის სტატუსი.')
  session(res, u)
})
auth.post('/logout', secure, async (req, res) => {
  await User.updateOne({ _id: req.user.id }, { $inc: { version: 1 } })
  res.sendStatus(204)
})
auth.get('/me', secure, (req, res) => res.json(account(req.user)))
auth.patch('/me', secure, async (req, res) => {
  const patch = z
    .object({
      name: txt(42),
      vine: z
        .object({
          name: txt(80),
          area: z.number().positive().max(100000),
          variety: txt(60),
          region,
        })
        .nullable(),
      done: z.array(txt(140)).max(100),
      saved: z.array(txt(100)).max(100),
    })
    .partial()
    .strict()
    .parse(req.body)
  res.json(
    account(
      await User.findByIdAndUpdate(
        req.user.id,
        { $set: patch },
        { returnDocument: 'after' },
      ),
    ),
  )
})
auth.get('/admin/users', secure, admin, async (req, res) =>
  res.json(
    await User.find().select('name email role blocked').sort('-createdAt'),
  ),
)
auth.patch('/admin/users/:id', secure, admin, async (req, res) => {
  const { blocked } = z.object({ blocked: z.boolean() }).parse(req.body)
  const u = await User.findOneAndUpdate(
    { _id: req.params.id, role: 'user' },
    { $set: { blocked }, $inc: { version: 1 } },
  )
  if (!u) fail(404, 'მომხმარებელი ვერ მოიძებნა.')
  res.json({ blocked })
})
