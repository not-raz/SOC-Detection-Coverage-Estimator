import { useEffect, useState } from 'react'
import { fetchAssessments } from '../api'
import type { AssessmentSummary } from '../types'

/**
 * Past assessments. The point of persisting them is trend: run the same
 * advisory again after remediation lands and the coverage figure should move.
 */
export function History() {
  const [rows, setRows] = useState<AssessmentSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetchAssessments()
      .then(setRows)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load'))
  }, [])

  return (
    <div className="page">
      <p className="eyebrow">Assessment history</p>
      <h1>Previous assessments</h1>
      <p className="lede">
        Re-run the same report after remediation lands and the coverage figure should move. That
        delta is the evidence the work was worth buying.
      </p>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      {rows === null && !error ? <p className="hint">Loading…</p> : null}

      {rows && rows.length === 0 ? (
        <div className="card">
          <p className="lede" style={{ margin: 0 }}>
            Nothing yet. Run your first assessment from the Assess tab.
          </p>
        </div>
      ) : null}

      {rows && rows.length > 0 ? (
        <div className="card">
          <div className="sec-head" style={{ marginTop: 0 }}>
            <h2>Runs</h2>
            <span className="count">{rows.length} total</span>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Report</th>
                  <th>Actor</th>
                  <th className="num">Coverage</th>
                  <th className="num">Gaps</th>
                  <th className="num">Cost</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      {r.report_title ?? r.filename}
                      <br />
                      <span className="muted small">{r.filename}</span>
                      {r.status !== 'complete' ? (
                        <div className="chips">
                          <span className="pill pill--partial">{r.status}</span>
                        </div>
                      ) : null}
                    </td>
                    <td>{r.threat_actor ?? '—'}</td>
                    <td className="num">
                      {r.coverage_percent !== null ? `${r.coverage_percent}%` : '—'}
                    </td>
                    <td className="num">{r.gap_count ?? '—'}</td>
                    <td className="num">
                      {r.total_cost !== null
                        ? `${Number(r.total_cost).toLocaleString()} ${r.currency ?? ''}`
                        : '—'}
                    </td>
                    <td className="small">{new Date(r.created_at).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  )
}
