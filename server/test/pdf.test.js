/**
 * Tests for the PDF layer. The error cases matter as much as the happy path:
 * a bad upload must be reported as a client error with a message a user can
 * act on, never as a 500.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  ImageOnlyPdfError,
  UnreadablePdfError,
  clampForModel,
  extractPdfText,
  extractStatedTechniqueIds,
} from '../src/lib/pdf.js'
import { config } from '../src/config.js'

test('stated technique ids are found, de-duplicated, and sub-techniques kept whole', () => {
  const text = 'Uses T1486 then T1490 and T1486 again, plus T1059.001 and T1110.003.'
  assert.deepEqual(extractStatedTechniqueIds(text), [
    'T1486',
    'T1490',
    'T1059.001',
    'T1110.003',
  ])
})

test('text without technique ids yields an empty list, not a crash', () => {
  assert.deepEqual(extractStatedTechniqueIds('no ids here at all'), [])
})

test('clampForModel keeps short text untouched', () => {
  const short = 'a'.repeat(100)
  assert.equal(clampForModel(short, 1000), short)
})

test('clampForModel keeps both head and tail of long text', () => {
  const text = `${'H'.repeat(5000)}${'M'.repeat(5000)}${'T'.repeat(5000)}`
  const clamped = clampForModel(text, 2000)

  assert.ok(clamped.length < text.length)
  assert.ok(clamped.startsWith('H'), 'head is preserved')
  assert.ok(clamped.endsWith('T'), 'tail is preserved')
  assert.match(clamped, /characters omitted/)
})

test('garbage bytes raise UnreadablePdfError rather than leaking a parser error', async () => {
  await assert.rejects(
    () => extractPdfText(Buffer.from('this is definitely not a pdf')),
    (err) => {
      assert.ok(err instanceof UnreadablePdfError)
      assert.equal(err.code, 'UNREADABLE_PDF')
      assert.match(err.message, /could not be read as a PDF/)
      return true
    },
  )
})

test('a structurally broken PDF header is also reported as unreadable', async () => {
  const broken = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer\n%%EOF\n')
  await assert.rejects(() => extractPdfText(broken), UnreadablePdfError)
})

test('the real sample advisory extracts a usable text layer', async () => {
  const bytes = await readFile(join(config.paths.samples, 'black-basta-aa24-131a.pdf'))
  const result = await extractPdfText(bytes)

  assert.ok(result.pages > 1, 'multi-page document')
  assert.ok(result.charsPerPage > 200, 'has a real text layer, so no OCR needed')
  assert.equal(result.needsOcr, false)
  assert.ok(extractStatedTechniqueIds(result.text).length > 5, 'cites technique ids')
})

test('ImageOnlyPdfError carries the measurement that triggered it', () => {
  const err = new ImageOnlyPdfError(12)
  assert.equal(err.code, 'IMAGE_ONLY_PDF')
  assert.equal(err.charsPerPage, 12)
  assert.match(err.message, /needs OCR/)
})
