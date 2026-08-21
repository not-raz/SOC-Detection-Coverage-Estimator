/**
 * Turns coverage verdicts into a priced remediation plan.
 *
 * This is the direct analogue of the construction spec: detected work items
 * multiplied by user-defined unit rates, summed into a total estimate. Kept
 * pure and deterministic so every currency figure in the quote can be traced
 * back to a verdict and a rate.
 *
 * Rate card (5 inputs, mirroring the 5-step pricing wizard in the client):
 *   detectionRulePerRule  - author, test and deploy one new detection rule
 *   logSourceOnboarding   - onboard one new log source end to end
 *   ruleTuningCycle       - re-tune, re-tag or re-enable one existing rule
 *   threatHuntHour        - one analyst hour of retrospective hunting
 *   assessmentFixedFee    - fixed fee for producing the assessment itself
 */

import { VERDICT } from './coverage.js'

export const RATE_KEYS = [
  'detectionRulePerRule',
  'logSourceOnboarding',
  'ruleTuningCycle',
  'threatHuntHour',
  'assessmentFixedFee',
]

/**
 * Tactics ranked by how close they sit to actual damage. Drives remediation
 * priority so the report leads with the work that matters, not with whatever
 * the PDF happened to mention first.
 */
const TACTIC_WEIGHT = {
  impact: 100,
  'credential-access': 90,
  'privilege-escalation': 80,
  persistence: 70,
  'lateral-movement': 65,
  'initial-access': 60,
  exfiltration: 55,
  'command-and-control': 50,
  'defense-evasion': 45,
  execution: 40,
  collection: 35,
  discovery: 25,
  reconnaissance: 5,
  'resource-development': 5,
}

/** Techniques in these tactics justify retrospective hunting, not just a new rule. */
const HUNT_WORTHY = new Set(['impact', 'credential-access', 'persistence', 'exfiltration'])

/** Hunt hours booked per hunt-worthy gap. Deliberately conservative. */
const HUNT_HOURS_PER_GAP = 2

export function priorityOf(technique) {
  if (!technique?.tactics?.length) return 30
  return Math.max(...technique.tactics.map((t) => TACTIC_WEIGHT[t] ?? 30))
}

/**
 * Which log source would a new rule for this technique need?
 * Preference order: reuse the source of a rule that already covers a related
 * technique, otherwise fall back to a per-tactic default. Keeps the estimate
 * grounded in the customer's actual stack rather than inventing sources.
 */
function inferLogSource(techniqueId, technique, rules) {
  const related = rules.find((r) =>
    r.attack.some((tag) => tag === techniqueId || tag.startsWith(`${techniqueId}.`) || techniqueId.startsWith(`${tag}.`)),
  )
  if (related) return related.log_source

  const byTactic = {
    'initial-access': 'm365-defender',
    execution: 'sysmon',
    persistence: 'windows-security',
    'privilege-escalation': 'windows-security',
    'defense-evasion': 'edr',
    'credential-access': 'edr',
    discovery: 'edr',
    'lateral-movement': 'windows-security',
    collection: 'm365-exchange',
    'command-and-control': 'proxy',
    exfiltration: 'proxy',
    impact: 'edr',
  }
  for (const tactic of technique?.tactics ?? []) {
    if (byTactic[tactic]) return byTactic[tactic]
  }
  return 'edr'
}

/**
 * Build the work list from coverage results.
 *
 * Log-source onboarding is deduplicated: ten gaps that all need DNS logs are
 * one onboarding charge, not ten. Getting this wrong would inflate the quote
 * severalfold, so it is the single most important detail in this file.
 *
 * @param {Array} results             from scoreCoverage
 * @param {Array} rules               rule catalogue
 * @param {string[]} collectedLogSources
 * @param {Map<string, object>} techniqueIndex
 */
export function buildWorkItems(results, rules, collectedLogSources, techniqueIndex) {
  const collected = new Set(collectedLogSources)
  const items = []
  const sourcesNeeded = new Map() // logSource -> technique ids driving it
  let huntHours = 0

  for (const r of results) {
    const technique = techniqueIndex?.get(r.techniqueId)
    const name = technique?.name ?? r.techniqueId
    const priority = priorityOf(technique)

    if (r.verdict === VERDICT.COVERED || r.verdict === VERDICT.OUT_OF_SCOPE) continue

    if (r.verdict === VERDICT.GAP) {
      const source = inferLogSource(r.techniqueId, technique, rules)
      items.push({
        kind: 'new-rule',
        rateKey: 'detectionRulePerRule',
        quantity: 1,
        techniqueId: r.techniqueId,
        techniqueName: name,
        priority,
        summary: `Author a detection rule for ${r.techniqueId} ${name}`,
        detail: `No rule in the catalogue is tagged ${r.techniqueId}. Requires ${source} telemetry.`,
      })
      if (!collected.has(source)) {
        if (!sourcesNeeded.has(source)) sourcesNeeded.set(source, [])
        sourcesNeeded.get(source).push(r.techniqueId)
      }
      if (technique?.tactics?.some((t) => HUNT_WORTHY.has(t))) {
        huntHours += HUNT_HOURS_PER_GAP
      }
      continue
    }

    // PARTIAL — the fix depends on what is actually blocking the rule.
    if (r.blockers.includes('rule-disabled') || r.blockers.includes('rule-in-tuning')) {
      items.push({
        kind: 'rule-tuning',
        rateKey: 'ruleTuningCycle',
        quantity: r.matchedRuleIds.length || 1,
        techniqueId: r.techniqueId,
        techniqueName: name,
        priority,
        summary: `Bring ${r.matchedRuleIds.join(', ') || 'existing rule'} into production for ${r.techniqueId}`,
        detail: r.reasons.join('; '),
      })
    } else if (r.blockers.includes('tag-not-specific')) {
      items.push({
        kind: 'rule-tuning',
        rateKey: 'ruleTuningCycle',
        quantity: 1,
        techniqueId: r.techniqueId,
        techniqueName: name,
        priority: priority - 10, // cheaper and less urgent than a true gap
        summary: `Extend or re-tag coverage to address ${r.techniqueId} specifically`,
        detail: r.reasons.join('; '),
      })
    }

    if (r.blockers.includes('log-source-missing')) {
      for (const ruleId of r.matchedRuleIds) {
        const rule = rules.find((x) => x.id === ruleId)
        if (rule && !collected.has(rule.log_source)) {
          if (!sourcesNeeded.has(rule.log_source)) sourcesNeeded.set(rule.log_source, [])
          sourcesNeeded.get(rule.log_source).push(r.techniqueId)
        }
      }
    }
  }

  // One charge per distinct missing log source.
  for (const [source, techniqueIds] of sourcesNeeded) {
    items.push({
      kind: 'log-source',
      rateKey: 'logSourceOnboarding',
      quantity: 1,
      techniqueId: null,
      techniqueName: null,
      priority: 85,
      summary: `Onboard log source "${source}"`,
      detail: `Required by ${techniqueIds.length} technique(s): ${techniqueIds.join(', ')}`,
    })
  }

  if (huntHours > 0) {
    items.push({
      kind: 'threat-hunt',
      rateKey: 'threatHuntHour',
      quantity: huntHours,
      techniqueId: null,
      techniqueName: null,
      priority: 75,
      summary: `Retrospective threat hunt (${huntHours} hours)`,
      detail: `${HUNT_HOURS_PER_GAP} hours booked per high-impact gap, covering techniques that may already have been exercised undetected.`,
    })
  }

  items.push({
    kind: 'assessment',
    rateKey: 'assessmentFixedFee',
    quantity: 1,
    techniqueId: null,
    techniqueName: null,
    priority: 0,
    summary: 'Coverage assessment and reporting',
    detail: 'Fixed fee for the analysis, documentation and handover of this assessment.',
  })

  return items.sort((a, b) => b.priority - a.priority)
}

/**
 * Apply the customer rate card to the work list.
 *
 * @param {Array} items  from buildWorkItems
 * @param {Record<string, number>} rates
 * @param {string} [currency]
 */
export function priceWorkItems(items, rates, currency = 'ILS') {
  const missingRates = new Set()

  const priced = items.map((item) => {
    const unitRate = rates[item.rateKey]
    if (typeof unitRate !== 'number' || Number.isNaN(unitRate)) {
      missingRates.add(item.rateKey)
      return { ...item, unitRate: null, lineTotal: null }
    }
    return {
      ...item,
      unitRate,
      lineTotal: Math.round(unitRate * item.quantity * 100) / 100,
    }
  })

  const total = priced.reduce((sum, i) => sum + (i.lineTotal ?? 0), 0)

  const byKind = {}
  for (const i of priced) {
    byKind[i.kind] ??= { quantity: 0, total: 0 }
    byKind[i.kind].quantity += i.quantity
    byKind[i.kind].total += i.lineTotal ?? 0
  }

  return {
    currency,
    items: priced,
    byKind,
    total: Math.round(total * 100) / 100,
    missingRates: [...missingRates],
    complete: missingRates.size === 0,
  }
}
