/** Rate card keys. Must stay in sync with server/src/lib/pricing.js RATE_KEYS. */
export type RateKey =
  | 'detectionRulePerRule'
  | 'logSourceOnboarding'
  | 'ruleTuningCycle'
  | 'threatHuntHour'
  | 'assessmentFixedFee'

export type Currency = 'ILS' | 'USD' | 'EUR'

export interface Profile {
  customerName: string
  currency: Currency
  rates: Partial<Record<RateKey, number>>
  collectedLogSources: string[]
  updatedAt?: string
}

export interface LogSource {
  id: string
  name: string
  category: string
}

export interface DetectionRule {
  id: string
  name: string
  description: string
  attack: string[]
  log_source: string
  severity: 'low' | 'medium' | 'high' | 'critical'
  status: 'production' | 'tuning' | 'disabled'
}

/** One step of the setup wizard. Steps 1-5 set a rate; the last picks log sources. */
export interface WizardStep {
  step: number
  kind: 'rate' | 'log-sources'
  key?: RateKey
  title: string
  description: string
  unitHint?: string
}

export type Verdict = 'covered' | 'partial' | 'gap' | 'out-of-scope'

export interface Finding {
  techniqueId: string
  verdict: Verdict
  reasons: string[]
  matchedRuleIds: string[]
  relatedRuleIds: string[]
  blockers: string[]
}

export interface DetectedTechnique {
  id: string
  name: string
  tactics: string[]
  source: 'stated' | 'inferred'
  confidence: number
  evidence: string
  known: boolean
  needsConfirmation: boolean
  /** Set when an analyst ticked this technique on the confirmation screen. */
  confirmedByAnalyst?: boolean
}

export interface WorkItem {
  kind: string
  rateKey: RateKey
  quantity: number
  techniqueId: string | null
  techniqueName: string | null
  priority: number
  summary: string
  detail: string
  unitRate: number | null
  lineTotal: number | null
}

export interface Quote {
  currency: string
  items: WorkItem[]
  byKind: Record<string, { quantity: number; total: number }>
  total: number
  missingRates: string[]
  complete: boolean
}

export interface ReportDocument {
  title: string
  publisher: string
  publishedDate: string
  threatActor: string
  reportType: string
  targetedSectors: string[]
  targetedPlatforms: string[]
  summary: string
  filename: string
  pages: number
}

export interface Narrative {
  executiveSummary: string
  riskNarrative: string
  topRecommendations: { title: string; why: string; techniqueIds: string[] }[]
  assumptions: string[]
}

export interface AssessmentReport {
  generatedFor: string
  document: ReportDocument
  coverage: {
    percent: number
    counts: { covered: number; partial: number; gap: number; outOfScope: number }
    scorable: number
    totalTechniques: number
  } | null
  quote: Quote | null
  narrative: Narrative | null
  techniques: DetectedTechnique[]
  findings: Finding[]
  needsConfirmation: DetectedTechnique[]
}

export interface EstimateResponse {
  id: number
  createdAt: string
  status: 'complete' | 'needs-confirmation' | string
  report: AssessmentReport
}

/** One stored run, as returned by GET /assessments/:id. */
export interface StoredAssessment {
  id: number
  filename: string
  status: string
  report: AssessmentReport
  created_at: string
}

export interface AssessmentSummary {
  id: number
  filename: string
  report_title: string | null
  threat_actor: string | null
  status: string
  coverage_percent: string | null
  total_cost: string | null
  currency: string | null
  technique_count: number | null
  gap_count: number | null
  created_at: string
}
