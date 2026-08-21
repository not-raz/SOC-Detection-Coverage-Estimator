/**
 * Smoke test for the PDF Analysis Agent's extraction layer.
 * Proves we can pull a usable text layer out of real CISA advisories
 * before any LLM or database work is built on top of it.
 *
 *   node scripts/smoke-pdf.js
 */
import { readFile, readdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractText, getDocumentProxy } from 'unpdf'

const here = dirname(fileURLToPath(import.meta.url))
const samplesDir = join(here, '..', '..', 'data', 'samples')

/** Rough signal check: does the extracted text look like a real threat report? */
const SIGNALS = [
  /T1\d{3}(\.\d{3})?/g, // MITRE technique ids
  /\bMITRE\b/gi,
  /\bATT&CK\b/gi,
  /\bmitigation/gi,
  /\bransomware\b/gi,
]

async function main() {
  const files = (await readdir(samplesDir)).filter((f) => f.endsWith('.pdf'))
  if (files.length === 0) {
    console.error(`No PDFs found in ${samplesDir}`)
    process.exit(1)
  }

  let failures = 0

  for (const file of files) {
    const bytes = await readFile(join(samplesDir, file))
    const pdf = await getDocumentProxy(new Uint8Array(bytes))
    const { totalPages, text } = await extractText(pdf, { mergePages: true })

    const chars = text.length
    const perPage = Math.round(chars / totalPages)
    // A text layer under ~200 chars/page means the PDF is image-only -> needs OCR.
    const needsOcr = perPage < 200

    const techniqueIds = [...new Set(text.match(/T1\d{3}(\.\d{3})?/g) ?? [])]
    const signalHits = SIGNALS.reduce(
      (n, re) => n + (text.match(re)?.length ?? 0),
      0,
    )

    console.log(`\n=== ${file} ===`)
    console.log(`pages:            ${totalPages}`)
    console.log(`characters:       ${chars} (${perPage}/page)`)
    console.log(`needs OCR:        ${needsOcr ? 'YES' : 'no'}`)
    console.log(`signal hits:      ${signalHits}`)
    console.log(`technique ids:    ${techniqueIds.length} found`)
    if (techniqueIds.length) {
      console.log(`  sample: ${techniqueIds.slice(0, 12).join(', ')}`)
    }
    console.log(`first 240 chars:  ${text.slice(0, 240).replace(/\s+/g, ' ')}`)

    if (needsOcr || signalHits === 0) failures++
  }

  console.log(
    `\n${files.length - failures}/${files.length} sample(s) have a usable text layer.`,
  )
  process.exit(failures > 0 ? 1 : 0)
}

main().catch((err) => {
  console.error('smoke-pdf failed:', err)
  process.exit(1)
})
