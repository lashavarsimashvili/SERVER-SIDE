import 'dotenv/config'
import mongoose from 'mongoose'
try {
  await mongoose.connect(process.env.MONGODB_URI, {
    dbName: process.env.MONGODB_DB || 'mevenakhis_gzamkvlevi',
    serverSelectionTimeoutMS: 12000,
  })
  await mongoose.connection.db.command({ ping: 1 })
  console.log('MongoDB connected')
} catch (e) {
  console.error('Connection failed', e.name)
  process.exitCode = 1
} finally {
  await mongoose.disconnect()
}
