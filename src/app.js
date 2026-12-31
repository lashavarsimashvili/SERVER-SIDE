import { catalog } from './catalog.js'
import express from 'express'
import helmet from 'helmet'
import cors from 'cors'
import { ZodError } from 'zod'
import { limit } from './shared.js'
import { auth } from './auth.js'
import { community } from './community.js'
import { notifications } from './notifications.js'
import { services } from './services.js'
export function buildApp() {
  const app = express()
  const origins = (
    process.env.CLIENT_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173'
  )
    .split(',')
    .map((v) => v.trim())
  if (process.env.RENDER === 'true') app.set('trust proxy', 1)
  app.use(helmet(), cors({ origin: origins }), limit(180))
  app.get('/', (req, res) => res.json({ name: 'Vazi API' }))
  app.get('/api/test', (req, res) =>
    res.json({ message: 'Frontend და Backend დაკავშირებულია!' }),
  )
  app.use(
    '/api',
    express.json({ limit: '5mb' }),
    auth,
    community,
    notifications,
    services,
    catalog,
  )
  app.use((req, res) =>
    res.status(404).json({ message: 'მისამართი ვერ მოიძებნა.' }),
  )
  app.use((e, req, res, next) => {
    if (e.exposeToUser) return res.status(e.status).json({ message: e.message })
    if (e.code === 11000 && req.kind)
      return res.status(409).json({ message: 'ეს სათაური უკვე არსებობს.' })
    if (e.code === 11000)
      return res
        .status(409)
        .json({ message: 'ეს ელფოსტა უკვე რეგისტრირებულია.' })
    if (e.status === 413)
      return res.status(413).json({ message: 'ფაილი ზედმეტად დიდია.' })
    if (e instanceof ZodError || e.name === 'CastError' || e.status === 400)
      return res
        .status(400)
        .json({ message: 'შეამოწმე ველები და მონაცემების ფორმატი.' })
    console.error('API failure:', e.name)
    res.status(500).json({ message: 'სერვერის შეცდომა. სცადე მოგვიანებით.' })
  })
  return app
}
