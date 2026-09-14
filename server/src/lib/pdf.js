/**
 * PDF text extraction for the PDF Analysis Agent.
 *
 * Real CISA/vendor advisories ship a proper text layer (verified at ~2300
 * characters per page on both sample advisories), so OCR is not on the critical
 * path and stays off by default. A scanned, image-only report is detected
 * either way: with an OCR reader supplied it is read, without one it is
 * rejected with an explanatory error rather than silently estimated from
 * nothing. See lib/ocr.js.
 */
import { extractText, getDocumentProxy } from 'unpdf'

/** Below this many characters per page the document is effectively image-only. */
const OCR_THRESHOLD_CHARS_PER_PAGE = 200

/** The bytes are not a PDF we can parse at all — truncated, corrupt, encrypted. */
export class UnreadablePdfError extends Error {
  constructor(cause) {
    super(
      'This file could not be read as a PDF. It may be corrupt, truncated or password protected.',
    )
    this.name = 'UnreadablePdfError'
    this.code = 'UNREADABLE_PDF'
    this.cause = cause
  }
}

export class ImageOnlyPdfError extends Error {
  constructor(charsPerPage) {
    super(
      `This PDF has almost no text layer (${charsPerPage} characters per page). ` +
        'It is likely a scan or an image export, which needs OCR before it can be analysed.',
    )
    this.name = 'ImageOnlyPdfError'
    this.code = 'IMAGE_ONLY_PDF'
    this.charsPerPage = charsPerPage
  }
}

/**
 * @param {Buffer|Uint8Array} bytes
 * @param {object} [opts]
 * @param {null | ((bytes: Uint8Array, pages: number) => Promise<{text: string, pagesRead: number}>)} [opts.ocr]
 *        Reader for image-only PDFs. Null (the default) rejects them instead.
 *        Injected rather than imported so this module stays pure and testable.
 * @returns {Promise<{text: string, pages: number, charsPerPage: number, needsOcr: boolean, ocrPagesRead?: number}>}
 */
export async function extractPdfText(bytes, { ocr = null } = {}) {
  let totalPages
  let text
  try {
    const pdf = await getDocumentProxy(new Uint8Array(bytes))
    const extracted = await extractText(pdf, { mergePages: true })
    totalPages = extracted.totalPages
    text = extracted.text
  } catch (err) {
    // A bad upload is the user's problem to fix, not a server fault, so it must
    // not surface as a 500 with a parser-internal message.
    throw new UnreadablePdfError(err)
  }

  const charsPerPage = totalPages > 0 ? Math.round(text.length / totalPages) : 0
  const needsOcr = charsPerPage < OCR_THRESHOLD_CHARS_PER_PAGE

  if (needsOcr) {
    if (!ocr) throw new ImageOnlyPdfError(charsPerPage)

    const { text: ocrText, pagesRead } = await ocr(new Uint8Array(bytes), totalPages)
    const ocrCharsPerPage = pagesRead > 0 ? Math.round(ocrText.length / pagesRead) : 0
    // OCR on a genuinely blank or unreadable scan returns almost nothing. Treat
    // that as the same failure, so a quote is never built on empty input.
    if (ocrCharsPerPage < OCR_THRESHOLD_CHARS_PER_PAGE) {
      throw new ImageOnlyPdfError(ocrCharsPerPage)
    }
    return {
      text: ocrText,
      pages: totalPages,
      charsPerPage: ocrCharsPerPage,
      needsOcr: true,
      ocrPagesRead: pagesRead,
    }
  }

  return { text, pages: totalPages, charsPerPage, needsOcr }
}

/**
 * Advisories cite techniques in tables and appendices. Pulling the ids out
 * with a regex is exact and free, so it runs before any model is involved.
 *
 * @returns {string[]} unique technique ids in document order
 */
export function extractStatedTechniqueIds(text) {
  return [...new Set(text.match(/T1\d{3}(?:\.\d{3})?/g) ?? [])]
}

/**
 * Models have finite context and advisories can be long. Keep the head (title,
 * summary, actor description) and the tail (mitigations, technique tables),
 * which is where the useful signal actually lives.
 */
export function clampForModel(text, maxChars = 24000) {
  if (text.length <= maxChars) return text
  const head = Math.floor(maxChars * 0.6)
  const tail = maxChars - head
  return `${text.slice(0, head)}\n\n[... ${text.length - maxChars} characters omitted ...]\n\n${text.slice(-tail)}`
}
