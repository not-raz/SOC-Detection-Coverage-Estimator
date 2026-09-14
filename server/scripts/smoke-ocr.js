/**
 * Prove the OCR path end to end on the image-only fixture.
 *
 *   node scripts/smoke-ocr.js                      # default: OCR off -> rejected
 *   OCR_PROVIDER=tesseract node scripts/smoke-ocr.js
 *
 * Needs no API key and no database. First run with tesseract downloads the
 * English language data (~15 MB) into the working directory.
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { config } from '../src/config.js'
import { ImageOnlyPdfError, extractPdfText } from '../src/lib/pdf.js'
import { makeOcrReader } from '../src/lib/ocr.js'

const fixture = resolve(config.paths.repoRoot, 'server', 'test', 'fixtures', 'scanned-advisory.pdf')
const bytes = await readFile(fixture)

console.log(`fixture: ${fixture}`)
console.log(`OCR_PROVIDER=${config.ocrProvider}\n`)

const reader = makeOcrReader()

try {
  const started = Date.now()
  const result = await extractPdfText(bytes, { ocr: reader })
  const secs = ((Date.now() - started) / 1000).toFixed(1)

  console.log(`read ${result.pages} page(s) in ${secs}s`)
  console.log(`ocrPagesRead: ${result.ocrPagesRead ?? 'n/a'}`)
  console.log(`charsPerPage: ${result.charsPerPage}`)
  console.log(`\n--- first 400 characters ---\n${result.text.slice(0, 400).trim()}\n`)

  const ids = [...new Set(result.text.match(/T1\d{3}(?:\.\d{3})?/g) ?? [])]
  console.log(`technique ids recovered from the scan: ${ids.length ? ids.join(', ') : 'none'}`)
} catch (err) {
  if (err instanceof ImageOnlyPdfError) {
    console.log(`rejected as expected: ${err.message}`)
    console.log('(set OCR_PROVIDER=tesseract to read it instead)')
  } else {
    throw err
  }
}
