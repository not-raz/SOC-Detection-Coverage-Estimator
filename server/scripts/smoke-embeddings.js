/**
 * Proves the embedding layer works and actually separates related from
 * unrelated detection text. Run before building the coverage-matching stage.
 *
 *   node scripts/smoke-embeddings.js
 */
import { embed, describeProvider, EMBEDDING_DIM } from '../src/llm/embeddings.js'

const cos = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0)

const technique = 'OS Credential Dumping: extracting account credential material from LSASS process memory'

const candidates = [
  ['SHOULD MATCH  ', 'Detects suspicious handle access to lsass.exe by non-system processes, indicating credential theft'],
  ['SHOULD MATCH  ', 'Alerts on procdump or comsvcs.dll being used to create a memory dump of the LSA subsystem'],
  ['SHOULD NOT    ', 'Detects deletion of volume shadow copies via vssadmin prior to ransomware encryption'],
  ['SHOULD NOT    ', 'Alerts when a user uploads more than 500MB to an external cloud storage provider'],
]

console.log('provider:', describeProvider())

const [q, ...docs] = await embed([technique, ...candidates.map((c) => c[1])])

if (q.length !== EMBEDDING_DIM) {
  console.error(`dimension mismatch: got ${q.length}, expected ${EMBEDDING_DIM}`)
  process.exit(1)
}

const scored = candidates.map((c, i) => ({
  label: c[0],
  text: c[1],
  score: cos(q, docs[i]),
}))

console.log(`\nquery: ${technique}\n`)
for (const s of scored.sort((a, b) => b.score - a.score)) {
  console.log(`  ${s.score.toFixed(4)}  ${s.label} ${s.text.slice(0, 72)}...`)
}

// The two related rules must outrank both unrelated ones for the semantic
// pass to be worth having at all.
const related = scored.filter((s) => s.label.startsWith('SHOULD MATCH'))
const unrelated = scored.filter((s) => s.label.startsWith('SHOULD NOT'))
const worstRelated = Math.min(...related.map((s) => s.score))
const bestUnrelated = Math.max(...unrelated.map((s) => s.score))
const margin = worstRelated - bestUnrelated

console.log(`\nmargin (worst related - best unrelated): ${margin.toFixed(4)}`)
if (margin <= 0) {
  console.error('FAIL: semantic pass does not separate related from unrelated')
  process.exit(1)
}
console.log('PASS: semantic ranking is usable')
