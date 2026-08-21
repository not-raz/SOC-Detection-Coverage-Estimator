/**
 * API entry point.
 *
 *   npm start        (expects a reachable DATABASE_URL)
 *   npm run seed     (schema + reference data + demo user)
 */
import express from 'express'
import cors from 'cors'
import multer from 'multer'
import { config, reportConfig } from './config.js'
import { router } from './routes/index.js'
import { loadCatalog } from './lib/catalog.js'
import { pool, waitForDb } from './db/pool.js'

const app = express()

app.use(
  cors({
    origin: (origin, cb) => {
      // Same-origin/server-to-server requests arrive without an Origin header.
      if (!origin || config.corsOrigins.includes(origin)) return cb(null, true)
      cb(new Error(`origin ${origin} is not allowed`))
    },
  }),
)
app.use(express.json({ limit: '1mb' }))

app.use('/api', router)

app.use((req, res) => {
  res.status(404).json({ error: `no route for ${req.method} ${req.path}` })
})

// Central error handler: multer, CORS and agent failures all land here.
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    const tooBig = err.code === 'LIMIT_FILE_SIZE'
    return res.status(400).json({
      error: tooBig
        ? `file is larger than the ${Math.round(config.upload.maxBytes / 1024 / 1024)}MB limit`
        : err.message,
    })
  }
  // Errors carrying an explicit status are deliberate client errors; only
  // genuinely unexpected failures should be logged as faults and reported 500.
  const status = Number.isInteger(err.status) ? err.status : 500
  if (status >= 500) console.error('[api]', err.stack ?? err.message)
  res.status(status).json({ error: err.message ?? 'internal error' })
})

async function start() {
  reportConfig()
  await waitForDb()
  const catalog = await loadCatalog()
  console.log(
    `[boot] catalog loaded: ${catalog.techniques.length} techniques, ${catalog.rules.length} rules`,
  )

  const server = app.listen(config.port, () => {
    console.log(`[boot] API listening on :${config.port}`)
  })

  const shutdown = async (signal) => {
    console.log(`[boot] ${signal} received, shutting down`)
    server.close(async () => {
      await pool.end()
      process.exit(0)
    })
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}

start().catch((err) => {
  console.error('[boot] failed to start:', err.message)
  process.exit(1)
})
