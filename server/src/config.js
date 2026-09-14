/**
 * Single place where environment turns into typed configuration.
 * Fails loudly at startup for anything required, rather than throwing a
 * confusing error deep inside an agent halfway through a request.
 */
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '..', '..')

// Load the repo-root .env when running outside a container; in compose the
// variables are injected directly and this call is a harmless no-op.
dotenv.config({ path: resolve(repoRoot, '.env'), quiet: true })

const num = (value, fallback) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

export const config = {
  port: num(process.env.PORT, 8080),

  llm: {
    apiKey: process.env.OPENROUTER_API_KEY ?? '',
    model: process.env.OPENROUTER_MODEL ?? 'openai/gpt-4o-mini',
    temperature: num(process.env.LLM_TEMPERATURE, 0.1),
    baseURL: 'https://openrouter.ai/api/v1',
  },

  /**
   * An inferred technique below this confidence stops the pipeline for analyst
   * confirmation instead of being priced. Raise it to be more cautious; set it
   * to 0 to price every inference without asking.
   */
  confirmationThreshold: num(process.env.CONFIRMATION_THRESHOLD, 0.6),

  db: {
    url: process.env.DATABASE_URL ?? 'postgresql://soc:soc@localhost:5432/soc_estimator',
  },

  auth: {
    jwtSecret: process.env.JWT_SECRET ?? 'dev-only-change-me',
    expiresIn: process.env.JWT_EXPIRES_IN ?? '12h',
    demoUsername: process.env.DEMO_USERNAME ?? 'demo',
    demoPassword: process.env.DEMO_PASSWORD ?? 'demo',
  },

  upload: {
    maxBytes: num(process.env.UPLOAD_MAX_MB, 25) * 1024 * 1024,
  },

  /** Optional semantic pass; 'none' keeps the deterministic path only. */
  embeddingsProvider: process.env.EMBEDDINGS_PROVIDER ?? 'none',

  /**
   * OCR for scanned, image-only PDFs. 'none' rejects them with an explanatory
   * 422; 'tesseract' renders each page and reads it. See lib/ocr.js.
   */
  ocrProvider: process.env.OCR_PROVIDER ?? 'none',
  ocrMaxPages: num(process.env.OCR_MAX_PAGES, 12),

  corsOrigins: (process.env.CORS_ORIGIN ?? 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  paths: {
    repoRoot,
    data: resolve(repoRoot, 'data'),
    techniques: resolve(repoRoot, 'data', 'mitre', 'techniques.json'),
    ruleCatalog: resolve(repoRoot, 'data', 'rules', 'rule-catalog.json'),
    samples: resolve(repoRoot, 'data', 'samples'),
  },
}

/** True when the LLM agents can actually run. */
export const llmConfigured = Boolean(config.llm.apiKey)

/**
 * Called at startup. Warns rather than exits when the LLM key is absent, so
 * the deterministic half of the app (and the health endpoint) still works.
 */
export function reportConfig(log = console) {
  log.info?.(`[config] model=${config.llm.model} temp=${config.llm.temperature}`)
  if (!llmConfigured) {
    log.warn?.(
      '[config] OPENROUTER_API_KEY is not set — extraction agents will fail. Copy .env.example to .env and add your key.',
    )
  }
  if (config.auth.jwtSecret === 'dev-only-change-me') {
    log.warn?.('[config] JWT_SECRET is the default value; fine for the demo, not for production.')
  }
}
