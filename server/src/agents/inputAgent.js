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
  /**
   * What the user was doing. Questions are answered from the profile in the
   * prompt instead of being turned away — the assistant is shown the rate card
   * and the collected log sources, so refusing to read them back is just rude.
   */
  intent: z.enum(['update', 'question', 'unclear']),
  reply: z.string().min(1).max(600),
})

const SYSTEM = `You are the pricing assistant for a SOC detection-coverage tool.
You do two things: apply changes the user asks for, and answer questions about
the profile you are shown.

Rate keys you may set:
  detectionRulePerRule - price to author one new detection rule
  logSourceOnboarding  - price to onboard one new log source
  ruleTuningCycle      - price for one tuning cycle on an existing rule
  threatHuntHour       - price per analyst hour of threat hunting
  assessmentFixedFee   - fixed fee for the assessment itself

Set intent to exactly one of:

  "update"   - the user asked to change a rate or a log source.
               Only set a rate the user actually mentioned; never guess a number.
               "raise/increase everything by N%" means multiplyAll = 1 + N/100.
               A log source they say they do or do not collect goes in
               addLogSources or removeLogSources.
               reply confirms what you changed, in the user's own terms.

  "question" - the user asked about the current profile ("do we collect DNS
               logs?", "what am I charging per rule?", "what is still unset?").
               Leave every patch field empty and ANSWER IT from the profile
               above, quoting the actual values. Never answer from memory or
               invent a value that is not in the profile.
               For a log source, say plainly whether it is collected, and if it
               is NOT, end your reply by asking whether to add it — so the user
               can simply answer "yes" on the next turn.

  "unclear"  - neither of the above. Leave the patch empty and ask what they want.

If RECENT CONVERSATION is present, resolve short replies against it: "yes",
"do it", "that one" refer to whatever you last offered. If the reference is
still ambiguous, use "unclear" and ask which one you mean.

reply is at most two short sentences. Never say you made no changes when the
user asked a question — answer the question instead. Only offer a follow-up you
could actually carry out.`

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
 * Interpret a chat message: either a change to the rate card, or a question
 * about it. The agent is shown the whole profile, so turning a question away
 * would be refusing to read back something it is already holding.
 *
 * @param {object} input
 * @param {string} input.message
 * @param {object} input.profile             current profile
 * @param {Array}  input.logSources          catalogue log sources, for id matching
 * @param {Array}  [input.history]           recent turns, oldest first, so that
 *        "yes, add them" resolves against whatever was just offered
 * @param {Function} [input.call]            model call seam, for tests
 * @returns {Promise<{patch: object, profile: object, reply: string, understood: boolean, intent: string}>}
 */
export async function runInputAgent({
  message,
  profile,
  logSources,
  history = [],
  call = structuredCall,
}) {
  if (!message?.trim()) {
    return {
      patch: null,
      profile,
      reply: 'Tell me a price to set, or ask me what is currently configured.',
      understood: false,
      intent: 'unclear',
    }
  }

  const named = new Map(logSources.map((s) => [s.id, s.name]))
  // Names as well as ids, so "do we collect DNS logs?" can be answered without
  // the model having to guess which id the user meant.
  const describe = (ids) =>
    ids.length === 0 ? 'none' : ids.map((id) => `${id} (${named.get(id) ?? 'unknown'})`).join(', ')

  const { data } = await call({
    system: SYSTEM,
    user: [
      'CURRENT PROFILE',
      `  customer: ${profile.customerName ?? 'unnamed'}`,
      `  currency: ${profile.currency ?? 'ILS'}`,
      `  rates: ${JSON.stringify(profile.rates ?? {})}`,
      `  rates not yet set: ${missingRateKeys(profile.rates).join(', ') || 'none'}`,
      `  collected log sources: ${describe(profile.collectedLogSources ?? [])}`,
      '',
      `ALL VALID LOG SOURCE IDS: ${logSources.map((s) => `${s.id} (${s.name})`).join(', ')}`,
      '',
      ...(history.length > 0
        ? ['RECENT CONVERSATION', ...history.map((h) => `  ${h.role}: ${h.text}`), '']
        : []),
      `User message: ${message}`,
    ].join('\n'),
    schema: RatePatchSchema,
    shapeHint:
      '{"intent":"update"|"question"|"unclear","set":{rateKey:number},' +
      '"multiplyAll":number|null,"addLogSources":string[],"removeLogSources":string[],' +
      '"reply":string}',
  })

  // Only an update touches the profile; a question or a shrug is reply-only.
  if (data.intent !== 'update') {
    return { patch: null, profile, reply: data.reply, understood: false, intent: data.intent }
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
    intent: 'update',
  }
}
