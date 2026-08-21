import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { ApiError, fetchHealth, fetchProfile } from '../api'
import { DEFAULT_PASSWORD, DEFAULT_USERNAME } from '../constants'
import { useAuth } from '../context/AuthContext'
import { firstIncompleteStep, isSetupComplete } from '../utils/pricingProgress'

export function Login() {
  const { username, login } = useAuth()
  const navigate = useNavigate()
  const [user, setUser] = useState(DEFAULT_USERNAME)
  const [password, setPassword] = useState(DEFAULT_PASSWORD)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [llmWarning, setLlmWarning] = useState<string | null>(null)

  // Tell the user up front if the API has no model key, rather than letting
  // them fill in a whole rate card and fail at the upload step.
  useEffect(() => {
    fetchHealth()
      .then((h) => {
        if (!h.llmConfigured) {
          setLlmWarning(
            'The API is running but OPENROUTER_API_KEY is not set, so analysis will fail. Add it to .env and restart the api container.',
          )
        }
      })
      .catch(() => setLlmWarning('Cannot reach the API on this host yet.'))
  }, [])

  /** Where to land after a successful sign-in depends on setup progress. */
  async function routeAfterLogin() {
    try {
      const { profile } = await fetchProfile()
      if (isSetupComplete(profile)) navigate('/quote', { replace: true })
      else navigate(`/pricing/${firstIncompleteStep(profile)}`, { replace: true })
    } catch (err) {
      // 404 simply means this account has not set up pricing yet.
      if (err instanceof ApiError && err.status === 404) {
        navigate('/pricing/1', { replace: true })
        return
      }
      throw err
    }
  }

  useEffect(() => {
    if (username) void routeAfterLogin()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once when a session already exists
  }, [username])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await login(user, password)
      await routeAfterLogin()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page page--narrow">
      <p className="eyebrow">Detection coverage estimator</p>
      <h1>Sign in</h1>
      <p className="lede">
        Upload a threat report, find out which of its techniques your detections would miss, and
        price the work to close the gap.
      </p>
      <p className="hint">
        Seeded account: username <strong>{DEFAULT_USERNAME}</strong>, password{' '}
        <strong>{DEFAULT_PASSWORD}</strong>.
      </p>
      {llmWarning ? (
        <p className="form-error" role="status">
          {llmWarning}
        </p>
      ) : null}
      <form className="card form" onSubmit={onSubmit}>
        <label className="field">
          <span>Username</span>
          <input
            autoComplete="username"
            value={user}
            onChange={(e) => setUser(e.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  )
}
