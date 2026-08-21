import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { ApiError, fetchLogSources, fetchProfile, saveProfile } from '../api'
import { WIZARD_STEPS } from '../constants'
import type { LogSource, Profile, RateKey } from '../types'
import { firstIncompleteStep } from '../utils/pricingProgress'

const EMPTY_PROFILE: Profile = {
  customerName: 'Demo Customer',
  currency: 'ILS',
  rates: {},
  collectedLogSources: [],
}

function parseAmount(raw: string): number | null {
  const n = Number.parseFloat(raw.replace(',', '.'))
  if (Number.isNaN(n) || n < 0) return null
  return n
}

export function PricingPage() {
  const { step: stepParam } = useParams()
  const navigate = useNavigate()
  const step = Number.parseInt(stepParam ?? '', 10)
  const stepDef = WIZARD_STEPS.find((s) => s.step === step)

  const [profile, setProfile] = useState<Profile | null>(null)
  const [logSources, setLogSources] = useState<LogSource[]>([])
  const [value, setValue] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const [{ profile: p }, sources] = await Promise.all([
          fetchProfile().catch((err) => {
            if (err instanceof ApiError && err.status === 404) {
              return { profile: EMPTY_PROFILE, missingRates: [] }
            }
            throw err
          }),
          fetchLogSources(),
        ])
        if (cancelled) return
        setProfile(p)
        setLogSources(sources)
        setSelected(p.collectedLogSources)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load profile')
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  // Re-seed the input whenever the step or the loaded profile changes.
  useEffect(() => {
    if (!profile || !stepDef) return
    if (stepDef.kind === 'rate') {
      const saved = profile.rates[stepDef.key as RateKey]
      setValue(typeof saved === 'number' ? String(saved) : '')
    }
  }, [profile, stepDef])

  const grouped = useMemo(() => {
    const byCategory = new Map<string, LogSource[]>()
    for (const s of logSources) {
      if (!byCategory.has(s.category)) byCategory.set(s.category, [])
      byCategory.get(s.category)!.push(s)
    }
    return [...byCategory.entries()]
  }, [logSources])

  if (!stepDef || Number.isNaN(step)) {
    return <Navigate to="/pricing/1" replace />
  }
  if (error && !profile) {
    return (
      <div className="page">
        <p className="form-error" role="alert">
          {error}
        </p>
      </div>
    )
  }
  if (!profile) {
    return (
      <div className="page">
        <p className="muted">Loading…</p>
      </div>
    )
  }

  async function persist(next: Profile) {
    setBusy(true)
    setError(null)
    try {
      const { profile: saved } = await saveProfile(next)
      setProfile(saved)
      if (step < WIZARD_STEPS.length) navigate(`/pricing/${step + 1}`)
      else navigate('/quote')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save')
    } finally {
      setBusy(false)
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)

    if (stepDef!.kind === 'rate') {
      const amount = parseAmount(value.trim())
      if (amount === null) {
        setError('Enter a valid non-negative number.')
        return
      }
      await persist({
        ...profile!,
        rates: { ...profile!.rates, [stepDef!.key as RateKey]: amount },
      })
      return
    }

    if (selected.length === 0) {
      setError('Select at least one log source — with none, nothing can be detected.')
      return
    }
    await persist({ ...profile!, collectedLogSources: selected })
  }

  function toggle(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  return (
    <div className="page">
      <p className="eyebrow">
        Pricing setup — step {step} of {WIZARD_STEPS.length}
      </p>
      <h1>{stepDef.title}</h1>
      <p className="lede">{stepDef.description}</p>

      <div className="steps" aria-hidden="true">
        {WIZARD_STEPS.map((s) => (
          <span
            key={s.step}
            className={s.step < step ? 'done' : s.step === step ? 'current' : ''}
          />
        ))}
      </div>

      <form className="card form" onSubmit={onSubmit}>
        {stepDef.kind === 'rate' ? (
          <label className="field">
            <span>
              {stepDef.unitHint} ({profile.currency})
            </span>
            <input
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="0"
              aria-invalid={!!error}
            />
          </label>
        ) : (
          <div className="source-groups">
            {grouped.map(([category, sources]) => (
              <fieldset key={category} className="source-group">
                <legend>{category}</legend>
                {sources.map((s) => (
                  <label key={s.id} className="check">
                    <input
                      type="checkbox"
                      checked={selected.includes(s.id)}
                      onChange={() => toggle(s.id)}
                    />
                    <span>{s.name}</span>
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
        )}

        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="row">
          {step > 1 ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => navigate(`/pricing/${step - 1}`)}
            >
              Back
            </button>
          ) : (
            <span />
          )}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy
              ? 'Saving…'
              : step < WIZARD_STEPS.length
                ? 'Save and continue'
                : 'Save and start assessing'}
          </button>
        </div>
      </form>

      <p className="hint">
        Next unfinished step: {firstIncompleteStep(profile) > WIZARD_STEPS.length
          ? 'none, setup is complete'
          : `step ${firstIncompleteStep(profile)}`}
      </p>
    </div>
  )
}
