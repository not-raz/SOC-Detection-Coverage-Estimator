/**
 * Agent 5 of 5 — Estimation Agent.
 *
 * Spec role: "Calculates final cost and generates report".
 *
 * The arithmetic is already done and is not re-derived here — that would risk a
 * model rewriting a total. This agent assembles the final report object and
 * writes the human-facing narrative: what the coverage number means, which gap
 * to fix first, and why. The numbers it quotes are handed to it as facts.
 */
import { z } from 'zod'
import { structuredCall } from '../llm/model.js'
import { VERDICT } from '../lib/coverage.js'

const NarrativeSchema = z.object({
  executiveSummary: z.string().min(1).max(1400),
  riskNarrative: z.string().min(1).max(1600),
  topRecommendations: z
    .array(
      z.object({
        title: z.string().min(1).max(160),
        why: z.string().min(1).max(500),
        techniqueIds: z.array(z.string()).max(8).default([]),
      }),
    )
    .min(1)
    .max(5),
  assumptions: z.array(z.string().max(240)).max(6).default([]),
})

const SYSTEM = `You write the executive section of a SOC detection coverage assessment
for the customer who commissioned it.

Hard rules:
- Use only the figures given to you. Never state a number that is not in the input.
- Name specific technique ids and rule ids when you refer to them.
- Lead with what an attacker could do today that nobody would see.
- No filler, no vendor language, no "in today's threat landscape".
- riskNarrative should connect the gaps into the adversary's likely path through
  this environment, in plain language a non-technical stakeholder can follow.
- Prioritise by damage proximity: encryption, backup destruction and credential
  theft outrank discovery and collection.`

/**
 * @param {object} input
 * @param {object} input.document      from the PDF Analysis Agent
 * @param {object} input.coverage      from the Pricing Agent
 * @param {object} input.quote         from the Pricing Agent
 * @param {Array}  input.techniques    from the Task Detection Agent
 * @param {object} input.profile
 * @param {Array}  input.rules
 * @param {boolean} [input.narrate]    false to skip the LLM and return facts only
 */
export async function runEstimationAgent({
  document,
  coverage,
  quote,
  techniques,
  profile,
  rules,
  narrate = true,
}) {
  const byVerdict = (v) => coverage.results.filter((r) => r.verdict === v)

  const ruleName = (id) => rules.find((r) => r.id === id)?.name ?? id

  const gapLines = byVerdict(VERDICT.GAP).map(
    (r) => `${r.techniqueId} (no rule)`,
  )
  const partialLines = byVerdict(VERDICT.PARTIAL).map(
    (r) =>
      `${r.techniqueId} [${r.blockers.join(',')}] ${r.matchedRuleIds
        .map((id) => `${id} "${ruleName(id)}"`)
        .join(', ')}`,
  )
  const outOfScope = byVerdict(VERDICT.OUT_OF_SCOPE).map((r) => r.techniqueId)

  const facts = {
    report: {
      title: document.title,
      threatActor: document.threatActor,
      publisher: document.publisher,
      publishedDate: document.publishedDate,
    },
    customer: profile.customerName,
    coveragePercent: coverage.coveragePercent,
    counts: coverage.counts,
    scorableTechniques: coverage.scorable,
    totalCost: quote.total,
    currency: quote.currency,
    costByKind: quote.byKind,
    topWorkItems: quote.items.slice(0, 8).map((i) => ({
      summary: i.summary,
      cost: i.lineTotal,
      priority: i.priority,
    })),
    gaps: gapLines,
    partial: partialLines,
    outOfScopeTechniques: outOfScope,
    lowConfidenceTechniques: techniques
      .filter((t) => t.needsConfirmation)
      .map((t) => `${t.id} (confidence ${t.confidence})`),
  }

  let narrative = null
  if (narrate) {
    const { data } = await structuredCall({
      system: SYSTEM,
      user: `Write the executive section from these facts:\n\n${JSON.stringify(facts, null, 2)}`,
      schema: NarrativeSchema,
      shapeHint:
        '{"executiveSummary":string,"riskNarrative":string,' +
        '"topRecommendations":[{"title":string,"why":string,"techniqueIds":string[]}],' +
        '"assumptions":string[]}',
    })
    narrative = data
  }

  return {
    generatedFor: profile.customerName,
    document,
    coverage: {
      percent: coverage.coveragePercent,
      counts: coverage.counts,
      scorable: coverage.scorable,
      totalTechniques: coverage.total,
    },
    quote,
    narrative,
    techniques,
    findings: coverage.results,
    /** Surfaced so the UI can prompt an analyst before the quote is sent out. */
    needsConfirmation: techniques.filter((t) => t.needsConfirmation),
  }
}
