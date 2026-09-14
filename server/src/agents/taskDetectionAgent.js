/**
 * Agent 3 of 5 — Task Detection Agent.
 *
 * Spec role: "Identifies construction tasks from extracted data".
 * Here: identify the ATT&CK techniques the report describes. This is the
 * equivalent of counting walls and pipe runs on a floor plan, and it is where
 * estimation accuracy is won or lost.
 *
 * Two paths, deliberately separated:
 *
 *   stated   - the advisory prints technique ids in its tables (11 in the Black
 *              Basta sample, 43 in Scattered Spider). A regex finds these
 *              exactly, so they carry confidence 1.0 and cost nothing.
 *   inferred - techniques described in prose but never given an id. Only the
 *              model can spot these, and it is constrained to choose from our
 *              bundled technique list so it cannot invent ids. Each comes with
 *              a confidence score and a supporting quote from the document.
 *
 * Low-confidence inferences are flagged for analyst confirmation rather than
 * silently priced, which is what keeps the quote defensible.
 */
import { z } from 'zod'
import { structuredCall } from '../llm/model.js'
import { config } from '../config.js'
import { clampForModel, extractStatedTechniqueIds } from '../lib/pdf.js'

/** Below this, an inferred technique needs a human to agree before it is billed. */
export const CONFIRMATION_THRESHOLD = config.confirmationThreshold

const InferredSchema = z.object({
  techniques: z
    .array(
      z.object({
        id: z.string().regex(/^T1\d{3}(\.\d{3})?$/),
        confidence: z.number().min(0).max(1),
        evidence: z.string().min(1).max(400),
      }),
    )
    .max(40),
})

const SYSTEM = `You are a detection engineer mapping threat reports to MITRE ATT&CK.
Rules you must follow:
- Only use technique ids from the CANDIDATE list you are given. Never invent an id.
- Only report a technique if the document actually describes that behaviour.
- Do not report techniques whose ids already appear in the ALREADY FOUND list.
- evidence must be a short quote or close paraphrase from the document.
- confidence: 0.9+ the document plainly describes it, 0.7 strongly implied,
  0.5 plausible, below 0.4 do not report it at all.
Precision matters far more than recall: a wrong technique puts a wrong line item
in a customer invoice.`

/**
 * Apply an analyst's ruling to techniques produced by an earlier run.
 *
 * Confirmed ids are kept and stamped so the report can show a human vouched
 * for them. Low-confidence ids the analyst did NOT confirm are dropped
 * entirely — pricing work nobody was willing to vouch for is precisely what
 * the confirmation gate exists to prevent. Techniques that never needed
 * confirmation (stated ids, confident inferences) pass through untouched.
 *
 * @param {Array} techniques        from the stored assessment
 * @param {string[]} confirmedIds   ids the analyst ticked
 * @returns {Array}
 */
export function applyAnalystDecision(techniques, confirmedIds) {
  const confirmed = new Set(confirmedIds)
  return techniques
    .filter((t) => !t.needsConfirmation || confirmed.has(t.id))
    .map((t) =>
      t.needsConfirmation ? { ...t, needsConfirmation: false, confirmedByAnalyst: true } : t,
    )
}

/**
 * @param {object} input
 * @param {string} input.text                  full report text
 * @param {Map<string, object>} input.techniqueIndex
 * @param {boolean} [input.inferEnabled]       set false to run stated-only (no LLM)
 * @param {Function} [input.call]               model call seam, for tests
 * @returns {Promise<{techniques: Array, stats: object}>}
 */
export async function runTaskDetectionAgent({
  text,
  techniqueIndex,
  inferEnabled = true,
  call = structuredCall,
}) {
  const statedIds = extractStatedTechniqueIds(text)

  const stated = statedIds.map((id) => ({
    id,
    name: techniqueIndex.get(id)?.name ?? 'unmapped technique',
    tactics: techniqueIndex.get(id)?.tactics ?? [],
    source: 'stated',
    confidence: 1,
    evidence: 'Technique id printed in the report.',
    known: techniqueIndex.has(id),
    needsConfirmation: false,
  }))

  let inferred = []
  let modelAttempts = 0

  if (inferEnabled) {
    // Give the model the whole catalogue as candidates. 115 short lines is
    // cheap and stops it hallucinating ids that do not exist.
    const candidates = [...techniqueIndex.values()]
      .map((t) => `${t.id} ${t.name} [${t.tactics.join('/')}]`)
      .join('\n')

    const { data, attempts } = await call({
      system: SYSTEM,
      user: [
        'CANDIDATE TECHNIQUES:',
        candidates,
        '',
        `ALREADY FOUND (do not repeat): ${statedIds.join(', ') || 'none'}`,
        '',
        'DOCUMENT:',
        clampForModel(text),
      ].join('\n'),
      schema: InferredSchema,
      shapeHint: '{"techniques":[{"id":"T1234.001","confidence":0.0-1.0,"evidence":string}]}',
    })
    modelAttempts = attempts

    const seen = new Set(statedIds)
    inferred = data.techniques
      // Enforce the constraints in code; prompts are guidance, not guarantees.
      .filter((t) => techniqueIndex.has(t.id) && !seen.has(t.id))
      .filter((t) => t.confidence >= 0.4)
      .map((t) => {
        seen.add(t.id)
        const meta = techniqueIndex.get(t.id)
        return {
          id: t.id,
          name: meta.name,
          tactics: meta.tactics,
          source: 'inferred',
          confidence: t.confidence,
          evidence: t.evidence,
          known: true,
          needsConfirmation: t.confidence < CONFIRMATION_THRESHOLD,
        }
      })
  }

  const techniques = [...stated, ...inferred]

  return {
    techniques,
    stats: {
      stated: stated.length,
      statedUnmapped: stated.filter((t) => !t.known).length,
      inferred: inferred.length,
      needsConfirmation: techniques.filter((t) => t.needsConfirmation).length,
      modelAttempts,
    },
  }
}
