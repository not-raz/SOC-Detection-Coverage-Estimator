/**
 * Agent 2 of 5 — PDF Analysis Agent.
 *
 * Spec role: "Extracts elements from uploaded PDF".
 * Here: pull the text layer, then have the model read the document's identity
 * (who published it, which adversary it describes, who the targets are) so the
 * final report can name what it analysed instead of saying "the uploaded file".
 *
 * Extraction of technique ids does NOT happen here — that is the Task
 * Detection Agent's job, keeping each agent to one responsibility.
 */
import { z } from 'zod'
import { structuredCall } from '../llm/model.js'
import { clampForModel, extractPdfText } from '../lib/pdf.js'
import { makeOcrReader } from '../lib/ocr.js'

const DocumentMetaSchema = z.object({
  title: z.string().min(1).max(300),
  publisher: z.string().max(200).default('unknown'),
  publishedDate: z.string().max(60).default('unknown'),
  threatActor: z.string().max(200).default('unknown'),
  reportType: z.enum(['government-advisory', 'vendor-research', 'pentest-report', 'incident-report', 'other']),
  targetedSectors: z.array(z.string().max(80)).max(12).default([]),
  targetedPlatforms: z.array(z.string().max(80)).max(12).default([]),
  summary: z.string().min(1).max(1200),
})

const SYSTEM = `You are a threat intelligence analyst in a SOC. You read threat reports and
extract their bibliographic and contextual details precisely. You never invent
details: if the document does not state something, use "unknown".`

const SHAPE_HINT =
  '{"title":string,"publisher":string,"publishedDate":string,"threatActor":string,' +
  '"reportType":"government-advisory"|"vendor-research"|"pentest-report"|"incident-report"|"other",' +
  '"targetedSectors":string[],"targetedPlatforms":string[],"summary":string}'

/**
 * @param {object} input
 * @param {Buffer|Uint8Array} input.bytes  the uploaded PDF
 * @param {string} input.filename
 * @returns {Promise<{document: object, text: string, extraction: object}>}
 */
export async function runPdfAnalysisAgent({ bytes, filename }) {
  // Deterministic step first: no point paying for tokens on an unreadable file.
  // makeOcrReader returns null unless OCR_PROVIDER is set, in which case a
  // scanned report is rejected rather than read.
  const extraction = await extractPdfText(bytes, { ocr: makeOcrReader() })

  const { data, attempts } = await structuredCall({
    system: SYSTEM,
    user: `Describe this threat report.\n\nFilename: ${filename}\n\n---\n${clampForModel(extraction.text, 14000)}`,
    schema: DocumentMetaSchema,
    shapeHint: SHAPE_HINT,
  })

  return {
    document: {
      ...data,
      filename,
      pages: extraction.pages,
      charsPerPage: extraction.charsPerPage,
    },
    text: extraction.text,
    extraction: { ...extraction, text: undefined, modelAttempts: attempts },
  }
}
