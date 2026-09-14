/**
 * The finished assessment: document identity, coverage hero, priced quote,
 * executive narrative and the technique-by-technique table.
 *
 * Shared between a freshly-run estimate and a stored one reopened from
 * history, so a past run renders identically to the day it was produced.
 */
import { VERDICT_LABEL } from '../constants'
import { CoverageHero } from './CoverageHero'
import type { AssessmentReport } from '../types'

function money(value: number | null, currency: string) {
  if (value === null) return '—'
  return `${value.toLocaleString()} ${currency}`
}

export function ReportView({ report }: { report: AssessmentReport }) {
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

      <CoverageHero report={report} />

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
              <ul className="summary-list plain">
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
