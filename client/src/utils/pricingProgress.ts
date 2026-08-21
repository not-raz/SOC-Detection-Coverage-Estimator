import { WIZARD_STEPS } from '../constants'
import type { Profile, RateKey } from '../types'

const RATE_KEYS: RateKey[] = WIZARD_STEPS.filter((s) => s.kind === 'rate').map(
  (s) => s.key as RateKey,
)

export function isRateCardComplete(profile: Profile | null): boolean {
  if (!profile) return false
  return RATE_KEYS.every((k) => typeof profile.rates[k] === 'number')
}

/** Log sources are part of setup too: with none selected nothing can be covered. */
export function isSetupComplete(profile: Profile | null): boolean {
  return isRateCardComplete(profile) && (profile?.collectedLogSources.length ?? 0) > 0
}

/** First step still needing input, or one past the end when setup is done. */
export function firstIncompleteStep(profile: Profile | null): number {
  if (!profile) return 1
  for (const step of WIZARD_STEPS) {
    if (step.kind === 'rate') {
      if (typeof profile.rates[step.key as RateKey] !== 'number') return step.step
    } else if (profile.collectedLogSources.length === 0) {
      return step.step
    }
  }
  return WIZARD_STEPS.length + 1
}
