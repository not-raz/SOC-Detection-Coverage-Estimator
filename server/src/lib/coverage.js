/**
 * Deterministic coverage matching.
 *
 * Pure functions, no I/O, no LLM — so the numbers in the final quote are
 * reproducible and explainable. The LLM's job is to decide *which techniques
 * a report describes*; deciding *whether a technique is covered* is arithmetic
 * over the rule catalogue and belongs here.
 *
 * A technique counts as COVERED only if all three hold:
 *   1. a rule is tagged with that exact technique id
 *   2. that rule is in production (not tuning, not disabled)
 *   3. the log source the rule needs is actually being collected
 *
 * Anything weaker is PARTIAL, which is the honest answer and the interesting
 * one: "you have a rule but it is switched off" is a very different remediation
 * from "you have nothing at all".
 */

export const VERDICT = {
  COVERED: 'covered',
  PARTIAL: 'partial',
  GAP: 'gap',
  OUT_OF_SCOPE: 'out-of-scope',
}

/**
 * Tactics that play out on infrastructure the customer does not own — the
 * adversary browsing LinkedIn, buying leaked credentials, registering lookalike
 * domains. A SOC cannot detect these from its own telemetry, so counting them
 * as gaps would understate coverage and, worse, put unbillable line items in
 * the customer's quote. They are reported as advisory context instead.
 */
const OUT_OF_SCOPE_TACTICS = new Set(['reconnaissance', 'resource-development'])

/**
 * @param {{tactics: string[]}|undefined} technique
 * @returns {boolean} false when no defensive telemetry could reasonably see it
 */
export function isDetectable(technique) {
  if (!technique?.tactics?.length) return true // unknown -> assume in scope
  return !technique.tactics.every((t) => OUT_OF_SCOPE_TACTICS.has(t))
}

/** 'T1110.003' -> 'T1110'; 'T1110' -> null */
export function parentOf(techniqueId) {
  const dot = techniqueId.indexOf('.')
  return dot === -1 ? null : techniqueId.slice(0, dot)
}

/** True when the rule tag and the technique are the same family but not identical. */
function isRelated(tag, techniqueId) {
  if (tag === techniqueId) return false
  return tag === parentOf(techniqueId) || parentOf(tag) === techniqueId
}

/**
 * Classify one technique against the catalogue.
 *
 * @param {string} techniqueId
 * @param {Array} rules            catalogue rules
 * @param {Set<string>} collected  log source ids the customer actually collects
 * @returns {{techniqueId: string, verdict: string, reasons: string[], matchedRuleIds: string[], relatedRuleIds: string[], blockers: string[]}}
 */
export function classifyTechnique(techniqueId, rules, collected) {
  const exact = rules.filter((r) => r.attack.includes(techniqueId))
  const related = rules.filter((r) => r.attack.some((tag) => isRelated(tag, techniqueId)))

  const reasons = []
  const blockers = []

  // Best case first: an exact rule that is live and fed.
  const live = exact.filter(
    (r) => r.status === 'production' && collected.has(r.log_source),
  )
  if (live.length > 0) {
    reasons.push(
      `${live.length} production rule(s) tagged ${techniqueId} with their log source collected`,
    )
    return {
      techniqueId,
      verdict: VERDICT.COVERED,
      reasons,
      matchedRuleIds: live.map((r) => r.id),
      relatedRuleIds: related.map((r) => r.id),
      blockers,
    }
  }

  // A rule exists but something stops it from firing.
  if (exact.length > 0) {
    for (const r of exact) {
      if (r.status !== 'production') {
        reasons.push(`${r.id} is tagged ${techniqueId} but its status is "${r.status}"`)
        blockers.push(r.status === 'disabled' ? 'rule-disabled' : 'rule-in-tuning')
      }
      if (!collected.has(r.log_source)) {
        reasons.push(`${r.id} needs log source "${r.log_source}" which is not collected`)
        blockers.push('log-source-missing')
      }
    }
    return {
      techniqueId,
      verdict: VERDICT.PARTIAL,
      reasons,
      matchedRuleIds: exact.map((r) => r.id),
      relatedRuleIds: related.map((r) => r.id),
      blockers: [...new Set(blockers)],
    }
  }

  // No exact tag, but a parent or sibling technique is covered — genuinely partial.
  const relatedLive = related.filter(
    (r) => r.status === 'production' && collected.has(r.log_source),
  )
  if (relatedLive.length > 0) {
    reasons.push(
      `no rule is tagged ${techniqueId}, but ${relatedLive
        .map((r) => r.id)
        .join(', ')} cover a parent or sibling technique`,
    )
    return {
      techniqueId,
      verdict: VERDICT.PARTIAL,
      reasons,
      matchedRuleIds: [],
      relatedRuleIds: relatedLive.map((r) => r.id),
      blockers: ['tag-not-specific'],
    }
  }

  reasons.push(`no rule in the catalogue is tagged ${techniqueId}`)
  return {
    techniqueId,
    verdict: VERDICT.GAP,
    reasons,
    matchedRuleIds: [],
    relatedRuleIds: related.map((r) => r.id),
    blockers: ['no-rule'],
  }
}

/**
 * Score a whole report.
 *
 * PARTIAL counts as half a point. A weighted score is more honest than
 * covered/total, which would let a disabled rule read as full protection.
 * Out-of-scope techniques are excluded from the denominator entirely so the
 * percentage describes only what a SOC could actually have detected.
 *
 * @param {string[]} techniqueIds
 * @param {Array} rules
 * @param {string[]} collectedLogSources
 * @param {Map<string, {tactics: string[]}>} [techniqueIndex] id -> technique metadata
 */
export function scoreCoverage(techniqueIds, rules, collectedLogSources, techniqueIndex) {
  const collected = new Set(collectedLogSources)
  const unique = [...new Set(techniqueIds)]

  const results = unique.map((id) => {
    const technique = techniqueIndex?.get(id)
    if (techniqueIndex && !isDetectable(technique)) {
      return {
        techniqueId: id,
        verdict: VERDICT.OUT_OF_SCOPE,
        reasons: [
          `${id} is a ${technique.tactics.join('/')} technique carried out on infrastructure outside the customer estate; no SOC telemetry could detect it`,
        ],
        matchedRuleIds: [],
        relatedRuleIds: [],
        blockers: [],
      }
    }
    return classifyTechnique(id, rules, collected)
  })

  const counts = {
    covered: results.filter((r) => r.verdict === VERDICT.COVERED).length,
    partial: results.filter((r) => r.verdict === VERDICT.PARTIAL).length,
    gap: results.filter((r) => r.verdict === VERDICT.GAP).length,
    outOfScope: results.filter((r) => r.verdict === VERDICT.OUT_OF_SCOPE).length,
  }

  const scorable = counts.covered + counts.partial + counts.gap
  const weighted = counts.covered + counts.partial * 0.5
  const coveragePercent =
    scorable === 0 ? 0 : Math.round((weighted / scorable) * 1000) / 10

  return { total: unique.length, scorable, counts, coveragePercent, results }
}
