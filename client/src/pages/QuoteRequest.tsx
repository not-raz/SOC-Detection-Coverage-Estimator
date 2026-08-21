import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, fetchProfile, requestEstimate } from '../api'
import { VERDICT_LABEL } from '../constants'
import { QuotePageChatbot } from '../components/QuotePageChatbot'
import type { AssessmentReport, EstimateResponse, Profile } from '../types'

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

function money(value: number | null, currency: string) {
  if (value === null) return '—'
  return `${value.toLocaleString()} ${currency}`
}

/** The stat rail, styled after the Mobula report's summary strip. */
function CoverageRail({ report }: { report: AssessmentReport }) {
  if (!report.coverage) return null
  const { percent, counts, scorable } = report.coverage
  return (
    <>
      <div className="rail">
        <div className="stat stat--headline">
          <span className="v">{percent}%</span>
          <span className="k">coverage</span>
        </div>
        <div className="stat stat--good">
          <span className="v">{counts.covered}</span>
          <span className="k">covered</span>
        </div>
        <div className="stat stat--warn">
          <span className="v">{counts.partial}</span>
          <span className="k">partial</span>
        </div>
        <div className="stat stat--bad">
          <span className="v">{counts.gap}</span>
          <span className="k">gaps</span>
        </div>
        <div className="stat stat--dim">
          <span className="v">{counts.outOfScope}</span>
          <span className="k">out of scope</span>
        </div>
        <div className="stat stat--dim">
          <span className="v">{scorable}</span>
          <span className="k">scored</span>
        </div>
      </div>
      <div className="meter">
        <span style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
      </div>
    </>
  )
}

function ReportView({ report }: { report: AssessmentReport }) {
  const currency = report.quote?.currency ?? 'ILS'
  return (
    <>
      <section className="card card--accent">
        <p className="eyebrow">{report.document.reportType.replace(/-/g, ' ')}</p>
        <h2>{report.document.title}</h2>
        <div className="chips">
          <span className="pill">{report.document.publisher}</span>
          <span className="pill">{report.document.publishedDate}</span>
          <span className="pill">{report.document.pages} pages</span>
          <span className="pill pill--inferred">{report.document.threatActor}</span>
        </div>
        <p className="lede">{report.document.summary}</p>
        {report.document.targetedSectors.length > 0 ? (
          <p className="hint">
            Targeted sectors: <strong>{report.document.targetedSectors.join(', ')}</strong>
          </p>
        ) : null}
      </section>

      <CoverageRail report={report} />

      {report.quote ? (
        <section className="card">
          <div className="sec-head" style={{ marginTop: 0 }}>
            <h2>Remediation quote</h2>
            <span className="count">{report.quote.items.length} line items</span>
          </div>
          <p className="lede">
            <strong>{money(report.quote.total, currency)}</strong> to close the gaps this report
            exposes.
          </p>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Work item</th>
                  <th className="num">Qty</th>
                  <th className="num">Unit</th>
                  <th className="num">Line total</th>
                </tr>
              </thead>
              <tbody>
                {report.quote.items.map((item, i) => (
                  <tr key={`${item.kind}-${item.techniqueId ?? i}`}>
                    <td>
                      {item.summary}
                      <br />
                      <span className="muted small">{item.detail}</span>
                    </td>
                    <td className="num">{item.quantity}</td>
                    <td className="num">{money(item.unitRate, currency)}</td>
                    <td className="num">{money(item.lineTotal, currency)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th colSpan={3}>Total</th>
                  <th className="num">{money(report.quote.total, currency)}</th>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      ) : null}

      {report.narrative ? (
        <section className="card">
          <div className="sec-head" style={{ marginTop: 0 }}>
            <h2>Executive summary</h2>
          </div>
          <p className="lede">{report.narrative.executiveSummary}</p>

          <h3>How an attacker would move</h3>
          <p className="lede">{report.narrative.riskNarrative}</p>

          <h3>Priorities</h3>
          <ol className="summary-list">
            {report.narrative.topRecommendations.map((rec) => (
              <li key={rec.title}>
                <strong>{rec.title}</strong>
                <br />
                <span className="muted small">{rec.why}</span>
                {rec.techniqueIds.length > 0 ? (
                  <div className="chips">
                    {rec.techniqueIds.map((id) => (
                      <span key={id} className="pill">
                        {id}
                      </span>
                    ))}
                  </div>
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
        <div className="sec-head" style={{ marginTop: 0 }}>
          <h2>Technique by technique</h2>
          <span className="count">{report.findings.length} techniques</span>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Technique</th>
                <th>Verdict</th>
                <th>Source</th>
                <th>Why</th>
              </tr>
            </thead>
            <tbody>
              {report.findings.map((f) => {
                const detected = report.techniques.find((t) => t.id === f.techniqueId)
                return (
                  <tr key={f.techniqueId}>
                    <td>
                      <span className="tid">{f.techniqueId}</span>
                      <br />
                      <span className="muted small">{detected?.name}</span>
                    </td>
                    <td>
                      <span className={`pill pill--${f.verdict}`}>
                        {VERDICT_LABEL[f.verdict] ?? f.verdict}
                      </span>
                    </td>
                    <td>
                      {detected?.source === 'inferred' ? (
                        <span className="pill pill--inferred">
                          inferred {Math.round(detected.confidence * 100)}%
                        </span>
                      ) : (
                        <span className="pill">stated</span>
                      )}
                    </td>
                    <td className="small">{f.reasons.join(' ')}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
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
            invented line items into a customer quote.
          </p>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Technique</th>
                  <th>Confidence</th>
                  <th>Evidence</th>
                </tr>
              </thead>
              <tbody>
                {result.report.needsConfirmation.map((t) => (
                  <tr key={t.id}>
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
            <button type="button" className="btn btn-primary" onClick={() => void run(true)}>
              Accept and price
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
