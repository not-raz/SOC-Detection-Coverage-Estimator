import { useEffect, useState } from 'react'
import { fetchAssessment, fetchAssessments } from '../api'
import { ReportView } from '../components/ReportView'
import type { AssessmentSummary, StoredAssessment } from '../types'

/**
 * Past assessments. The point of persisting them is trend: run the same
 * advisory again after remediation lands and the coverage figure should move.
 *
 * Rows open the stored report in full, so the delta can actually be read
 * rather than inferred from two percentages.
 */
export function History() {
  const [rows, setRows] = useState<AssessmentSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [opened, setOpened] = useState<StoredAssessment | null>(null)
  const [openingId, setOpeningId] = useState<number | null>(null)

  useEffect(() => {
    fetchAssessments()
      .then(setRows)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load'))
  }, [])

  async function open(id: number) {
    setOpeningId(id)
    setError(null)
    try {
      setOpened(await fetchAssessment(id))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open that assessment')
    } finally {
      setOpeningId(null)
    }
  }

  if (opened) {
    return (
      <div className="page">
        <p className="eyebrow">Stored assessment</p>
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
          <h1>{opened.report.document?.title ?? opened.filename}</h1>
          <button type="button" className="btn" onClick={() => setOpened(null)}>
            ← Back to history
          </button>
        </div>
        <p className="hint">
          {opened.filename} · run {new Date(opened.created_at).toLocaleString()}
          {opened.status !== 'complete' ? ` · ${opened.status}` : ''}
        </p>
        {opened.report.coverage ? (
          <ReportView report={opened.report} />
        ) : (
          <div className="card">
            <p className="lede" style={{ margin: 0 }}>
              This run stopped for analyst confirmation and was never priced, so there is no
              coverage figure or quote to show. Re-run the report from the Assess tab.
            </p>
          </div>
        )}
      </div>
    )
  }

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
                  <th />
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
                    <td className="num">
                      <button
                        type="button"
                        className="btn"
                        disabled={openingId === r.id}
                        onClick={() => void open(r.id)}
                      >
                        {openingId === r.id ? 'Opening…' : 'Open'}
                      </button>
                    </td>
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
