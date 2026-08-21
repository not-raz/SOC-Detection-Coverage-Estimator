/**
 * Agent 4 of 5 — Pricing Agent.
 *
 * Spec role: "Applies user pricing to detected tasks".
 *
 * Structure matters here. Coverage and money are computed by pure functions in
 * lib/coverage.js and lib/pricing.js so every figure is reproducible and can be
 * traced to a rule id. The model is used for exactly one thing: a second
 * opinion on techniques the deterministic pass called a total gap, because a
 * rule can genuinely detect a technique nobody bothered to tag it with.
 *
 * That adjudication can only ever *reduce* the bill — it downgrades gaps to
 * partial. It can never invent work, which keeps the estimate conservative in
 * the customer's favour.
 */
import { z } from 'zod'
import { structuredCall } from '../llm/model.js'
import { VERDICT, scoreCoverage } from '../lib/coverage.js'
import { buildWorkItems, priceWorkItems, priorityOf } from '../lib/pricing.js'

/** How many gaps to send for adjudication. Bounds latency and token spend. */
const MAX_ADJUDICATED = 12
/** Candidate rules offered per gap. */
const CANDIDATES_PER_GAP = 3
/** Only a confident "yes" downgrades a gap. */
const ADJUDICATION_THRESHOLD = 0.7

const AdjudicationSchema = z.object({
  verdicts: z
    .array(
      z.object({
        techniqueId: z.string(),
        ruleId: z.string().nullable(),
        covers: z.boolean(),
        confidence: z.number().min(0).max(1),
        rationale: z.string().min(1).max(300),
      }),
    )
    .max(MAX_ADJUDICATED),
})

const SYSTEM = `You are a senior detection engineer reviewing coverage decisions.

For each technique you are given up to three existing detection rules that were
NOT tagged with it. Decide whether any of them would, in practice, fire on that
technique's behaviour.

Be strict. Say covers=true only when the rule's described logic would actually
alert on that behaviour, not merely because the words are related. A rule that
detects shadow copy deletion does not cover credential dumping.
If none of the candidates apply, return covers=false with ruleId=null.`

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'was', 'via',
  'into', 'out', 'not', 'its', 'their', 'they', 'used', 'use', 'uses', 'using',
  'may', 'can', 'one', 'more', 'than', 'has', 'have', 'been', 'when', 'which',
  'account', 'accounts', 'system', 'systems', 'adversary', 'adversaries', 'detects',
  'alerts', 'rule', 'log', 'logs', 'source',
])

function tokenise(text) {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 2 && !STOPWORDS.has(t)),
  )
}

/** Cheap lexical overlap, only used to pick which rules are worth asking about. */
function candidatesFor(technique, rules) {
  const needle = tokenise(`${technique?.name ?? ''} ${technique?.description ?? ''}`)
  if (needle.size === 0) return []
  return rules
    .map((rule) => {
      const hay = tokenise(`${rule.name} ${rule.description}`)
      let shared = 0
      for (const t of needle) if (hay.has(t)) shared++
      return { rule, score: shared / Math.sqrt(hay.size || 1) }
    })
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, CANDIDATES_PER_GAP)
    .map((c) => c.rule)
}

/**
 * @param {object} input
 * @param {Array}  input.techniques       from the Task Detection Agent
 * @param {Array}  input.rules
 * @param {object} input.profile          { rates, collectedLogSources, currency }
 * @param {Map}    input.techniqueIndex
 * @param {boolean} [input.adjudicate]    set false for a pure deterministic run
 */
export async function runPricingAgent({
  techniques,
  rules,
  profile,
  techniqueIndex,
  adjudicate = true,
}) {
  const collected = profile.collectedLogSources ?? []
  const ids = techniques.map((t) => t.id)

  const scored = scoreCoverage(ids, rules, collected, techniqueIndex)
  const adjudications = []

  if (adjudicate) {
    const gaps = scored.results
      .filter((r) => r.verdict === VERDICT.GAP)
      .map((r) => ({ result: r, technique: techniqueIndex.get(r.techniqueId) }))
      .sort((a, b) => priorityOf(b.technique) - priorityOf(a.technique))
      .slice(0, MAX_ADJUDICATED)
      .map((g) => ({ ...g, candidates: candidatesFor(g.technique, rules) }))
      .filter((g) => g.candidates.length > 0)

    if (gaps.length > 0) {
      const payload = gaps
        .map(
          (g) =>
            `TECHNIQUE ${g.result.techniqueId} — ${g.technique?.name ?? 'unknown'}: ${g.technique?.description ?? ''}\n` +
            g.candidates
              .map((r) => `  CANDIDATE ${r.id} — ${r.name}: ${r.description}`)
              .join('\n'),
        )
        .join('\n\n')

      try {
        const { data } = await structuredCall({
          system: SYSTEM,
          user: payload,
          schema: AdjudicationSchema,
          shapeHint:
            '{"verdicts":[{"techniqueId":string,"ruleId":string|null,"covers":boolean,"confidence":0.0-1.0,"rationale":string}]}',
        })

        const ruleIds = new Set(rules.map((r) => r.id))
        const collectedSet = new Set(collected)

        for (const v of data.verdicts) {
          if (!v.covers || v.confidence < ADJUDICATION_THRESHOLD) continue
          if (!v.ruleId || !ruleIds.has(v.ruleId)) continue

          const target = scored.results.find(
            (r) => r.techniqueId === v.techniqueId && r.verdict === VERDICT.GAP,
          )
          if (!target) continue

          const rule = rules.find((r) => r.id === v.ruleId)
          // An untagged rule that is itself disabled or unfed is no help.
          if (rule.status !== 'production' || !collectedSet.has(rule.log_source)) continue

          target.verdict = VERDICT.PARTIAL
          target.relatedRuleIds = [...new Set([...target.relatedRuleIds, v.ruleId])]
          target.blockers = ['tag-not-specific']
          target.reasons = [
            `${v.ruleId} is not tagged ${v.techniqueId} but reviewer judged it would fire: ${v.rationale}`,
          ]
          adjudications.push({ ...v, applied: true })
        }
        for (const v of data.verdicts) {
          if (!adjudications.some((a) => a.techniqueId === v.techniqueId)) {
            adjudications.push({ ...v, applied: false })
          }
        }
      } catch (err) {
        // Adjudication is an enhancement. If it fails the deterministic result
        // stands, which is conservative (more gaps, higher quote) but correct.
        adjudications.push({ error: err.message, applied: false })
      }
    }
  }

  // Recount after adjudication so the headline figure reflects the downgrades.
  const counts = {
    covered: scored.results.filter((r) => r.verdict === VERDICT.COVERED).length,
    partial: scored.results.filter((r) => r.verdict === VERDICT.PARTIAL).length,
    gap: scored.results.filter((r) => r.verdict === VERDICT.GAP).length,
    outOfScope: scored.results.filter((r) => r.verdict === VERDICT.OUT_OF_SCOPE).length,
  }
  const scorable = counts.covered + counts.partial + counts.gap
  const coveragePercent =
    scorable === 0
      ? 0
      : Math.round(((counts.covered + counts.partial * 0.5) / scorable) * 1000) / 10

  const workItems = buildWorkItems(scored.results, rules, collected, techniqueIndex)
  const quote = priceWorkItems(workItems, profile.rates ?? {}, profile.currency ?? 'ILS')

  return {
    coverage: {
      total: scored.total,
      scorable,
      counts,
      coveragePercent,
      results: scored.results,
    },
    quote,
    adjudications,
  }
}
