/**
 * Runs the LangGraph pipeline end to end against a sample report, with no
 * database and no HTTP layer involved. Useful for exercising the graph's
 * conditional branch, which is hard to trigger on demand through the API.
 *
 *   node scripts/smoke-graph.js [pdf-path]
 *
 * Force the analyst-confirmation branch by demanding impossible confidence:
 *   CONFIRMATION_THRESHOLD=0.99 node scripts/smoke-graph.js
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { config } from '../src/config.js'
import { loadCatalog } from '../src/lib/catalog.js'
import { runEstimation } from '../src/graph/estimationGraph.js'

const target = process.argv[2] ?? join(config.paths.samples, 'black-basta-aa24-131a.pdf')

const PROFILE = {
  customerName: 'Smoke Test Customer',
  currency: 'ILS',
  rates: {
    detectionRulePerRule: 1200,
    logSourceOnboarding: 3000,
    ruleTuningCycle: 800,
    threatHuntHour: 400,
    assessmentFixedFee: 2500,
  },
  collectedLogSources: [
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
  ],
}

console.log(`file:      ${target}`)
console.log(`model:     ${config.llm.model}`)
console.log(`threshold: ${config.confirmationThreshold}`)

const catalog = await loadCatalog()
const bytes = await readFile(target)

const started = Date.now()
const { status, report } = await runEstimation({
  bytes,
  filename: target.split(/[\\/]/).pop(),
  profile: PROFILE,
  catalog,
  options: {},
})
const elapsed = ((Date.now() - started) / 1000).toFixed(1)

console.log(`\nstatus:    ${status}  (${elapsed}s)`)
console.log(`document:  ${report.document?.title}`)

const techniques = report.techniques ?? []
console.log(
  `detected:  ${techniques.length} (stated ${techniques.filter((t) => t.source === 'stated').length}, inferred ${techniques.filter((t) => t.source === 'inferred').length})`,
)

if (status === 'needs-confirmation') {
  console.log(`\nBRANCH TAKEN: awaitConfirmation — ${report.needsConfirmation.length} technique(s) held back`)
  for (const t of report.needsConfirmation.slice(0, 8)) {
    console.log(`  ${t.id} ${t.name} — confidence ${t.confidence}`)
  }
  console.log('\nNothing was priced, as intended: coverage and quote are null.')
  console.log(`coverage: ${report.coverage}  quote: ${report.quote}`)
  process.exit(0)
}

console.log(`\nBRANCH TAKEN: priceRemediation -> buildEstimate`)
console.log(`coverage:  ${report.coverage.percent}% ${JSON.stringify(report.coverage.counts)}`)
console.log(`quote:     ${report.quote.total} ${report.quote.currency} across ${report.quote.items.length} items`)
if (report.narrative) {
  console.log(`\nexecutive summary:\n  ${report.narrative.executiveSummary}`)
  console.log('\ntop recommendations:')
  for (const rec of report.narrative.topRecommendations) {
    console.log(`  - ${rec.title} [${rec.techniqueIds.join(', ')}]`)
  }
}
if (report.adjudications?.length) {
  const applied = report.adjudications.filter((a) => a.applied)
  console.log(`\nadjudications: ${report.adjudications.length} reviewed, ${applied.length} downgraded gap -> partial`)
  for (const a of applied) console.log(`  ${a.techniqueId} <- ${a.ruleId}: ${a.rationale}`)
}
