/**
 * End-to-end dry run of the deterministic half of the pipeline, with no LLM
 * and no database involved. Validates catalogue integrity, then scores both
 * sample advisories against a demo customer profile.
 *
 *   node scripts/preview-coverage.js
 */
import { readFile, readdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractText, getDocumentProxy } from 'unpdf'
import { scoreCoverage, VERDICT } from '../src/lib/coverage.js'
import { buildWorkItems, priceWorkItems } from '../src/lib/pricing.js'

/** Demo rate card, in ILS — the values a contractor would type into the wizard. */
const RATES = {
  detectionRulePerRule: 1200,
  logSourceOnboarding: 3000,
  ruleTuningCycle: 800,
  threatHuntHour: 400,
  assessmentFixedFee: 2500,
}

const here = dirname(fileURLToPath(import.meta.url))
const dataDir = join(here, '..', '..', 'data')

const techniques = JSON.parse(await readFile(join(dataDir, 'mitre', 'techniques.json'), 'utf8'))
const catalogue = JSON.parse(await readFile(join(dataDir, 'rules', 'rule-catalog.json'), 'utf8'))

const techniqueIndex = new Map(techniques.map((t) => [t.id, t]))
const knownTechniques = new Set(techniques.map((t) => t.id))
const knownSources = new Set(catalogue.log_sources.map((s) => s.id))

// ---- catalogue integrity -------------------------------------------------
let integrityErrors = 0
for (const rule of catalogue.rules) {
  for (const tag of rule.attack) {
    if (!knownTechniques.has(tag)) {
      console.error(`  ${rule.id}: unknown technique tag ${tag}`)
      integrityErrors++
    }
  }
  if (!knownSources.has(rule.log_source)) {
    console.error(`  ${rule.id}: unknown log source ${rule.log_source}`)
    integrityErrors++
  }
  if (!['production', 'tuning', 'disabled'].includes(rule.status)) {
    console.error(`  ${rule.id}: invalid status ${rule.status}`)
    integrityErrors++
  }
}
console.log(
  `catalogue: ${catalogue.rules.length} rules, ${catalogue.log_sources.length} log sources, ${integrityErrors} integrity error(s)`,
)
if (integrityErrors > 0) process.exit(1)

// ---- demo customer profile ----------------------------------------------
// Deliberately imperfect: a mid-maturity customer with identity and endpoint
// coverage but gaps in cloud, DNS and process telemetry.
const COLLECTED = [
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
const NOT_COLLECTED = catalogue.log_sources
  .map((s) => s.id)
  .filter((id) => !COLLECTED.includes(id))
console.log(`demo profile: collecting ${COLLECTED.length}, missing ${NOT_COLLECTED.join(', ')}\n`)

// ---- score each advisory ------------------------------------------------
const samplesDir = join(dataDir, 'samples')
for (const file of (await readdir(samplesDir)).filter((f) => f.endsWith('.pdf'))) {
  const pdf = await getDocumentProxy(new Uint8Array(await readFile(join(samplesDir, file))))
  const { text } = await extractText(pdf, { mergePages: true })
  const cited = [...new Set(text.match(/T1\d{3}(\.\d{3})?/g) ?? [])]

  const { total, scorable, counts, coveragePercent, results } = scoreCoverage(
    cited,
    catalogue.rules,
    COLLECTED,
    techniqueIndex,
  )

  console.log(`=== ${file} ===`)
  console.log(`techniques cited:  ${total}  (scorable ${scorable}, out of scope ${counts.outOfScope})`)
  console.log(
    `covered ${counts.covered} | partial ${counts.partial} | gap ${counts.gap}  ->  coverage ${coveragePercent}%`,
  )

  const partials = results.filter((r) => r.verdict === VERDICT.PARTIAL)
  if (partials.length) {
    console.log('  partial examples:')
    for (const p of partials.slice(0, 3)) {
      console.log(`    ${p.techniqueId} [${p.blockers.join(',')}] ${p.reasons[0]}`)
    }
  }
  const gaps = results.filter((r) => r.verdict === VERDICT.GAP).map((r) => r.techniqueId)
  console.log(`  gaps: ${gaps.slice(0, 14).join(', ')}${gaps.length > 14 ? ` (+${gaps.length - 14} more)` : ''}`)

  const oos = results.filter((r) => r.verdict === VERDICT.OUT_OF_SCOPE).map((r) => r.techniqueId)
  if (oos.length) console.log(`  out of scope (not billable): ${oos.join(', ')}`)

  // ---- the quote --------------------------------------------------------
  const items = buildWorkItems(results, catalogue.rules, COLLECTED, techniqueIndex)
  const quote = priceWorkItems(items, RATES)

  console.log(`\n  --- remediation quote (${quote.currency}) ---`)
  for (const [kind, agg] of Object.entries(quote.byKind)) {
    console.log(`  ${kind.padEnd(14)} qty ${String(agg.quantity).padStart(3)}   ${agg.total.toLocaleString()}`)
  }
  console.log(`  ${'TOTAL'.padEnd(14)}              ${quote.total.toLocaleString()}`)
  console.log(`  rate card complete: ${quote.complete}`)

  console.log('\n  top priority work items:')
  for (const i of quote.items.slice(0, 4)) {
    console.log(`    [p${i.priority}] ${i.summary} — ${i.lineTotal?.toLocaleString()} ${quote.currency}`)
  }
  console.log()
}
