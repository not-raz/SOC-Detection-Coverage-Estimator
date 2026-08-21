/**
 * Agent 1 of 5 — Input Agent.
 *
 * Spec role: "Handles user input and pricing setup".
 * Here: validate and normalise the customer profile (rate card, collected log
 * sources, currency), and translate free-text pricing instructions from the
 * chatbot into a concrete patch on that rate card.
 *
 * The natural-language path is what the course asked for in the chatbot
 * exercise: extract the values from the user's own words, apply defaults when
 * they leave something out, and refuse when the request has no usable content.
 */
import { z } from 'zod'
import { structuredCall } from '../llm/model.js'
import { RATE_KEYS } from '../lib/pricing.js'

export const ProfileSchema = z.object({
  customerName: z.string().min(1).max(120),
  currency: z.enum(['ILS', 'USD', 'EUR']).default('ILS'),
  collectedLogSources: z.array(z.string().min(1)).default([]),
  rates: z
    .object({
      detectionRulePerRule: z.number().nonnegative(),
      logSourceOnboarding: z.number().nonnegative(),
      ruleTuningCycle: z.number().nonnegative(),
      threatHuntHour: z.number().nonnegative(),
      assessmentFixedFee: z.number().nonnegative(),
    })
    .partial(),
})

const RatePatchSchema = z.object({
  /**
   * Absolute values keyed by rate name. Spelled out with optional fields rather
   * than z.record(z.enum(...)): in zod v4 an enum-keyed record is exhaustive,
   * so it rejects a patch that sets only the one rate the user mentioned.
   */
  set: z
    .object({
      detectionRulePerRule: z.number().nonnegative().optional(),
      logSourceOnboarding: z.number().nonnegative().optional(),
      ruleTuningCycle: z.number().nonnegative().optional(),
      threatHuntHour: z.number().nonnegative().optional(),
      assessmentFixedFee: z.number().nonnegative().optional(),
    })
    .default({}),
  /** Multiplier applied to every existing rate, e.g. 1.15 for "raise everything 15%". */
  multiplyAll: z.number().positive().max(10).nullable().default(null),
  /** Log sources the user says they do or do not collect. */
  addLogSources: z.array(z.string()).default([]),
  removeLogSources: z.array(z.string()).default([]),
  /** Null when the message contained no pricing instruction at all. */
  reply: z.string().min(1).max(600),
  understood: z.boolean(),
})

const SYSTEM = `You configure a SOC pricing profile from what the user types.

Rate keys you may set:
  detectionRulePerRule - price to author one new detection rule
  logSourceOnboarding  - price to onboard one new log source
  ruleTuningCycle      - price for one tuning cycle on an existing rule
  threatHuntHour       - price per analyst hour of threat hunting
  assessmentFixedFee   - fixed fee for the assessment itself

Rules:
- Only set a rate the user actually mentioned. Never guess a number.
- "raise/increase everything by N%" means multiplyAll = 1 + N/100.
- If the user names a log source they collect or do not collect, put its id in
  addLogSources or removeLogSources.
- If the message contains no pricing or log source instruction, set
  understood=false, leave the patch fields empty, and use reply to ask for what
  is missing.
- reply is one or two short sentences confirming what you changed, in the
  user's own terms.`

/** Normalise and validate a full profile coming from the UI wizard. */
export function normaliseProfile(raw, knownLogSources) {
  const parsed = ProfileSchema.parse(raw)
  const known = new Set(knownLogSources)
  const unknown = parsed.collectedLogSources.filter((s) => !known.has(s))
  if (unknown.length > 0) {
    throw new Error(`unknown log source(s): ${unknown.join(', ')}`)
  }
  return parsed
}

/** Which rate keys are still unset — drives the wizard's progress indicator. */
export function missingRateKeys(rates = {}) {
  return RATE_KEYS.filter((k) => typeof rates[k] !== 'number')
}

/**
 * Interpret a chat message as a change to the rate card.
 *
 * @param {object} input
 * @param {string} input.message
 * @param {object} input.profile             current profile
 * @param {Array}  input.logSources          catalogue log sources, for id matching
 * @returns {Promise<{patch: object, profile: object, reply: string, understood: boolean}>}
 */
export async function runInputAgent({ message, profile, logSources }) {
  if (!message?.trim()) {
    return {
      patch: null,
      profile,
      reply: 'Tell me a price to set, for example "a new rule costs 1200".',
      understood: false,
    }
  }

  const sourceList = logSources.map((s) => `${s.id} (${s.name})`).join(', ')

  const { data } = await structuredCall({
    system: SYSTEM,
    user: [
      `Current rates: ${JSON.stringify(profile.rates ?? {})}`,
      `Currently collected log sources: ${(profile.collectedLogSources ?? []).join(', ') || 'none'}`,
      `Valid log source ids: ${sourceList}`,
      '',
      `User message: ${message}`,
    ].join('\n'),
    schema: RatePatchSchema,
    shapeHint:
      '{"set":{rateKey:number},"multiplyAll":number|null,"addLogSources":string[],' +
      '"removeLogSources":string[],"reply":string,"understood":boolean}',
  })

  if (!data.understood) {
    return { patch: null, profile, reply: data.reply, understood: false }
  }

  // Apply the patch in code so the model can never write a value we did not vet.
  const rates = { ...(profile.rates ?? {}) }
  for (const [key, value] of Object.entries(data.set)) {
    if (RATE_KEYS.includes(key)) rates[key] = value
  }
  if (data.multiplyAll) {
    for (const key of RATE_KEYS) {
      if (typeof rates[key] === 'number') {
        rates[key] = Math.round(rates[key] * data.multiplyAll * 100) / 100
      }
    }
  }

  const known = new Set(logSources.map((s) => s.id))
  const collected = new Set(profile.collectedLogSources ?? [])
  for (const s of data.addLogSources) if (known.has(s)) collected.add(s)
  for (const s of data.removeLogSources) collected.delete(s)

  return {
    patch: data,
    profile: { ...profile, rates, collectedLogSources: [...collected] },
    reply: data.reply,
    understood: true,
  }
}
