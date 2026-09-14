/**
 * Tests for the orchestration itself: the branch that decides whether a human
 * has to look, and the resume path that prices what the analyst approved.
 *
 * The resume graph runs for real here — with adjudication and narration off it
 * needs no API key, so the whole confirm-then-price flow is exercised end to
 * end without a model or a database.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { routeAfterDetection, runConfirmedEstimation } from '../src/graph/estimationGraph.js'
import { applyAnalystDecision } from '../src/agents/taskDetectionAgent.js'
import { VERDICT } from '../src/lib/coverage.js'

// ---- the branch decision -------------------------------------------------

test('a confident run goes straight to pricing', () => {
  const state = {
    techniques: [{ id: 'T1486', needsConfirmation: false }],
    options: {},
  }
  assert.equal(routeAfterDetection(state), 'priceRemediation')
})

test('a low-confidence inference stops the run for an analyst', () => {
  const state = {
    techniques: [
      { id: 'T1486', needsConfirmation: false },
      { id: 'T1003', needsConfirmation: true },
    ],
    options: {},
  }
  assert.equal(routeAfterDetection(state), 'awaitConfirmation')
})

test('autoConfirm overrides the gate, for scripted and degraded-mode runs', () => {
  const state = {
    techniques: [{ id: 'T1003', needsConfirmation: true }],
    options: { autoConfirm: true },
  }
  assert.equal(routeAfterDetection(state), 'priceRemediation')
})

test('an empty technique list is not treated as needing confirmation', () => {
  assert.equal(routeAfterDetection({ techniques: [], options: {} }), 'priceRemediation')
})

// ---- the resume path -----------------------------------------------------

const TECHNIQUES = new Map([
  [
    'T1486',
    { id: 'T1486', name: 'Data Encrypted for Impact', tactics: ['impact'], description: 'encrypts files' },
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

const RULES = [
  {
    id: 'CR-001',
    name: 'Ransomware file encryption',
    description: 'mass file rename and write',
    attack: ['T1486'],
    log_source: 'edr',
    severity: 'critical',
    status: 'production',
  },
]

const PROFILE = {
  customerName: 'Northwind',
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

/** What awaitConfirmation would have stored: one certain hit, one pending. */
const STORED = {
  document: { title: 'Test advisory', filename: 'test.pdf', pages: 4 },
  techniques: [
    { id: 'T1486', name: 'Data Encrypted for Impact', source: 'stated', confidence: 1, needsConfirmation: false },
    { id: 'T1003', name: 'OS Credential Dumping', source: 'inferred', confidence: 0.45, needsConfirmation: true },
  ],
}

const resume = (confirmedIds) =>
  runConfirmedEstimation({
    document: STORED.document,
    techniques: applyAnalystDecision(STORED.techniques, confirmedIds),
    detectionStats: { stated: 1, inferred: 1 },
    profile: PROFILE,
    catalog: { techniqueIndex: TECHNIQUES, rules: RULES },
    options: { adjudicate: false, narrate: false },
  })

test('resuming with a technique confirmed prices it as a gap', async () => {
  const { status, report } = await resume(['T1003'])

  assert.equal(status, 'complete')
  assert.deepEqual(
    report.findings.map((f) => f.techniqueId),
    ['T1486', 'T1003'],
  )
  assert.equal(report.findings[0].verdict, VERDICT.COVERED)
  assert.equal(report.findings[1].verdict, VERDICT.GAP)
  assert.ok(report.quote.items.some((i) => i.techniqueId === 'T1003'))
})

test('resuming with it rejected drops it from the coverage figure and the bill', async () => {
  const confirmed = await resume(['T1003'])
  const rejected = await resume([])

  assert.deepEqual(
    rejected.report.findings.map((f) => f.techniqueId),
    ['T1486'],
  )
  assert.equal(rejected.report.coverage.percent, 100)
  assert.ok(!rejected.report.quote.items.some((i) => i.techniqueId === 'T1003'))
  assert.ok(
    rejected.report.quote.total < confirmed.report.quote.total,
    'rejecting an inference must not cost the customer more',
  )
})

test('the resumed report carries the document and stats from the first run', async () => {
  const { report } = await resume(['T1003'])

  assert.equal(report.document.title, 'Test advisory')
  assert.equal(report.generatedFor, 'Northwind')
  assert.deepEqual(report.detectionStats, { stated: 1, inferred: 1 })
  // Nothing is left pending once the analyst has ruled.
  assert.deepEqual(report.needsConfirmation, [])
})

test('a confirmed technique is marked as vouched for in the stored report', async () => {
  const { report } = await resume(['T1003'])
  const t1003 = report.techniques.find((t) => t.id === 'T1003')

  assert.equal(t1003.confirmedByAnalyst, true)
  assert.equal(t1003.needsConfirmation, false)
})
