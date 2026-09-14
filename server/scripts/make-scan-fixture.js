/**
 * Build the image-only PDF fixture used to exercise the OCR path.
 *
 *   node scripts/make-scan-fixture.js
 *
 * Renders page 1 of a real sample advisory to a JPEG and wraps it in a minimal
 * one-page PDF with no text layer — i.e. what a scanner produces. Committed as
 * test/fixtures/scanned-advisory.pdf so the test suite does not need a
 * rendering stack to run.
 */
import { writeFile } from 'node:fs/promises'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { renderPageAsImage } from 'unpdf'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { config } from '../src/config.js'

const SOURCE = resolve(config.paths.samples, 'black-basta-aa24-131a.pdf')
const OUT = resolve(config.paths.repoRoot, 'server', 'test', 'fixtures', 'scanned-advisory.pdf')

/** Minimal single-page PDF wrapping one JPEG. Offsets tracked for the xref. */
function buildPdf(jpeg, width, height) {
  const chunks = []
  const offsets = []
  let length = 0

  const push = (buf) => {
    const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf, 'latin1')
    chunks.push(b)
    length += b.length
  }
  const obj = (n, body) => {
    offsets[n] = length
    push(`${n} 0 obj\n`)
    push(body)
    push('\nendobj\n')
  }

  const content = `q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`

  push('%PDF-1.4\n')
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>')
  obj(
    3,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] ` +
      `/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`,
  )

  offsets[4] = length
  push(`4 0 obj\n`)
  push(
    `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
  )
  push(jpeg)
  push('\nendstream\nendobj\n')

  obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`)

  const xref = length
  let table = `xref\n0 6\n0000000000 65535 f \n`
  for (let i = 1; i <= 5; i++) {
    table += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  push(table)
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)

  return Buffer.concat(chunks)
}

const png = await renderPageAsImage(new Uint8Array(await readFile(SOURCE)), 1, {
  scale: 2,
  canvasImport: () => import('@napi-rs/canvas'),
})

const image = await loadImage(Buffer.from(png))
const canvas = createCanvas(image.width, image.height)
const ctx = canvas.getContext('2d')
// Flatten onto white: the source render has an alpha channel, JPEG has none.
ctx.fillStyle = '#ffffff'
ctx.fillRect(0, 0, image.width, image.height)
ctx.drawImage(image, 0, 0)

const jpeg = await canvas.encode('jpeg', 92)
await writeFile(OUT, buildPdf(jpeg, image.width, image.height))
console.log(`wrote ${OUT} (${image.width}x${image.height}, ${(jpeg.length / 1024) | 0} KB jpeg)`)
