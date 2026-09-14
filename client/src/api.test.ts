/**
 * Tests for the client's API layer.
 *
 * What matters here is the contract every page depends on: the bearer token is
 * attached, a file upload is left as multipart, and a server error arrives as
 * an ApiError carrying the server's own message — never a raw fetch rejection
 * or a silent undefined.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  ApiError,
  confirmAssessment,
  fetchAssessment,
  getToken,
  requestEstimate,
  setSession,
} from './api'

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })

const fail = (status: number, error: string) =>
  new Response(JSON.stringify({ error }), { status })

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  localStorage.clear()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/** The Request/RequestInit pair the code under test passed to fetch. */
const lastCall = () => {
  const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit]
  return { url, init, headers: new Headers(init.headers) }
}

describe('session handling', () => {
  test('a stored session is readable back', () => {
    setSession('tok', 'demo')
    expect(getToken()).toBe('tok')
  })

  test('clearing the session removes the token', () => {
    setSession('tok', 'demo')
    setSession(null, null)
    expect(getToken()).toBeNull()
  })
})

describe('request shaping', () => {
  test('the bearer token is attached when there is one', async () => {
    setSession('tok', 'demo')
    fetchMock.mockResolvedValue(ok({ id: 1 }))

    await fetchAssessment(1)

    expect(lastCall().headers.get('Authorization')).toBe('Bearer tok')
    expect(lastCall().url).toMatch(/\/assessments\/1$/)
  })

  test('no token means no Authorization header, rather than "Bearer null"', async () => {
    fetchMock.mockResolvedValue(ok({ id: 1 }))

    await fetchAssessment(1)

    expect(lastCall().headers.get('Authorization')).toBeNull()
  })

  test('a JSON body is sent as JSON', async () => {
    fetchMock.mockResolvedValue(ok({ status: 'complete' }))

    await confirmAssessment(7, ['T1003'])

    const { url, init, headers } = lastCall()
    expect(url).toMatch(/\/assessments\/7\/confirm$/)
    expect(init.method).toBe('POST')
    expect(headers.get('Content-Type')).toBe('application/json')
    expect(JSON.parse(init.body as string)).toEqual({ confirmedTechniqueIds: ['T1003'] })
  })

  test('a file upload is left as multipart for the browser to delimit', async () => {
    fetchMock.mockResolvedValue(ok({ id: 1, status: 'complete' }))

    await requestEstimate(new File(['x'], 'report.pdf', { type: 'application/pdf' }))

    const { init, headers } = lastCall()
    // Setting Content-Type by hand here would drop the multipart boundary.
    expect(headers.get('Content-Type')).toBeNull()
    expect(init.body).toBeInstanceOf(FormData)
    expect((init.body as FormData).get('report')).toBeInstanceOf(File)
  })

  test('autoConfirm is passed through as a query flag when asked for', async () => {
    fetchMock.mockResolvedValue(ok({ id: 1, status: 'complete' }))

    await requestEstimate(new File(['x'], 'r.pdf', { type: 'application/pdf' }), {
      autoConfirm: true,
    })

    expect(lastCall().url).toMatch(/\?autoConfirm=true$/)
  })
})

describe('error handling', () => {
  test("a server error surfaces the server's own message and status", async () => {
    // A fresh Response per call: a Response body can only be read once.
    fetchMock.mockImplementation(() => fail(422, 'This PDF has almost no text layer'))

    const err = await fetchAssessment(1).catch((e: unknown) => e)

    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ status: 422, message: 'This PDF has almost no text layer' })
  })

  test('an error with no body still produces a usable message', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 500 }))

    await expect(fetchAssessment(1)).rejects.toMatchObject({
      status: 500,
      message: 'request failed (500)',
    })
  })

  test('an unreachable API is reported as such, not as a fetch rejection', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))

    await expect(fetchAssessment(1)).rejects.toMatchObject({
      status: 0,
      message: 'Cannot reach the API. Is the server running?',
    })
  })
})
