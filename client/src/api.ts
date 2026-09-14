/**
 * Thin API client. One place that knows the base URL, the bearer token and how
 * errors come back, so components never touch fetch directly.
 */
import type {
  AssessmentSummary,
  DetectionRule,
  EstimateResponse,
  LogSource,
  Profile,
  StoredAssessment,
} from './types'

const BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? 'http://localhost:8080/api'

const TOKEN_KEY = 'soc_estimator_token'
const USER_KEY = 'soc_estimator_user'

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setSession(token: string | null, username: string | null) {
  try {
    if (token && username) {
      localStorage.setItem(TOKEN_KEY, token)
      localStorage.setItem(USER_KEY, username)
    } else {
      localStorage.removeItem(TOKEN_KEY)
      localStorage.removeItem(USER_KEY)
    }
  } catch {
    /* private browsing — session simply will not persist */
  }
}

export function getStoredUsername(): string | null {
  try {
    return localStorage.getItem(USER_KEY)
  } catch {
    return null
  }
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken()
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (init.body && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json')
  }

  let res: Response
  try {
    res = await fetch(`${BASE_URL}${path}`, { ...init, headers })
  } catch {
    throw new ApiError(0, 'Cannot reach the API. Is the server running?')
  }

  const text = await res.text()
  const body = text ? (JSON.parse(text) as Record<string, unknown>) : {}

  if (!res.ok) {
    throw new ApiError(res.status, (body.error as string) ?? `request failed (${res.status})`)
  }
  return body as T
}

// ---- auth ----------------------------------------------------------------

export async function login(username: string, password: string) {
  const data = await request<{ token: string; username: string }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  })
  setSession(data.token, data.username)
  return data
}

// ---- reference data ------------------------------------------------------

export const fetchLogSources = () =>
  request<{ logSources: LogSource[] }>('/catalog/log-sources').then((r) => r.logSources)

export const fetchRules = (q?: string) =>
  request<{ rules: DetectionRule[] }>(
    `/catalog/rules${q ? `?q=${encodeURIComponent(q)}` : ''}`,
  ).then((r) => r.rules)

// ---- profile -------------------------------------------------------------

export const fetchProfile = () =>
  request<{ profile: Profile; missingRates: string[] }>('/profile')

export const saveProfile = (profile: Profile) =>
  request<{ profile: Profile; missingRates: string[] }>('/profile', {
    method: 'PUT',
    body: JSON.stringify(profile),
  })

export const sendChat = (message: string, history: { role: string; text: string }[] = []) =>
  request<{
    understood: boolean
    /** 'update' changed the profile; 'question' and 'unclear' only replied. */
    intent: 'update' | 'question' | 'unclear'
    reply: string
    profile: Profile
    missingRates?: string[]
  }>(
    '/profile/chat',
    { method: 'POST', body: JSON.stringify({ message, history }) },
  )

// ---- estimation ----------------------------------------------------------

export function requestEstimate(file: File, opts: { autoConfirm?: boolean } = {}) {
  const form = new FormData()
  form.append('report', file)
  const query = opts.autoConfirm ? '?autoConfirm=true' : ''
  return request<EstimateResponse>(`/estimate${query}`, { method: 'POST', body: form })
}

export const fetchAssessments = () =>
  request<{ assessments: AssessmentSummary[] }>('/assessments').then((r) => r.assessments)

/** One stored run, so a past assessment can be reopened in full. */
export const fetchAssessment = (id: number) => request<StoredAssessment>(`/assessments/${id}`)

/**
 * Submit the analyst's ruling on a pending run. The server resumes from the
 * techniques it already stored, so what gets priced is exactly what was shown
 * here — the PDF is not uploaded again and detection is not re-run.
 */
export const confirmAssessment = (id: number, confirmedTechniqueIds: string[]) =>
  request<EstimateResponse>(`/assessments/${id}/confirm`, {
    method: 'POST',
    body: JSON.stringify({ confirmedTechniqueIds }),
  })

export const fetchHealth = () =>
  request<{ ok: boolean; llmConfigured: boolean; model: string }>('/health')
