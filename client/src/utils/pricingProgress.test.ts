/**
 * Tests for the setup-wizard progress logic.
 *
 * This decides whether the Assess tab is reachable and which step the wizard
 * resumes on, so getting it wrong either blocks a complete profile or lets an
 * incomplete rate card through to a quote with null line totals.
 */
import { describe, expect, test } from 'vitest'
import { WIZARD_STEPS } from '../constants'
import { firstIncompleteStep, isRateCardComplete, isSetupComplete } from './pricingProgress'
import type { Profile, RateKey } from '../types'

const FULL_RATES = {
  detectionRulePerRule: 1200,
  logSourceOnboarding: 3000,
  ruleTuningCycle: 800,
  threatHuntHour: 400,
  assessmentFixedFee: 2500,
}

/** The rate card minus the named keys — an operator part-way through setup. */
const without = (...keys: RateKey[]) =>
  Object.fromEntries(
    Object.entries(FULL_RATES).filter(([k]) => !keys.includes(k as RateKey)),
  ) as Profile['rates']

const profile = (over: Partial<Profile> = {}): Profile => ({
  customerName: 'Demo',
  currency: 'ILS',
  rates: FULL_RATES,
  collectedLogSources: ['edr'],
  ...over,
})

describe('rate card completeness', () => {
  test('a profile with every rate set is complete', () => {
    expect(isRateCardComplete(profile())).toBe(true)
  })

  test('no profile at all is not complete', () => {
    expect(isRateCardComplete(null)).toBe(false)
  })

  test('one missing rate is enough to be incomplete', () => {
    expect(isRateCardComplete(profile({ rates: without('threatHuntHour') }))).toBe(false)
  })

  test('a rate of zero counts as set — free is a price', () => {
    expect(isRateCardComplete(profile({ rates: { ...FULL_RATES, ruleTuningCycle: 0 } }))).toBe(true)
  })
})

describe('setup completeness', () => {
  test('rates alone are not enough: nothing can be covered with no log sources', () => {
    expect(isSetupComplete(profile({ collectedLogSources: [] }))).toBe(false)
  })

  test('rates plus at least one log source is complete', () => {
    expect(isSetupComplete(profile())).toBe(true)
  })
})

describe('resume point', () => {
  test('an empty profile starts at step 1', () => {
    expect(firstIncompleteStep(profile({ rates: {}, collectedLogSources: [] }))).toBe(1)
  })

  test('no profile at all starts at step 1', () => {
    expect(firstIncompleteStep(null)).toBe(1)
  })

  test('the resume point is the first unset rate, not the last', () => {
    const rates = without('detectionRulePerRule', 'ruleTuningCycle')
    const step = firstIncompleteStep(profile({ rates }))

    expect(step).toBe(WIZARD_STEPS.find((s) => s.key === 'detectionRulePerRule')?.step)
  })

  test('with every rate set but no log sources, it lands on the log-source step', () => {
    const step = firstIncompleteStep(profile({ collectedLogSources: [] }))

    expect(step).toBe(WIZARD_STEPS.find((s) => s.kind === 'log-sources')?.step)
  })

  test('a finished profile resolves one past the last step', () => {
    expect(firstIncompleteStep(profile())).toBe(WIZARD_STEPS.length + 1)
  })
})
