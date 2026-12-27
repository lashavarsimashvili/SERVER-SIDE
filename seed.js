import 'dotenv/config'
import mongoose from 'mongoose'
import { seed, collections } from './src/catalog.js'
import data from './src/guide.json' with { type: 'json' }
try {
  await mongoose.connect(process.env.MONGODB_URI, {
    dbName: process.env.MONGODB_DB || 'mevenakhis_gzamkvlevi',
    serverSelectionTimeoutMS: 12000,
  })
  await seed(data)
  for (const [kind, M] of Object.entries(collections)) {
    const list = await M.find().sort({ order: 1 }).lean()
    console.log(
      kind,
      list.length,
      kind === 'tasks'
        ? list.reduce((n, m) => n + m.items.length, 0) + ' items'
        : '',
    )
  }
} catch (e) {
  console.error('Catalog migration failed', e.name, e.code)
  process.exitCode = 1
} finally {
  await mongoose.disconnect()
}
