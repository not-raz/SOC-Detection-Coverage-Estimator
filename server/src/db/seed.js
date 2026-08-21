/**
 * Applies the schema and loads the reference data, so `docker compose up`
 * produces a working, logged-in-able application with no manual steps.
 *
 * Idempotent: safe to run on every container start.
 *
 *   npm run seed
 */
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import bcrypt from 'bcryptjs'
import { config } from '../config.js'
import { loadCatalog } from '../lib/catalog.js'
import { pool, query, waitForDb } from './pool.js'

const here = dirname(fileURLToPath(import.meta.url))

/** Demo rate card so a fresh install can produce a quote immediately. */
const DEMO_RATES = {
  detectionRulePerRule: 1200,
  logSourceOnboarding: 3000,
  ruleTuningCycle: 800,
  threatHuntHour: 400,
  assessmentFixedFee: 2500,
}

/** Deliberately imperfect: gaps in DNS, cloud, backup and service desk telemetry. */
const DEMO_COLLECTED = [
  'entra-signin',
  'entra-audit',
  'windows-security',
  'sysmon',
  'edr',
  'm365-exchange',
  'm365-defender',
  'vpn',
  'firewall',
  'proxy',
  'ids',
]

async function main() {
  await waitForDb()

  const sql = await readFile(resolve(here, 'schema.sql'), 'utf8')
  await query(sql)
  console.log('[seed] schema applied')

  const catalog = await loadCatalog()

  for (const source of catalog.logSources) {
    await query(
      `INSERT INTO log_sources (id, name, category) VALUES ($1,$2,$3)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, category = EXCLUDED.category`,
      [source.id, source.name, source.category],
    )
  }
  console.log(`[seed] ${catalog.logSources.length} log sources`)

  for (const rule of catalog.rules) {
    await query(
      `INSERT INTO detection_rules (id, name, description, attack, log_source, severity, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name, description = EXCLUDED.description,
         attack = EXCLUDED.attack, log_source = EXCLUDED.log_source,
         severity = EXCLUDED.severity, status = EXCLUDED.status`,
      [rule.id, rule.name, rule.description, rule.attack, rule.log_source, rule.severity, rule.status],
    )
  }
  console.log(`[seed] ${catalog.rules.length} detection rules`)

  const passwordHash = await bcrypt.hash(config.auth.demoPassword, 10)
  const { rows } = await query(
    `INSERT INTO users (username, password_hash) VALUES ($1,$2)
     ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash
     RETURNING id`,
    [config.auth.demoUsername, passwordHash],
  )
  const userId = rows[0].id
  console.log(`[seed] demo user "${config.auth.demoUsername}" (id ${userId})`)

  // Only create the demo profile if the user has not configured their own.
  const existing = await query('SELECT 1 FROM profiles WHERE user_id = $1', [userId])
  if (existing.rowCount === 0) {
    await query(
      `INSERT INTO profiles (user_id, customer_name, currency, rates, collected_log_sources)
       VALUES ($1,$2,$3,$4::jsonb,$5)`,
      [userId, 'Demo Customer', 'ILS', JSON.stringify(DEMO_RATES), DEMO_COLLECTED],
    )
    console.log('[seed] demo profile created')
  } else {
    console.log('[seed] profile already present, left untouched')
  }

  console.log('[seed] done')
}

main()
  .then(() => pool.end())
  .catch(async (err) => {
    console.error('[seed] failed:', err.message)
    await pool.end()
    process.exit(1)
  })
