/**
 * Checks our bundled MITRE subset against the technique ids that real
 * advisories actually cite, so we know where the subset needs extending.
 *
 *   node scripts/check-mitre-coverage.js
 */
import { readFile, readdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractText, getDocumentProxy } from 'unpdf'

const here = dirname(fileURLToPath(import.meta.url))
const dataDir = join(here, '..', '..', 'data')

const techniques = JSON.parse(
  await readFile(join(dataDir, 'mitre', 'techniques.json'), 'utf8'),
)
const known = new Set(techniques.map((t) => t.id))

const samplesDir = join(dataDir, 'samples')
const cited = new Map() // id -> Set of files citing it

for (const file of (await readdir(samplesDir)).filter((f) => f.endsWith('.pdf'))) {
  const pdf = await getDocumentProxy(
    new Uint8Array(await readFile(join(samplesDir, file))),
  )
  const { text } = await extractText(pdf, { mergePages: true })
  for (const id of text.match(/T1\d{3}(\.\d{3})?/g) ?? []) {
    if (!cited.has(id)) cited.set(id, new Set())
    cited.get(id).add(file)
  }
}

const ids = [...cited.keys()].sort()
const missing = ids.filter((id) => !known.has(id))

console.log(`subset size:              ${techniques.length}`)
console.log(`distinct ids in samples:  ${ids.length}`)
console.log(`already in subset:        ${ids.length - missing.length}`)
console.log(`missing from subset:      ${missing.length}`)
if (missing.length) {
  console.log('\nmissing ids (add these):')
  for (const id of missing) {
    console.log(`  ${id}  <- ${[...cited.get(id)].join(', ')}`)
  }
}
