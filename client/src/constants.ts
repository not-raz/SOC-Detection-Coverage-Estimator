import type { WizardStep } from './types'

/** Seeded demo account, shown on the login screen. */
export const DEFAULT_USERNAME = 'demo'
export const DEFAULT_PASSWORD = 'demo'

/**
 * Setup wizard. Steps 1-5 are the rate card — the direct equivalent of a
 * contractor pricing walls and pipe runs. Step 6 records which log sources the
 * customer actually collects, which is what turns "we have a rule" into
 * "the rule can actually fire".
 */
export const WIZARD_STEPS: WizardStep[] = [
  {
    step: 1,
    kind: 'rate',
    key: 'detectionRulePerRule',
    title: 'New detection rule',
    description:
      'What do you charge to author, test and deploy one new detection rule, including validation against real telemetry?',
    unitHint: 'Price per rule',
  },
  {
    step: 2,
    kind: 'rate',
    key: 'logSourceOnboarding',
    title: 'Log source onboarding',
    description:
      'What do you charge to onboard one new log source end to end — collection, parsing, normalisation and validation?',
    unitHint: 'Price per log source',
  },
  {
    step: 3,
    kind: 'rate',
    key: 'ruleTuningCycle',
    title: 'Rule tuning cycle',
    description:
      'What do you charge for one tuning cycle on an existing rule — re-scoping, re-tagging or taking it out of tuning into production?',
    unitHint: 'Price per tuning cycle',
  },
  {
    step: 4,
    kind: 'rate',
    key: 'threatHuntHour',
    title: 'Threat hunting',
    description:
      'What is your hourly rate for retrospective threat hunting, used when a gap may already have been exploited unseen?',
    unitHint: 'Price per analyst hour',
  },
  {
    step: 5,
    kind: 'rate',
    key: 'assessmentFixedFee',
    title: 'Assessment fee',
    description:
      'What is your fixed fee for producing the coverage assessment itself — the analysis, the write-up and the handover?',
    unitHint: 'Fixed fee per assessment',
  },
  {
    step: 6,
    kind: 'log-sources',
    title: 'Collected log sources',
    description:
      'Which log sources does this customer actually send you today? A rule whose log source is missing cannot fire, so this directly changes the coverage result.',
  },
]

export const RATE_STEP_COUNT = WIZARD_STEPS.filter((s) => s.kind === 'rate').length

/**
 * ATT&CK tactics in kill-chain order. The matrix is rendered in this sequence so
 * the reader follows the attack left to right, top to bottom — a gap late in the
 * chain (encryption, backup destruction) matters more than one at the start.
 */
export const TACTIC_ORDER: { id: string; label: string }[] = [
  { id: 'reconnaissance', label: 'Reconnaissance' },
  { id: 'resource-development', label: 'Resource Dev' },
  { id: 'initial-access', label: 'Initial Access' },
  { id: 'execution', label: 'Execution' },
  { id: 'persistence', label: 'Persistence' },
  { id: 'privilege-escalation', label: 'Priv Escalation' },
  { id: 'defense-evasion', label: 'Defense Evasion' },
  { id: 'credential-access', label: 'Credential Access' },
  { id: 'discovery', label: 'Discovery' },
  { id: 'lateral-movement', label: 'Lateral Movement' },
  { id: 'collection', label: 'Collection' },
  { id: 'command-and-control', label: 'Command & Control' },
  { id: 'exfiltration', label: 'Exfiltration' },
  { id: 'impact', label: 'Impact' },
]

export const VERDICT_LABEL: Record<string, string> = {
  covered: 'Covered',
  partial: 'Partial',
  gap: 'Gap',
  'out-of-scope': 'Out of scope',
}
