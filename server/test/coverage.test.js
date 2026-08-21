/**
 * Tests for the deterministic core. These cover the decisions that change a
 * customer's invoice, so they are the ones worth pinning down.
 *
 *   npm test
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { VERDICT, classifyTechnique, isDetectable, parentOf, scoreCoverage } from '../src/lib/coverage.js'
import { buildWorkItems, priceWorkItems } from '../src/lib/pricing.js'

const RULES = [
  {
    id: 'R-LIVE',
    name: 'Password spraying',
    description: 'many accounts failing from one source',
    attack: ['T1110.003'],
    log_source: 'entra-signin',
    severity: 'high',
    status: 'production',
  },
  {
    id: 'R-DISABLED',
    name: 'Help desk reset abuse',
    description: 'reset without verification',
    attack: ['T1656'],
    log_source: 'helpdesk',
    severity: 'high',
    status: 'disabled',
  },
  {
    id: 'R-UNFED',
    name: 'DNS tunnelling',
    description: 'high entropy dns queries',
    attack: ['T1572'],
    log_source: 'dns',
    severity: 'medium',
    status: 'production',
  },
  {
    id: 'R-PARENT',
    name: 'Generic brute force',
    description: 'repeated failed auth',
    attack: ['T1110'],
    log_source: 'vpn',
    severity: 'medium',
    status: 'production',
  },
]

const COLLECTED = new Set(['entra-signin', 'vpn'])

const TECHNIQUES = new Map([
  ['T1110.003', { id: 'T1110.003', name: 'Password Spraying', tactics: ['credential-access'], description: 'spray' }],
  ['T1656', { id: 'T1656', name: 'Impersonation', tactics: ['defense-evasion'], description: 'impersonate' }],
  ['T1572', { id: 'T1572', name: 'Protocol Tunneling', tactics: ['command-and-control'], description: 'tunnel' }],
  ['T1110.001', { id: 'T1110.001', name: 'Password Guessing', tactics: ['credential-access'], description: 'guess' }],
  ['T1486', { id: 'T1486', name: 'Data Encrypted for Impact', tactics: ['impact'], description: 'encrypt' }],
  ['T1589', { id: 'T1589', name: 'Gather Victim Identity Information', tactics: ['reconnaissance'], description: 'osint' }],
  ['T1583.001', { id: 'T1583.001', name: 'Domains', tactics: ['resource-development'], description: 'buy domains' }],
])

test('parentOf splits sub-techniques and leaves parents alone', () => {
  assert.equal(parentOf('T1110.003'), 'T1110')
  assert.equal(parentOf('T1110'), null)
})

test('a production rule with its log source collected is full coverage', () => {
  const r = classifyTechnique('T1110.003', RULES, COLLECTED)
  assert.equal(r.verdict, VERDICT.COVERED)
  assert.deepEqual(r.matchedRuleIds, ['R-LIVE'])
})

test('a disabled rule is partial coverage, not covered', () => {
  const r = classifyTechnique('T1656', RULES, COLLECTED)
  assert.equal(r.verdict, VERDICT.PARTIAL)
  assert.ok(r.blockers.includes('rule-disabled'))
})

test('a rule whose log source is not collected is partial coverage', () => {
  const r = classifyTechnique('T1572', RULES, COLLECTED)
  assert.equal(r.verdict, VERDICT.PARTIAL)
  assert.ok(r.blockers.includes('log-source-missing'))
})

test('parent-level tagging is partial, not full, coverage of a sub-technique', () => {
  const r = classifyTechnique('T1110.001', RULES, COLLECTED)
  assert.equal(r.verdict, VERDICT.PARTIAL)
  assert.ok(r.blockers.includes('tag-not-specific'))
  assert.deepEqual(r.relatedRuleIds, ['R-PARENT'])
})

test('an untagged technique with no related rule is a gap', () => {
  const r = classifyTechnique('T1486', RULES, COLLECTED)
  assert.equal(r.verdict, VERDICT.GAP)
  assert.ok(r.blockers.includes('no-rule'))
})

test('reconnaissance and resource-development are not detectable', () => {
  assert.equal(isDetectable(TECHNIQUES.get('T1589')), false)
  assert.equal(isDetectable(TECHNIQUES.get('T1583.001')), false)
  assert.equal(isDetectable(TECHNIQUES.get('T1486')), true)
  // Unknown metadata must default to in-scope rather than silently vanish.
  assert.equal(isDetectable(undefined), true)
})

test('out-of-scope techniques leave the coverage denominator', () => {
  const ids = ['T1110.003', 'T1486', 'T1589', 'T1583.001']
  const scored = scoreCoverage(ids, RULES, [...COLLECTED], TECHNIQUES)

  assert.equal(scored.total, 4)
  assert.equal(scored.scorable, 2)
  assert.equal(scored.counts.outOfScope, 2)
  // 1 covered + 0 partial out of 2 scorable.
  assert.equal(scored.coveragePercent, 50)
})

test('partial coverage counts as half a point', () => {
  const scored = scoreCoverage(['T1110.003', 'T1656'], RULES, [...COLLECTED], TECHNIQUES)
  assert.equal(scored.counts.covered, 1)
  assert.equal(scored.counts.partial, 1)
  assert.equal(scored.coveragePercent, 75)
})

test('coverage is 0 with no techniques rather than dividing by zero', () => {
  const scored = scoreCoverage([], RULES, [...COLLECTED], TECHNIQUES)
  assert.equal(scored.coveragePercent, 0)
})

// ---- pricing -------------------------------------------------------------

const RATES = {
  detectionRulePerRule: 1000,
  logSourceOnboarding: 3000,
  ruleTuningCycle: 500,
  threatHuntHour: 400,
  assessmentFixedFee: 2000,
}

test('a fully covered report bills only the assessment fee', () => {
  const scored = scoreCoverage(['T1110.003'], RULES, [...COLLECTED], TECHNIQUES)
  const items = buildWorkItems(scored.results, RULES, [...COLLECTED], TECHNIQUES)
  const quote = priceWorkItems(items, RATES)

  assert.equal(items.length, 1)
  assert.equal(items[0].kind, 'assessment')
  assert.equal(quote.total, 2000)
})

test('log source onboarding is charged once no matter how many gaps need it', () => {
  // Three gaps whose inferred log source is the same uncollected 'edr'.
  const techniques = new Map([
    ['T1003', { id: 'T1003', name: 'OS Credential Dumping', tactics: ['credential-access'], description: 'dump' }],
    ['T1055', { id: 'T1055', name: 'Process Injection', tactics: ['defense-evasion'], description: 'inject' }],
    ['T1057', { id: 'T1057', name: 'Process Discovery', tactics: ['discovery'], description: 'list processes' }],
  ])
  const ids = [...techniques.keys()]
  const scored = scoreCoverage(ids, [], [], techniques)
  const items = buildWorkItems(scored.results, [], [], techniques)

  const onboarding = items.filter((i) => i.kind === 'log-source')
  assert.equal(onboarding.length, 1, 'one charge per distinct missing source')
  assert.equal(onboarding[0].quantity, 1)
})

test('an incomplete rate card is reported instead of silently totalling to zero', () => {
  const scored = scoreCoverage(['T1486'], RULES, [...COLLECTED], TECHNIQUES)
  const items = buildWorkItems(scored.results, RULES, [...COLLECTED], TECHNIQUES)
  const quote = priceWorkItems(items, { assessmentFixedFee: 2000 })

  assert.equal(quote.complete, false)
  assert.ok(quote.missingRates.includes('detectionRulePerRule'))
  const newRule = quote.items.find((i) => i.kind === 'new-rule')
  assert.equal(newRule.lineTotal, null)
})

test('high-impact gaps book hunt hours, low-impact ones do not', () => {
  const impactOnly = new Map([['T1486', TECHNIQUES.get('T1486')]])
  const withHunt = buildWorkItems(
    scoreCoverage(['T1486'], [], [], impactOnly).results,
    [],
    [],
    impactOnly,
  )
  assert.ok(withHunt.some((i) => i.kind === 'threat-hunt'))

  const discoveryOnly = new Map([
    ['T1057', { id: 'T1057', name: 'Process Discovery', tactics: ['discovery'], description: 'list' }],
  ])
  const noHunt = buildWorkItems(
    scoreCoverage(['T1057'], [], [], discoveryOnly).results,
    [],
    [],
    discoveryOnly,
  )
  assert.equal(noHunt.some((i) => i.kind === 'threat-hunt'), false)
})

test('work items come back highest priority first', () => {
  const ids = ['T1486', 'T1572', 'T1110.001']
  const scored = scoreCoverage(ids, RULES, [...COLLECTED], TECHNIQUES)
  const items = buildWorkItems(scored.results, RULES, [...COLLECTED], TECHNIQUES)
  const priorities = items.map((i) => i.priority)
  assert.deepEqual(priorities, [...priorities].sort((a, b) => b - a))
})
