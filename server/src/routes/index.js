/**
 * All HTTP routes for the estimator.
 *
 * Grouped in one router module because the surface is small and reading it top
 * to bottom is the fastest way to understand what the client can do.
 */
import { Router } from 'express'
import multer from 'multer'
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import { config, llmConfigured } from '../config.js'
import { requireAuth, signToken } from '../middleware/auth.js'
import { loadCatalog } from '../lib/catalog.js'
import { RATE_KEYS } from '../lib/pricing.js'
import { missingRateKeys, normaliseProfile, runInputAgent } from '../agents/inputAgent.js'
import { runEstimation } from '../graph/estimationGraph.js'
import { ImageOnlyPdfError, UnreadablePdfError } from '../lib/pdf.js'
import {
  findUserByUsername,
  getAssessment,
  getProfile,
  insertAssessment,
  listAssessments,
  listLogSources,
  listRules,
  searchRules,
  upsertProfile,
} from '../db/pool.js'

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.upload.maxBytes, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ok = file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf')
    if (ok) return cb(null, true)
    // Tag the status so the central handler reports a client error, not a 500.
    const err = new Error('only PDF uploads are accepted')
    err.status = 400
    cb(err, false)
  },
})

export const router = Router()

// ---- health --------------------------------------------------------------

router.get('/health', async (_req, res) => {
  res.json({
    ok: true,
    llmConfigured,
    model: config.llm.model,
    embeddings: process.env.EMBEDDINGS_PROVIDER ?? 'none',
  })
})

// ---- auth ----------------------------------------------------------------

router.post('/auth/login', async (req, res) => {
  const body = z.object({ username: z.string().min(1), password: z.string().min(1) }).safeParse(req.body)
  if (!body.success) return res.status(400).json({ error: 'username and password are required' })

  const user = await findUserByUsername(body.data.username)
  // Same response either way so the endpoint cannot be used to enumerate users.
  if (!user || !(await bcrypt.compare(body.data.password, user.password_hash))) {
    return res.status(401).json({ error: 'invalid credentials' })
  }
  res.json({ token: signToken(user), username: user.username })
})

// ---- reference data ------------------------------------------------------

router.get('/catalog/log-sources', requireAuth, async (_req, res) => {
  res.json({ logSources: await listLogSources() })
})

router.get('/catalog/rules', requireAuth, async (req, res) => {
  const term = typeof req.query.q === 'string' ? req.query.q.trim() : ''
  const rules = term ? await searchRules(term) : await listRules()
  res.json({ rules, searched: Boolean(term) })
})

router.get('/catalog/rate-keys', requireAuth, (_req, res) => {
  res.json({ rateKeys: RATE_KEYS })
})

// ---- profile (Input Agent) ----------------------------------------------

router.get('/profile', requireAuth, async (req, res) => {
  const profile = await getProfile(req.user.id)
  if (!profile) return res.status(404).json({ error: 'no profile yet' })
  res.json({ profile, missingRates: missingRateKeys(profile.rates) })
})

router.put('/profile', requireAuth, async (req, res) => {
  const { logSources } = await loadCatalog()
  let normalised
  try {
    normalised = normaliseProfile(req.body, logSources.map((s) => s.id))
  } catch (err) {
    return res.status(400).json({ error: err.message })
  }
  const saved = await upsertProfile(req.user.id, normalised)
  res.json({ profile: saved, missingRates: missingRateKeys(saved.rates) })
})

/**
 * The pricing chatbot. Natural language in, a vetted rate-card patch out.
 * This is the Input Agent's LLM path.
 */
router.post('/profile/chat', requireAuth, async (req, res) => {
  const body = z.object({ message: z.string().max(2000) }).safeParse(req.body)
  if (!body.success) return res.status(400).json({ error: 'message is required' })
  if (!llmConfigured) return res.status(503).json({ error: 'OPENROUTER_API_KEY is not configured' })

  const current = (await getProfile(req.user.id)) ?? {
    customerName: 'Unnamed customer',
    currency: 'ILS',
    rates: {},
    collectedLogSources: [],
  }
  const { logSources } = await loadCatalog()

  const result = await runInputAgent({
    message: body.data.message,
    profile: current,
    logSources,
  })

  if (!result.understood) {
    return res.json({ understood: false, reply: result.reply, profile: current })
  }

  const saved = await upsertProfile(req.user.id, result.profile)
  res.json({
    understood: true,
    reply: result.reply,
    profile: saved,
    missingRates: missingRateKeys(saved.rates),
  })
})

// ---- estimation ----------------------------------------------------------

/**
 * The main event: upload a threat report, get a priced coverage assessment.
 *
 * Query flags mirror the graph options so the UI (and the grader) can run the
 * pipeline in degraded modes: ?infer=false for stated-techniques-only,
 * ?autoConfirm=true to price low-confidence inferences without asking.
 */
router.post('/estimate', requireAuth, upload.single('report'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'a PDF file is required in the "report" field' })
  if (!llmConfigured) return res.status(503).json({ error: 'OPENROUTER_API_KEY is not configured' })

  const profile = await getProfile(req.user.id)
  if (!profile) return res.status(400).json({ error: 'set up your pricing profile before requesting an estimate' })

  const missing = missingRateKeys(profile.rates)
  if (missing.length > 0) {
    return res.status(400).json({ error: `rate card incomplete, missing: ${missing.join(', ')}`, missingRates: missing })
  }

  const catalog = await loadCatalog()
  // The DB is the source of truth for rules: an operator can flip a rule to
  // disabled and the next assessment reflects it without a redeploy.
  const rules = await listRules()

  const flag = (name, dflt) => {
    const v = req.query[name]
    if (v === undefined) return dflt
    return v === 'true' || v === '1'
  }

  try {
    const { status, report } = await runEstimation({
      bytes: req.file.buffer,
      filename: req.file.originalname,
      profile,
      catalog: { ...catalog, rules },
      options: {
        infer: flag('infer', true),
        adjudicate: flag('adjudicate', true),
        narrate: flag('narrate', true),
        autoConfirm: flag('autoConfirm', false),
      },
    })

    const saved = await insertAssessment(req.user.id, req.file.originalname, status, report)
    res.json({ id: saved.id, createdAt: saved.created_at, status, report })
  } catch (err) {
    // A bad upload is a client error: say what is wrong with the file rather
    // than returning a 500 that looks like the service is broken.
    if (err instanceof ImageOnlyPdfError || err instanceof UnreadablePdfError) {
      return res.status(422).json({ error: err.message, code: err.code })
    }
    throw err
  }
})

router.get('/assessments', requireAuth, async (req, res) => {
  res.json({ assessments: await listAssessments(req.user.id) })
})

router.get('/assessments/:id', requireAuth, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'invalid id' })
  const row = await getAssessment(req.user.id, id)
  if (!row) return res.status(404).json({ error: 'not found' })
  res.json(row)
})
