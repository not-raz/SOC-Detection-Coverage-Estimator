/**
 * Tests for the OCR seam.
 *
 * The reader is injected rather than imported, so these run deterministically
 * with no rendering stack, no language data download and no network. The real
 * tesseract path is exercised by `node scripts/smoke-ocr.js`, which is opt-in
 * because it costs ~10 seconds a page.
 *
 * The fixture is a genuine image-only PDF — one JPEG, no text layer at all —
 * produced by scripts/make-scan-fixture.js.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ImageOnlyPdfError, extractPdfText } from '../src/lib/pdf.js'
import { makeOcrReader } from '../src/lib/ocr.js'

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'scanned-advisory.pdf')
const scanned = () => readFile(FIXTURE)

test('the fixture really has no text layer', async () => {
  await assert.rejects(extractPdfText(await scanned()), (err) => {
    assert.ok(err instanceof ImageOnlyPdfError)
    assert.equal(err.charsPerPage, 0)
    return true
  })
})

test('without a reader a scan is rejected, never estimated from nothing', async () => {
  await assert.rejects(
    extractPdfText(await scanned(), { ocr: null }),
    (err) => err.code === 'IMAGE_ONLY_PDF',
  )
})

test('with a reader the scanned text is what gets analysed', async () => {
  const text = 'Black Basta affiliates use T1486 for encryption. '.repeat(20)
  const result = await extractPdfText(await scanned(), {
    ocr: async () => ({ text, pagesRead: 1 }),
  })

  assert.equal(result.text, text)
  assert.equal(result.needsOcr, true)
  assert.equal(result.ocrPagesRead, 1)
  assert.ok(result.charsPerPage > 200)
})

test('the reader is handed the page count so it can bound how much it reads', async () => {
  let seen = null
  await extractPdfText(await scanned(), {
    ocr: async (bytes, pages) => {
      seen = { isBytes: bytes instanceof Uint8Array, pages }
      return { text: 'x'.repeat(1000), pagesRead: 1 }
    },
  })

  assert.deepEqual(seen, { isBytes: true, pages: 1 })
})

test('OCR that comes back near-empty is still reported as an unreadable scan', async () => {
  // A blank or hopeless scan must not produce a quote built on nothing.
  await assert.rejects(
    extractPdfText(await scanned(), { ocr: async () => ({ text: 'a few words', pagesRead: 1 }) }),
    (err) => err instanceof ImageOnlyPdfError,
  )
})

test('a text-layer PDF never invokes the reader', async () => {
  const { config } = await import('../src/config.js')
  const advisory = await readFile(join(config.paths.samples, 'black-basta-aa24-131a.pdf'))
  let called = false

  const result = await extractPdfText(advisory, {
    ocr: async () => {
      called = true
      return { text: 'should not happen', pagesRead: 1 }
    },
  })

  assert.equal(called, false)
  assert.equal(result.needsOcr, false)
})

// ---- provider selection --------------------------------------------------

test('OCR is off by default, which makes the reader null', () => {
  assert.equal(makeOcrReader({ provider: 'none' }), null)
})

test('the tesseract provider yields a reader', () => {
  assert.equal(typeof makeOcrReader({ provider: 'tesseract' }), 'function')
})

test('an unknown provider fails loudly at startup rather than silently', () => {
  assert.throws(() => makeOcrReader({ provider: 'magic' }), /unknown OCR_PROVIDER/)
})
