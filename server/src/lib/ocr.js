/**
 * OCR for scanned, image-only PDFs.
 *
 * Off by default (OCR_PROVIDER=none), because the advisories this system is
 * built for ship a real text layer and OCR costs seconds per page plus a
 * language-data download on first use. When a customer does hand over a
 * scanned report, OCR_PROVIDER=tesseract turns it on rather than leaving the
 * document unanalysable.
 *
 * Both dependencies are optional and imported dynamically, so an install
 * without them still runs — it just reports scans as unreadable, exactly as
 * before this module existed.
 */
import { config } from '../config.js'

/** Rendering scale. Tesseract wants roughly 300dpi; PDF user units are 72dpi. */
const RENDER_SCALE = 300 / 72

/**
 * Build the OCR reader for the configured provider.
 *
 * @returns {null | ((bytes: Uint8Array, pages: number) => Promise<{text: string, pagesRead: number}>)}
 *          null when OCR is disabled, which makes callers fall back to
 *          rejecting the document.
 */
export function makeOcrReader({ provider = config.ocrProvider, maxPages = config.ocrMaxPages } = {}) {
  if (provider === 'none') return null
  if (provider !== 'tesseract') {
    throw new Error(`unknown OCR_PROVIDER "${provider}" (expected "none" or "tesseract")`)
  }
  return (bytes, pages) => readWithTesseract(bytes, pages, maxPages)
}

async function readWithTesseract(bytes, pages, maxPages) {
  let renderPageAsImage
  let createWorker
  try {
    ;({ renderPageAsImage } = await import('unpdf'))
    ;({ createWorker } = await import('tesseract.js'))
  } catch (err) {
    throw new Error(
      `OCR_PROVIDER=tesseract but the optional OCR dependencies are missing: ${err.message}`,
    )
  }

  // A scan of a 200-page report would take minutes and is not what this is
  // for; read the front of the document and say how much was covered.
  const limit = Math.min(pages, maxPages)
  const worker = await createWorker('eng')
  const parts = []

  try {
    for (let page = 1; page <= limit; page++) {
      // renderPageAsImage consumes the buffer it is handed, so pass a copy.
      const png = await renderPageAsImage(new Uint8Array(bytes), page, {
        scale: RENDER_SCALE,
        canvasImport: () => import('@napi-rs/canvas'),
      })
      const { data } = await worker.recognize(Buffer.from(png))
      parts.push(data.text)
    }
  } finally {
    await worker.terminate()
  }

  return { text: parts.join('\n\n'), pagesRead: limit }
}
