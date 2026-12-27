import 'dotenv/config'
import mongoose from 'mongoose'
import { User } from './src/models.js'
const email = process.argv[2]?.trim().toLowerCase()
if (!email) throw Error('Usage: node admin.js registered-email')
await mongoose.connect(process.env.MONGODB_URI, {
  dbName: process.env.MONGODB_DB || 'mevenakhis_gzamkvlevi',
})
try {
  const r = await User.updateOne(
    { email },
    { $set: { role: 'admin', blocked: false }, $inc: { version: 1 } },
  )
  if (!r.matchedCount) throw Error('Register first')
  console.log('Admin enabled. Sign in again.')
} finally {
  await mongoose.disconnect()
}
