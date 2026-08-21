import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, fetchProfile, requestEstimate } from '../api'
import { VERDICT_LABEL } from '../constants'
import { QuotePageChatbot } from '../components/QuotePageChatbot'
import type { AssessmentReport, EstimateResponse, Profile } from '../types'

type Phase = 'idle' | 'running' | 'done' | 'error'

function money(value: number | null, currency: string) {
  if (value === null) return '—'
  return `${value.toLocaleString()} ${currency}`
}

function CoverageTiles({ report }: { report: AssessmentReport }) {
  if (!report.coverage) return null
  const { percent, counts, scorable } = report.coverage
  return (
    <div className="tiles">
      <div className="tile tile--headline">
        <span className="tile-value">{percent}%</span>
        <span className="tile-label">coverage of detectable techniques</span>
      </div>
      <div className="tile">
        <span className="tile-value">{counts.covered}</span>
        <span className="tile-label">covered</span>
      </div>
      <div className="tile">
        <span className="tile-value">{counts.partial}</span>
        <span className="tile-label">partial</span>
      </div>
      <div className="tile tile--warn">
        <span className="tile-value">{counts.gap}</span>
        <span className="tile-label">gaps</span>
      </div>
      <div className="tile tile--muted">
        <span className="tile-value">{counts.outOfScope}</span>
        <span className="tile-label">out of scope</span>
      </div>
      <div className="tile tile--muted">
        <span className="tile-value">{scorable}</span>
        <span className="tile-label">scored</span>
      </div>
    </div>
  )
}

function ReportView({ report }: { report: AssessmentReport }) {
  const currency = report.quote?.currency ?? 'ILS'
  return (
    <>
      <section className="card">
        <p className="eyebrow">{report.document.reportType.replace(/-/g, ' ')}</p>
        <h2>{report.document.title}</h2>
        <p className="muted small">
          {report.document.publisher} · {report.document.publishedDate} ·{' '}
          {report.document.pages} pages · actor: {report.document.threatActor}
        </p>
        <p>{report.document.summary}</p>
        {report.document.targetedSectors.length > 0 ? (
          <p className="muted small">
            Targeted sectors: {report.document.targetedSectors.join(', ')}
          </p>
        ) : null}
      </section>

      <CoverageTiles report={report} />

      {report.quote ? (
        <section className="card">
          <h2>Remediation quote</h2>
          <p className="lede">
            {money(report.quote.total, currency)} to close the gaps this report exposes.
          </p>
          <table className="table">
            <thead>
              <tr>
                <th>Work item</th>
                <th>Qty</th>
                <th>Unit</th>
                <th>Line total</th>
              </tr>
            </thead>
            <tbody>
              {report.quote.items.map((item, i) => (
                <tr key={`${item.kind}-${item.techniqueId ?? i}`}>
                  <td>
                    <strong>{item.summary}</strong>
                    <br />
                    <span className="muted small">{item.detail}</span>
                  </td>
                  <td>{item.quantity}</td>
                  <td>{money(item.unitRate, currency)}</td>
                  <td>{money(item.lineTotal, currency)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th colSpan={3}>Total</th>
                <th>{money(report.quote.total, currency)}</th>
              </tr>
            </tfoot>
          </table>
        </section>
      ) : null}

      {report.narrative ? (
        <section className="card">
          <h2>Executive summary</h2>
          <p>{report.narrative.executiveSummary}</p>
          <h3>How an attacker would move</h3>
          <p>{report.narrative.riskNarrative}</p>
          <h3>Priorities</h3>
          <ol className="summary-list">
            {report.narrative.topRecommendations.map((rec) => (
              <li key={rec.title}>
                <strong>{rec.title}</strong>
                <br />
                <span className="muted small">{rec.why}</span>
                {rec.techniqueIds.length > 0 ? (
                  <>
                    <br />
                    <span className="muted small">{rec.techniqueIds.join(', ')}</span>
                  </>
                ) : null}
              </li>
            ))}
          </ol>
          {report.narrative.assumptions.length > 0 ? (
            <>
              <h3>Assumptions</h3>
              <ul className="summary-list">
                {report.narrative.assumptions.map((a) => (
                  <li key={a} className="muted small">
                    {a}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </section>
      ) : null}

      <section className="card">
        <h2>Technique by technique</h2>
        <table className="table">
          <thead>
            <tr>
              <th>Technique</th>
              <th>Verdict</th>
              <th>Why</th>
            </tr>
          </thead>
          <tbody>
            {report.findings.map((f) => {
              const detected = report.techniques.find((t) => t.id === f.techniqueId)
              return (
                <tr key={f.techniqueId}>
                  <td>
                    <strong>{f.techniqueId}</strong>
                    <br />
                    <span className="muted small">{detected?.name}</span>
                    {detected?.source === 'inferred' ? (
                      <>
                        <br />
                        <span className="badge badge--inferred">
                          inferred · {Math.round(detected.confidence * 100)}%
                        </span>
                      </>
                    ) : null}
                  </td>
                  <td>
                    <span className={`badge badge--${f.verdict}`}>
                      {VERDICT_LABEL[f.verdict] ?? f.verdict}
                    </span>
                  </td>
                  <td className="small">{f.reasons.join(' ')}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>
    </>
  )
}

export function QuoteRequest() {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<EstimateResponse | null>(null)

  useEffect(() => {
    fetchProfile()
      .then(({ profile: p }) => setProfile(p))
      .catch((err) => {
        if (!(err instanceof ApiError && err.status === 404)) {
          setError(err instanceof Error ? err.message : 'Failed to load profile')
        }
      })
  }, [])

  async function run(autoConfirm: boolean) {
    if (!file) return
    setPhase('running')
    setError(null)
    try {
      const res = await requestEstimate(file, { autoConfirm })
      setResult(res)
      setPhase('done')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Analysis failed')
      setPhase('error')
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    void run(false)
  }

  const needsConfirmation = result?.status === 'needs-confirmation'

  return (
    <div className="page page--wide">
      <p className="eyebrow">Assess a threat report</p>
      <h1>Coverage and cost estimate</h1>
      <p className="lede">
        Upload a threat report as PDF — a government advisory, vendor research or a pentest report.
        The agents extract its techniques, compare them with your detection catalogue and price the
        work to close whatever is missing.
      </p>

      {profile ? (
        <p className="hint">
          Pricing for <strong>{profile.customerName}</strong> in {profile.currency}, collecting{' '}
          {profile.collectedLogSources.length} log source
          {profile.collectedLogSources.length === 1 ? '' : 's'}.{' '}
          <Link to="/pricing/1">Edit rates</Link>
        </p>
      ) : null}

      <form className="card form" onSubmit={onSubmit}>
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
        <button type="submit" className="btn btn-primary" disabled={!file || phase === 'running'}>
          {phase === 'running' ? 'Agents working…' : 'Run assessment'}
        </button>
        {phase === 'running' ? (
          <p className="muted small">
            Reading the document, mapping techniques to ATT&amp;CK, checking your rules and pricing
            the gaps. This usually takes 20–60 seconds.
          </p>
        ) : null}
      </form>

      {needsConfirmation && result ? (
        <section className="card card--warn">
          <h2>Confirm low-confidence techniques</h2>
          <p>
            The report did not state these techniques explicitly — they were inferred from its
            wording, with confidence below the threshold. Nothing has been priced yet, because
            guessing here would put invented line items into a customer quote.
          </p>
          <ul className="summary-list">
            {result.report.needsConfirmation.map((t) => (
              <li key={t.id}>
                <strong>
                  {t.id} {t.name}
                </strong>{' '}
                <span className="badge badge--inferred">
                  {Math.round(t.confidence * 100)}% confident
                </span>
                <br />
                <span className="muted small">{t.evidence}</span>
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-primary" onClick={() => void run(true)}>
            Accept these and price the assessment
          </button>
        </section>
      ) : null}

      {result && !needsConfirmation ? <ReportView report={result.report} /> : null}

      {profile ? (
        <QuotePageChatbot
          profile={profile}
          onProfileUpdated={(p) => setProfile(p)}
        />
      ) : null}
    </div>
  )
}
