import 'dotenv/config'
import mongoose from 'mongoose'
import { buildApp } from './src/app.js'
if (!process.env.MONGODB_URI || !(process.env.JWT_SECRET?.length >= 32))
  throw Error('Set MONGODB_URI and JWT_SECRET (32+ characters) in .env')
try {
  await mongoose.connect(process.env.MONGODB_URI, {
    dbName: process.env.MONGODB_DB || 'mevenakhis_gzamkvlevi',
    serverSelectionTimeoutMS: 12000,
  })
  const port = Number(process.argv[2] || process.env.PORT || 5000)
  const server = buildApp().listen(
    port,
    process.env.RENDER === 'true' ? '0.0.0.0' : '127.0.0.1',
    (err) => {
      if (err) {
        console.error('Cannot bind port', port)
        process.exitCode = 1
        mongoose.disconnect()
      } else console.log('Vazi API on port', port)
    },
  )
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, () => server.close(() => mongoose.disconnect()))
} catch {
  console.error('MongoDB connection failed. Check Atlas access and URI.')
  process.exitCode = 1
}
