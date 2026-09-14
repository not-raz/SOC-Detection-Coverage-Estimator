import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, confirmAssessment, fetchProfile, requestEstimate } from '../api'
import { QuotePageChatbot } from '../components/QuotePageChatbot'
import { ReportView } from '../components/ReportView'
import type { EstimateResponse, Profile } from '../types'

type Phase = 'idle' | 'running' | 'done' | 'error'

/** Shown in the empty state so the pipeline is legible before the first run. */
const AGENT_STEPS: [string, string][] = [
  ['Input', 'Validates your rate card and which log sources this customer actually sends.'],
  ['PDF Analysis', 'Pulls the text layer and identifies the report: publisher, date, actor.'],
  [
    'Task Detection',
    'Reads technique ids printed in the report, then infers the ones described only in prose, each with a confidence score.',
  ],
  [
    'Pricing',
    'Decides covered / partial / gap per technique against your rules, then applies your rates.',
  ],
  ['Estimation', 'Totals the quote and writes the executive summary and priorities.'],
]

export function QuoteRequest() {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<EstimateResponse | null>(null)
  /** Which pending techniques the analyst has ticked. Everything starts ticked. */
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set())

  useEffect(() => {
    fetchProfile()
      .then(({ profile: p }) => setProfile(p))
      .catch((err) => {
        if (!(err instanceof ApiError && err.status === 404)) {
          setError(err instanceof Error ? err.message : 'Failed to load profile')
        }
      })
  }, [])

  async function run() {
    if (!file) return
    setPhase('running')
    setError(null)
    try {
      const res = await requestEstimate(file)
      setResult(res)
      setConfirmed(new Set((res.report.needsConfirmation ?? []).map((t) => t.id)))
      setPhase('done')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Analysis failed')
      setPhase('error')
    }
  }

  /**
   * Send the analyst's ruling. The server resumes from the techniques it
   * already stored, so the priced set is exactly the one shown on screen.
   */
  async function submitConfirmation() {
    if (!result) return
    setPhase('running')
    setError(null)
    try {
      const res = await confirmAssessment(result.id, [...confirmed])
      setResult(res)
      setPhase('done')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not price the confirmed techniques')
      setPhase('error')
    }
  }

  function toggle(id: string) {
    setConfirmed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    void run()
  }

  const needsConfirmation = result?.status === 'needs-confirmation'

  return (
    <div className="page">
      <p className="eyebrow">Assess a threat report</p>
      <h1>Coverage and cost estimate</h1>
      <p className="lede">
        Upload a threat report as PDF — a government advisory, vendor research or a pentest report.
        The agents extract its techniques, compare them with your detection catalogue and price the
        work to close whatever is missing.
      </p>

      {profile ? (
        <p className="hint">
          <strong>{profile.customerName}</strong> · {profile.currency} ·{' '}
          {profile.collectedLogSources.length} log source
          {profile.collectedLogSources.length === 1 ? '' : 's'} collected ·{' '}
          <Link to="/pricing/1">edit rates</Link>
        </p>
      ) : null}

      <form className={`card form${phase === 'running' ? ' working' : ''}`} onSubmit={onSubmit}>
        <label className="field">
          <span>Threat report (PDF)</span>
          <input
            type="file"
            accept="application/pdf"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </label>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="row">
          {phase === 'running' ? (
            <p className="spinner-note">
              Reading document · mapping ATT&amp;CK · checking rules · pricing gaps
            </p>
          ) : (
            <span />
          )}
          <button type="submit" className="btn btn-primary" disabled={!file || phase === 'running'}>
            {phase === 'running' ? 'Agents working…' : 'Run assessment'}
          </button>
        </div>
      </form>

      {needsConfirmation && result ? (
        <section className="card card--warn">
          <p className="eyebrow">Analyst confirmation required</p>
          <h2>Confirm low-confidence techniques</h2>
          <p className="lede">
            The report did not state these explicitly — they were inferred from its wording, below
            the confidence threshold. Nothing has been priced, because guessing here would put
            invented line items into a customer quote. Untick anything you do not accept: it is
            dropped from the assessment rather than billed.
          </p>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Accept</th>
                  <th>Technique</th>
                  <th>Confidence</th>
                  <th>Evidence</th>
                </tr>
              </thead>
              <tbody>
                {result.report.needsConfirmation.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <input
                        type="checkbox"
                        checked={confirmed.has(t.id)}
                        onChange={() => toggle(t.id)}
                        aria-label={`Accept ${t.id} ${t.name}`}
                      />
                    </td>
                    <td>
                      <span className="tid">{t.id}</span>
                      <br />
                      <span className="muted small">{t.name}</span>
                    </td>
                    <td>
                      <span className="pill pill--partial">
                        {Math.round(t.confidence * 100)}%
                      </span>
                    </td>
                    <td className="small">{t.evidence}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row" style={{ marginTop: 14, justifyContent: 'flex-end' }}>
            <span className="muted small">
              {confirmed.size} of {result.report.needsConfirmation.length} accepted
            </span>
            <button
              type="button"
              className="btn btn-primary"
              disabled={phase === 'running'}
              onClick={() => void submitConfirmation()}
            >
              {phase === 'running' ? 'Pricing…' : 'Price accepted techniques'}
            </button>
          </div>
        </section>
      ) : null}

      {result && !needsConfirmation ? <ReportView report={result.report} /> : null}

      {/* Empty state doubles as documentation of what the pipeline actually does. */}
      {!result && phase !== 'running' ? (
        <section className="card">
          <div className="sec-head" style={{ marginTop: 0 }}>
            <h2>What happens when you upload</h2>
            <span className="count">5 agents</span>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Does</th>
                </tr>
              </thead>
              <tbody>
                {AGENT_STEPS.map(([name, does]) => (
                  <tr key={name}>
                    <td>
                      <span className="tid">{name}</span>
                    </td>
                    <td className="small">{does}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="hint" style={{ margin: '14px 0 0' }}>
            Two sample advisories ship in <strong>data/samples/</strong> if you need something to
            try.
          </p>
        </section>
      ) : null}

      {profile ? (
        <QuotePageChatbot profile={profile} onProfileUpdated={(p) => setProfile(p)} />
      ) : null}
    </div>
  )
}
