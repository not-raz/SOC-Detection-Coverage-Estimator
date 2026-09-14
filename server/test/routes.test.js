/**
 * HTTP-level tests against the real app: the real router, the real auth
 * middleware and the real error handler, mounted with createApp().
 *
 * Everything here is deliberately chosen to be answerable before the request
 * reaches the database, so the suite stays runnable with `npm test` and no
 * Postgres. What is being pinned down is the contract a client sees: a bad
 * upload is a 4xx with a usable message, never a 500.
 */
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createApp } from '../src/index.js'
import { signToken } from '../src/middleware/auth.js'
import { config, llmConfigured } from '../src/config.js'

let base
let server

before(async () => {
  server = createApp().listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})

after(() => new Promise((resolve) => server.close(resolve)))

const token = () => signToken({ id: 1, username: 'demo' })
const auth = () => ({ Authorization: `Bearer ${token()}` })

/** Multipart upload with one named file part. */
async function postFile(path, { name, type, body }, headers = {}) {
  const form = new FormData()
  form.append('report', new Blob([body], { type }), name)
  return fetch(`${base}${path}`, { method: 'POST', body: form, headers })
}

// ---- health --------------------------------------------------------------

test('health reports the model and the optional providers', async () => {
  const res = await fetch(`${base}/api/health`)
  const body = await res.json()

  assert.equal(res.status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.model, config.llm.model)
  assert.equal(body.ocr, config.ocrProvider)
  assert.equal(body.embeddings, config.embeddingsProvider)
})

// ---- auth ----------------------------------------------------------------

test('a protected route without a token is 401, not 500', async () => {
  const res = await fetch(`${base}/api/profile`)
  assert.equal(res.status, 401)
  assert.match((await res.json()).error, /missing bearer token/)
})

test('a forged token is rejected', async () => {
  const res = await fetch(`${base}/api/profile`, {
    headers: { Authorization: 'Bearer not.a.real.token' },
  })
  assert.equal(res.status, 401)
  assert.match((await res.json()).error, /invalid or expired token/)
})

test('login with a malformed body is a 400 before any lookup', async () => {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'demo' }),
  })
  assert.equal(res.status, 400)
})

// ---- uploads -------------------------------------------------------------

test('a non-PDF upload is refused with an explanation', async () => {
  const res = await postFile(
    '/api/estimate',
    { name: 'notes.txt', type: 'text/plain', body: 'hello' },
    auth(),
  )

  assert.equal(res.status, 400)
  assert.match((await res.json()).error, /only PDF uploads are accepted/)
})

test('an estimate with no file at all is refused', async () => {
  const res = await fetch(`${base}/api/estimate`, { method: 'POST', headers: auth() })

  assert.equal(res.status, 400)
  assert.match((await res.json()).error, /PDF file is required/)
})

test('an oversized PDF is refused with the limit stated', async () => {
  const oversized = Buffer.alloc(config.upload.maxBytes + 1024, 0x20)
  const res = await postFile(
    '/api/estimate',
    { name: 'huge.pdf', type: 'application/pdf', body: oversized },
    auth(),
  )

  assert.equal(res.status, 400)
  assert.match((await res.json()).error, /larger than the \d+MB limit/)
})

test('a real PDF gets past the upload guards', async (t) => {
  if (llmConfigured) {
    t.skip('OPENROUTER_API_KEY is set, so this request would reach the database')
    return
  }
  const pdf = await readFile(join(config.paths.samples, 'black-basta-aa24-131a.pdf'))
  const res = await postFile(
    '/api/estimate',
    { name: 'advisory.pdf', type: 'application/pdf', body: pdf },
    auth(),
  )

  // Accepted as a file, then stopped on configuration rather than on the upload.
  assert.equal(res.status, 503)
  assert.match((await res.json()).error, /OPENROUTER_API_KEY/)
})

// ---- confirmation --------------------------------------------------------

test('confirming a non-numeric assessment id is a 400', async () => {
  const res = await fetch(`${base}/api/assessments/not-a-number/confirm`, {
    method: 'POST',
    headers: { ...auth(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmedTechniqueIds: [] }),
  })

  assert.equal(res.status, 400)
  assert.match((await res.json()).error, /invalid id/)
})

test('confirming with a non-array body is a 400', async () => {
  const res = await fetch(`${base}/api/assessments/1/confirm`, {
    method: 'POST',
    headers: { ...auth(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmedTechniqueIds: 'T1003' }),
  })

  assert.equal(res.status, 400)
  assert.match((await res.json()).error, /array of technique ids/)
})

test('confirming without a token is 401', async () => {
  const res = await fetch(`${base}/api/assessments/1/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmedTechniqueIds: [] }),
  })

  assert.equal(res.status, 401)
})

// ---- everything else -----------------------------------------------------

test('an unknown path is a 404 naming the method and path', async () => {
  const res = await fetch(`${base}/api/nope`)

  assert.equal(res.status, 404)
  assert.match((await res.json()).error, /no route for GET \/api\/nope/)
})

test('a disallowed origin is refused as a client error, not a server fault', async () => {
  const res = await fetch(`${base}/api/health`, {
    headers: { Origin: 'http://evil.example' },
  })

  assert.equal(res.status, 403)
  assert.match((await res.json()).error, /is not allowed/)
})
