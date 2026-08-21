import { TACTIC_ORDER, VERDICT_LABEL } from '../constants'
import type { AssessmentReport, Verdict } from '../types'

const RADIUS = 72
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

/** Donut gauge for the headline coverage figure. */
function Ring({ percent }: { percent: number }) {
  const clamped = Math.min(100, Math.max(0, percent))
  const filled = (clamped / 100) * CIRCUMFERENCE

  return (
    <div className="ring">
      <svg viewBox="0 0 168 168" role="img" aria-label={`${clamped}% coverage`}>
        <defs>
          <linearGradient id="ringGradient" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="var(--cyan)" />
            <stop offset="100%" stopColor="var(--accent)" />
          </linearGradient>
        </defs>
        <circle className="ring-track" cx="84" cy="84" r={RADIUS} />
        <circle
          className="ring-value"
          cx="84"
          cy="84"
          r={RADIUS}
          strokeDasharray={`${filled} ${CIRCUMFERENCE}`}
        />
      </svg>
      <div className="ring-label">
        <span className="pct">{clamped}%</span>
        <span className="cap">covered</span>
      </div>
    </div>
  )
}

/**
 * ATT&CK tactic matrix: one row per tactic in kill-chain order, one cell per
 * technique, coloured by verdict. This is the view a detection engineer reads
 * first — where in the chain can this adversary operate unseen.
 */
function TacticMatrix({ report }: { report: AssessmentReport }) {
  // Join findings to their tactics. A technique in two tactics appears in both,
  // which is correct: it is a gap in each stage it enables.
  const byTactic = new Map<string, { id: string; verdict: Verdict; name: string }[]>()

  for (const finding of report.findings) {
    const detected = report.techniques.find((t) => t.id === finding.techniqueId)
    const tactics = detected?.tactics?.length ? detected.tactics : ['unmapped']
    for (const tactic of tactics) {
      if (!byTactic.has(tactic)) byTactic.set(tactic, [])
      byTactic.get(tactic)!.push({
        id: finding.techniqueId,
        verdict: finding.verdict,
        name: detected?.name ?? finding.techniqueId,
      })
    }
  }

  const rows = TACTIC_ORDER.filter((t) => byTactic.has(t.id))
  const unmapped = byTactic.get('unmapped')
  if (unmapped) rows.push({ id: 'unmapped', label: 'Unmapped' })

  // Worst verdict first inside a row, so the eye lands on the gaps.
  const rank: Record<string, number> = { gap: 0, partial: 1, covered: 2, 'out-of-scope': 3 }

  return (
    <>
      <div className="matrix">
        {rows.map((tactic) => {
          const cells = [...(byTactic.get(tactic.id) ?? [])].sort(
            (a, b) => rank[a.verdict] - rank[b.verdict],
          )
          return (
            <div className="matrix-row" key={tactic.id}>
              <div className="matrix-label">{tactic.label}</div>
              <div className="matrix-cells">
                {cells.map((c) => (
                  <span
                    key={`${tactic.id}-${c.id}`}
                    className={`cell cell--${c.verdict}`}
                    title={`${c.id} ${c.name} — ${VERDICT_LABEL[c.verdict] ?? c.verdict}`}
                  >
                    {c.verdict === 'gap' ? '!' : ''}
                  </span>
                ))}
              </div>
            </div>
          )
        })}
      </div>
      <div className="legend">
        <span>
          <i style={{ background: 'var(--ok)' }} /> covered
        </span>
        <span>
          <i style={{ background: 'var(--warn)' }} /> partial
        </span>
        <span>
          <i style={{ background: 'var(--bad)' }} /> gap
        </span>
        <span>
          <i style={{ borderColor: 'var(--border-strong)', borderStyle: 'dashed' }} /> out of scope
        </span>
      </div>
    </>
  )
}

/** Headline panel: gauge, counters, cost, then the tactic matrix. */
export function CoverageHero({ report }: { report: AssessmentReport }) {
  if (!report.coverage) return null
  const { percent, counts, scorable } = report.coverage
  const quote = report.quote

  return (
    <>
      <section className="card card--hero">
        <div className="hero">
          <Ring percent={percent} />
          <div>
            <div className="counters">
              <div className="counter counter--ok">
                <span className="v">{counts.covered}</span>
                <span className="k">covered</span>
              </div>
              <div className="counter counter--warn">
                <span className="v">{counts.partial}</span>
                <span className="k">partial</span>
              </div>
              <div className="counter counter--bad">
                <span className="v">{counts.gap}</span>
                <span className="k">gaps</span>
              </div>
              <div className="counter counter--dim">
                <span className="v">{counts.outOfScope}</span>
                <span className="k">out of scope</span>
              </div>
              <div className="counter counter--dim">
                <span className="v">{scorable}</span>
                <span className="k">scored</span>
              </div>
            </div>
            {quote ? (
              <div style={{ marginTop: 16 }}>
                <div className="bigmoney">
                  {quote.total.toLocaleString()} {quote.currency}
                  <small>to close every gap</small>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </section>

      <section className="card card--accent">
        <div className="sec-head">
          <h2>Kill chain coverage</h2>
          <span className="count">{report.findings.length} techniques mapped</span>
        </div>
        <p className="lede" style={{ margin: '8px 0 0' }}>
          Each cell is one technique this report describes, placed in the stage of the attack it
          belongs to. Red is somewhere the adversary could operate without you seeing it.
        </p>
        <TacticMatrix report={report} />
      </section>
    </>
  )
}
