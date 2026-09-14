/**
 * Tests for the agent layer — specifically the guarantees that are enforced in
 * code rather than in a prompt. A model is free to ignore an instruction, so
 * every claim the README makes about what the model "cannot" do has to hold
 * here, with a deliberately misbehaving model standing in for the real one.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { applyAnalystDecision, runTaskDetectionAgent } from '../src/agents/taskDetectionAgent.js'
import { runInputAgent } from '../src/agents/inputAgent.js'
import { runPricingAgent } from '../src/agents/pricingAgent.js'
import { VERDICT } from '../src/lib/coverage.js'

const TECHNIQUES = new Map([
  [
    'T1486',
    {
      id: 'T1486',
      name: 'Data Encrypted for Impact',
      tactics: ['impact'],
      description: 'encrypts files',
    },
  ],
  [
    'T1490',
    {
      id: 'T1490',
      name: 'Inhibit System Recovery',
      tactics: ['impact'],
      description: 'deletes shadow copies',
    },
  ],
  [
    'T1003',
    {
      id: 'T1003',
      name: 'OS Credential Dumping',
      tactics: ['credential-access'],
      description: 'dumps lsass credential memory',
    },
  ],
])

/** A model that returns exactly what the test tells it to. */
const fakeCall = (data) => async () => ({ data, attempts: 1 })

// ---- Task Detection Agent: the constraints are code, not prompt -----------

test('stated technique ids are found without calling the model at all', async () => {
  let called = false
  const { techniques, stats } = await runTaskDetectionAgent({
    text: 'The actor used T1486 and T1490.',
    techniqueIndex: TECHNIQUES,
    inferEnabled: false,
    call: async () => {
      called = true
      return { data: { techniques: [] }, attempts: 1 }
    },
  })

  assert.equal(called, false)
  assert.deepEqual(
    techniques.map((t) => t.id),
    ['T1486', 'T1490'],
  )
  assert.ok(techniques.every((t) => t.confidence === 1 && t.source === 'stated'))
  assert.equal(stats.inferred, 0)
})

test('an inferred id outside the candidate list is dropped, not billed', async () => {
  const { techniques } = await runTaskDetectionAgent({
    text: 'Prose with no ids.',
    techniqueIndex: TECHNIQUES,
    call: fakeCall({
      techniques: [
        { id: 'T9999', confidence: 0.95, evidence: 'invented' },
        { id: 'T1003', confidence: 0.95, evidence: 'dumped credentials' },
      ],
    }),
  })

  assert.deepEqual(
    techniques.map((t) => t.id),
    ['T1003'],
  )
})

test('an inferred id that duplicates a stated one is dropped', async () => {
  const { techniques } = await runTaskDetectionAgent({
    text: 'Report cites T1486.',
    techniqueIndex: TECHNIQUES,
    call: fakeCall({ techniques: [{ id: 'T1486', confidence: 0.9, evidence: 'again' }] }),
  })

  assert.deepEqual(
    techniques.map((t) => t.id),
    ['T1486'],
  )
  assert.equal(techniques[0].source, 'stated')
})

test('inferences below 0.4 confidence are discarded outright', async () => {
  const { techniques } = await runTaskDetectionAgent({
    text: 'Prose.',
    techniqueIndex: TECHNIQUES,
    call: fakeCall({ techniques: [{ id: 'T1003', confidence: 0.2, evidence: 'maybe' }] }),
  })

  assert.deepEqual(techniques, [])
})

test('inferences under the threshold are flagged for an analyst, not priced', async () => {
  const { techniques, stats } = await runTaskDetectionAgent({
    text: 'Prose.',
    techniqueIndex: TECHNIQUES,
    call: fakeCall({
      techniques: [
        { id: 'T1003', confidence: 0.5, evidence: 'hinted at' },
        { id: 'T1490', confidence: 0.95, evidence: 'plainly described' },
      ],
    }),
  })

  const byId = Object.fromEntries(techniques.map((t) => [t.id, t]))
  assert.equal(byId.T1003.needsConfirmation, true)
  assert.equal(byId.T1490.needsConfirmation, false)
  assert.equal(stats.needsConfirmation, 1)
})

// ---- the analyst's ruling ------------------------------------------------

test('confirming keeps a technique and records that a human vouched for it', () => {
  const out = applyAnalystDecision(
    [
      { id: 'T1003', needsConfirmation: true },
      { id: 'T1486', needsConfirmation: false },
    ],
    ['T1003'],
  )

  assert.deepEqual(
    out.map((t) => t.id),
    ['T1003', 'T1486'],
  )
  assert.equal(out[0].needsConfirmation, false)
  assert.equal(out[0].confirmedByAnalyst, true)
  // Untouched techniques are not stamped — only the ones actually ruled on.
  assert.equal(out[1].confirmedByAnalyst, undefined)
})

test('a technique the analyst did not confirm is dropped, never priced', () => {
  const out = applyAnalystDecision(
    [
      { id: 'T1003', needsConfirmation: true },
      { id: 'T1490', needsConfirmation: true },
      { id: 'T1486', needsConfirmation: false },
    ],
    ['T1490'],
  )

  assert.deepEqual(
    out.map((t) => t.id),
    ['T1490', 'T1486'],
  )
})

test('confirming nothing leaves only the techniques that never needed it', () => {
  const out = applyAnalystDecision(
    [
      { id: 'T1003', needsConfirmation: true },
      { id: 'T1486', needsConfirmation: false },
    ],
    [],
  )

  assert.deepEqual(
    out.map((t) => t.id),
    ['T1486'],
  )
})

// ---- Pricing Agent: adjudication may only ever reduce the bill ------------

const PRICING_RULES = [
  {
    id: 'CR-001',
    name: 'LSASS process access',
    description: 'suspicious handle opened to lsass credential memory',
    attack: ['T1490'],
    log_source: 'edr',
    severity: 'high',
    status: 'production',
  },
]

const PROFILE = {
  customerName: 'Test',
  currency: 'ILS',
  collectedLogSources: ['edr'],
  rates: {
    detectionRulePerRule: 1000,
    logSourceOnboarding: 3000,
    ruleTuningCycle: 800,
    threatHuntHour: 400,
    assessmentFixedFee: 2500,
  },
}

/** T1003 has no rule tagged for it, so the deterministic pass calls it a gap. */
const price = (opts) =>
  runPricingAgent({
    techniques: [{ id: 'T1003' }],
    rules: PRICING_RULES,
    profile: PROFILE,
    techniqueIndex: TECHNIQUES,
    ...opts,
  })

const covers = (confidence, ruleId = 'CR-001') =>
  fakeCall({
    verdicts: [
      { techniqueId: 'T1003', ruleId, covers: true, confidence, rationale: 'reviewer opinion' },
    ],
  })

test('a confident adjudication downgrades a gap to partial', async () => {
  const { coverage } = await price({ call: covers(0.9) })

  assert.equal(coverage.results[0].verdict, VERDICT.PARTIAL)
  assert.equal(coverage.counts.gap, 0)
})

test('an adjudication below the confidence bar leaves the gap standing', async () => {
  const { coverage } = await price({ call: covers(0.5) })

  assert.equal(coverage.results[0].verdict, VERDICT.GAP)
})

test('adjudication naming a rule that does not exist changes nothing', async () => {
  const { coverage } = await price({ call: covers(0.99, 'CR-999') })

  assert.equal(coverage.results[0].verdict, VERDICT.GAP)
})

test('adjudication can never raise a verdict to fully covered', async () => {
  const { coverage } = await price({ call: covers(1) })

  assert.notEqual(coverage.results[0].verdict, VERDICT.COVERED)
})

test('a failing adjudication call leaves the deterministic result intact', async () => {
  const { coverage, quote, adjudications } = await price({
    call: async () => {
      throw new Error('model unavailable')
    },
  })

  assert.equal(coverage.results[0].verdict, VERDICT.GAP)
  assert.ok(quote.total > 0)
  assert.equal(adjudications[0].applied, false)
  assert.match(adjudications[0].error, /model unavailable/)
})

test('adjudication downgrading a gap lowers the quote it would otherwise produce', async () => {
  const strict = await price({ adjudicate: false })
  const lenient = await price({ call: covers(0.9) })

  assert.ok(
    lenient.quote.total < strict.quote.total,
    `expected ${lenient.quote.total} to be less than ${strict.quote.total}`,
  )
})

// ---- Input Agent: answering is as much its job as updating -----------------

const LOG_SOURCES = [
  { id: 'dns', name: 'DNS query logs', category: 'network' },
  { id: 'edr', name: 'EDR telemetry', category: 'endpoint' },
]

const CHAT_PROFILE = {
  customerName: 'Northwind',
  currency: 'ILS',
  rates: { detectionRulePerRule: 1200 },
  collectedLogSources: ['edr'],
}

const chat = (data, message = 'anything') =>
  runInputAgent({
    message,
    profile: CHAT_PROFILE,
    logSources: LOG_SOURCES,
    call: fakeCall(data),
  })

const EMPTY_PATCH = { set: {}, multiplyAll: null, addLogSources: [], removeLogSources: [] }

test('a question is answered without changing the profile', async () => {
  const res = await chat(
    { ...EMPTY_PATCH, intent: 'question', reply: 'No — DNS query logs are not collected.' },
    'do we collect dns logs?',
  )

  assert.equal(res.intent, 'question')
  assert.equal(res.understood, false)
  assert.match(res.reply, /not collected/)
  assert.deepEqual(res.profile, CHAT_PROFILE)
})

test('a patch smuggled in alongside a question is ignored', async () => {
  // The intent decides whether anything is written, not the presence of a patch.
  const res = await chat({
    ...EMPTY_PATCH,
    intent: 'question',
    set: { detectionRulePerRule: 99999 },
    addLogSources: ['dns'],
    reply: 'You charge 1200 per rule.',
  })

  assert.deepEqual(res.profile.rates, { detectionRulePerRule: 1200 })
  assert.deepEqual(res.profile.collectedLogSources, ['edr'])
  assert.equal(res.patch, null)
})

test('an update still applies, and only what was asked for', async () => {
  const res = await chat({
    ...EMPTY_PATCH,
    intent: 'update',
    set: { threatHuntHour: 450 },
    reply: 'Hunting is now 450 an hour.',
  })

  assert.equal(res.understood, true)
  assert.equal(res.intent, 'update')
  assert.deepEqual(res.profile.rates, { detectionRulePerRule: 1200, threatHuntHour: 450 })
})

test('an unclear message changes nothing and asks', async () => {
  const res = await chat({ ...EMPTY_PATCH, intent: 'unclear', reply: 'What would you like to set?' })

  assert.equal(res.intent, 'unclear')
  assert.deepEqual(res.profile, CHAT_PROFILE)
})

test('an empty message is handled without calling the model', async () => {
  let called = false
  const res = await runInputAgent({
    message: '   ',
    profile: CHAT_PROFILE,
    logSources: LOG_SOURCES,
    call: async () => {
      called = true
      return { data: {}, attempts: 1 }
    },
  })

  assert.equal(called, false)
  assert.equal(res.intent, 'unclear')
})

test('the model is shown which log sources are collected, with their names', async () => {
  let prompt = ''
  await runInputAgent({
    message: 'do we collect dns logs?',
    profile: CHAT_PROFILE,
    logSources: LOG_SOURCES,
    call: async ({ user }) => {
      prompt = user
      return { data: { ...EMPTY_PATCH, intent: 'question', reply: 'no' }, attempts: 1 }
    },
  })

  assert.match(prompt, /collected log sources: edr \(EDR telemetry\)/)
  assert.match(prompt, /rates not yet set: .*threatHuntHour/)
  assert.match(prompt, /dns \(DNS query logs\)/)
})

test('recent conversation is passed through so a bare "yes" can resolve', async () => {
  let prompt = ''
  await runInputAgent({
    message: 'yes please',
    profile: CHAT_PROFILE,
    logSources: LOG_SOURCES,
    history: [
      { role: 'user', text: 'do we collect dns logs?' },
      { role: 'assistant', text: 'No. Would you like to add it?' },
    ],
    call: async ({ user }) => {
      prompt = user
      return {
        data: { ...EMPTY_PATCH, intent: 'update', addLogSources: ['dns'], reply: 'Added DNS.' },
        attempts: 1,
      }
    },
  })

  assert.match(prompt, /RECENT CONVERSATION/)
  assert.match(prompt, /assistant: No\. Would you like to add it\?/)
})

test('with no history the conversation block is left out entirely', async () => {
  let prompt = ''
  await runInputAgent({
    message: 'what do I charge?',
    profile: CHAT_PROFILE,
    logSources: LOG_SOURCES,
    call: async ({ user }) => {
      prompt = user
      return { data: { ...EMPTY_PATCH, intent: 'question', reply: '1200.' }, attempts: 1 }
    },
  })

  assert.ok(!prompt.includes('RECENT CONVERSATION'))
})
