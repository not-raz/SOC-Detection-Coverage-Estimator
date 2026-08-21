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
    <div className="page page--wide">
      <p className="eyebrow">Assessment history</p>
      <h1>Previous assessments</h1>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      {rows === null && !error ? <p className="muted">Loading…</p> : null}

      {rows && rows.length === 0 ? (
        <p className="lede">Nothing yet. Run your first assessment from the Assess tab.</p>
      ) : null}

      {rows && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>Report</th>
              <th>Actor</th>
              <th>Coverage</th>
              <th>Gaps</th>
              <th>Cost</th>
              <th>When</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <strong>{r.report_title ?? r.filename}</strong>
                  <br />
                  <span className="muted small">{r.filename}</span>
                  {r.status !== 'complete' ? (
                    <>
                      <br />
                      <span className="badge badge--partial">{r.status}</span>
                    </>
                  ) : null}
                </td>
                <td>{r.threat_actor ?? '—'}</td>
                <td>{r.coverage_percent !== null ? `${r.coverage_percent}%` : '—'}</td>
                <td>{r.gap_count ?? '—'}</td>
                <td>
                  {r.total_cost !== null
                    ? `${Number(r.total_cost).toLocaleString()} ${r.currency ?? ''}`
                    : '—'}
                </td>
                <td className="small">{new Date(r.created_at).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  )
}
