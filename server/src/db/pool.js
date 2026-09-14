/**
 * Postgres connection pool plus the small query helpers the routes use.
 * Kept in one file so there is exactly one place that knows SQL.
 */
import pg from 'pg'
import { config } from '../config.js'

export const pool = new pg.Pool({
  connectionString: config.db.url,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
})

pool.on('error', (err) => {
  console.error('[db] idle client error:', err.message)
})

export const query = (text, params) => pool.query(text, params)

/**
 * Compose starts the API and the database together, so the first connection
 * usually loses the race. Retry briefly instead of crash-looping the container.
 */
export async function waitForDb({ attempts = 15, delayMs = 1000 } = {}) {
  for (let i = 1; i <= attempts; i++) {
    try {
      await pool.query('SELECT 1')
      return
    } catch (err) {
      if (i === attempts) {
        throw new Error(`database unreachable after ${attempts} attempts: ${err.message}`)
      }
      await new Promise((r) => setTimeout(r, delayMs))
    }
  }
}

// ---- users ---------------------------------------------------------------

export async function findUserByUsername(username) {
  const { rows } = await query('SELECT * FROM users WHERE username = $1', [username])
  return rows[0] ?? null
}

// ---- rules ---------------------------------------------------------------

export async function listRules() {
  const { rows } = await query(
    'SELECT id, name, description, attack, log_source, severity, status FROM detection_rules ORDER BY id',
  )
  return rows
}

export async function listLogSources() {
  const { rows } = await query('SELECT id, name, category FROM log_sources ORDER BY category, id')
  return rows
}

/** Full-text rule search, used by the rules browser in the UI. */
export async function searchRules(term, limit = 20) {
  const { rows } = await query(
    `SELECT id, name, description, attack, log_source, severity, status,
            ts_rank_cd(to_tsvector('english', name || ' ' || description),
                       plainto_tsquery('english', $1)) AS rank
       FROM detection_rules
      WHERE to_tsvector('english', name || ' ' || description) @@ plainto_tsquery('english', $1)
      ORDER BY rank DESC
      LIMIT $2`,
    [term, limit],
  )
  return rows
}

// ---- profiles ------------------------------------------------------------

export async function getProfile(userId) {
  const { rows } = await query('SELECT * FROM profiles WHERE user_id = $1', [userId])
  if (!rows[0]) return null
  const row = rows[0]
  return {
    customerName: row.customer_name,
    currency: row.currency,
    rates: row.rates,
    collectedLogSources: row.collected_log_sources,
    updatedAt: row.updated_at,
  }
}

export async function upsertProfile(userId, profile) {
  const { rows } = await query(
    `INSERT INTO profiles (user_id, customer_name, currency, rates, collected_log_sources, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, $5, now())
     ON CONFLICT (user_id) DO UPDATE
       SET customer_name = EXCLUDED.customer_name,
           currency = EXCLUDED.currency,
           rates = EXCLUDED.rates,
           collected_log_sources = EXCLUDED.collected_log_sources,
           updated_at = now()
     RETURNING *`,
    [
      userId,
      profile.customerName,
      profile.currency ?? 'ILS',
      JSON.stringify(profile.rates ?? {}),
      profile.collectedLogSources ?? [],
    ],
  )
  const row = rows[0]
  return {
    customerName: row.customer_name,
    currency: row.currency,
    rates: row.rates,
    collectedLogSources: row.collected_log_sources,
    updatedAt: row.updated_at,
  }
}

// ---- assessments ---------------------------------------------------------

export async function insertAssessment(userId, filename, status, report) {
  const { rows } = await query(
    `INSERT INTO assessments
       (user_id, filename, threat_actor, report_title, status, coverage_percent,
        total_cost, currency, technique_count, gap_count, report)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
     RETURNING id, created_at`,
    [
      userId,
      filename,
      report?.document?.threatActor ?? null,
      report?.document?.title ?? null,
      status,
      report?.coverage?.percent ?? null,
      report?.quote?.total ?? null,
      report?.quote?.currency ?? null,
      report?.techniques?.length ?? null,
      report?.coverage?.counts?.gap ?? null,
      JSON.stringify(report ?? {}),
    ],
  )
  return rows[0]
}

/** Overwrite a stored run in place — used when an analyst confirms a pending one. */
export async function updateAssessment(userId, id, status, report) {
  const { rows } = await query(
    `UPDATE assessments
        SET status = $3,
            coverage_percent = $4,
            total_cost = $5,
            currency = $6,
            technique_count = $7,
            gap_count = $8,
            report = $9::jsonb
      WHERE user_id = $1 AND id = $2
      RETURNING id, created_at`,
    [
      userId,
      id,
      status,
      report?.coverage?.percent ?? null,
      report?.quote?.total ?? null,
      report?.quote?.currency ?? null,
      report?.techniques?.length ?? null,
      report?.coverage?.counts?.gap ?? null,
      JSON.stringify(report ?? {}),
    ],
  )
  return rows[0] ?? null
}

export async function listAssessments(userId, limit = 25) {
  const { rows } = await query(
    `SELECT id, filename, report_title, threat_actor, status, coverage_percent,
            total_cost, currency, technique_count, gap_count, created_at
       FROM assessments
      WHERE user_id = $1
      ORDER BY created_at DESC
      LIMIT $2`,
    [userId, limit],
  )
  return rows
}

export async function getAssessment(userId, id) {
  const { rows } = await query(
    'SELECT id, filename, status, report, created_at FROM assessments WHERE user_id = $1 AND id = $2',
    [userId, id],
  )
  return rows[0] ?? null
}
