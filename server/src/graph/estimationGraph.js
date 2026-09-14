/**
 * LangGraph wiring for the five-agent estimation pipeline.
 *
 *   START
 *     -> analyseDocument   (PDF Analysis Agent)
 *     -> detectTechniques  (Task Detection Agent)
 *     -> [conditional]
 *          low-confidence inferences and no auto-confirm
 *            -> awaitConfirmation -> END      (analyst decides, then re-run)
 *          otherwise
 *            -> priceRemediation (Pricing Agent)
 *            -> buildEstimate    (Estimation Agent)
 *            -> END
 *
 * The Input Agent sits ahead of the graph: it produces the validated profile
 * that every later node prices against, and it also serves the chatbot, so it
 * is invoked from the routes rather than being a node here.
 *
 * The conditional branch is the honest-estimate guarantee. If the model inferred
 * techniques it was not confident about, the run stops and asks a human instead
 * of quietly putting guessed line items into a customer's quote.
 */
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { runPdfAnalysisAgent } from '../agents/pdfAnalysisAgent.js'
import { runTaskDetectionAgent } from '../agents/taskDetectionAgent.js'
import { runPricingAgent } from '../agents/pricingAgent.js'
import { runEstimationAgent } from '../agents/estimationAgent.js'

const EstimationState = Annotation.Root({
  // inputs
  bytes: Annotation(),
  filename: Annotation(),
  profile: Annotation(),
  catalog: Annotation(),
  options: Annotation(),
  // produced by the agents
  document: Annotation(),
  text: Annotation(),
  extraction: Annotation(),
  techniques: Annotation(),
  detectionStats: Annotation(),
  coverage: Annotation(),
  quote: Annotation(),
  adjudications: Annotation(),
  report: Annotation(),
  status: Annotation(),
})

async function analyseDocument(state) {
  const { document, text, extraction } = await runPdfAnalysisAgent({
    bytes: state.bytes,
    filename: state.filename,
  })
  return { document, text, extraction, status: 'analysed' }
}

async function detectTechniques(state) {
  const { techniques, stats } = await runTaskDetectionAgent({
    text: state.text,
    techniqueIndex: state.catalog.techniqueIndex,
    inferEnabled: state.options?.infer !== false,
  })
  return { techniques, detectionStats: stats, status: 'detected' }
}

/**
 * Terminal node for the confirmation branch. Returns everything gathered so far
 * so the UI can render the pending techniques with checkboxes.
 *
 * The run is persisted at this point. The analyst's decision comes back to
 * POST /api/assessments/:id/confirm, which resumes from the stored techniques
 * through createConfirmationGraph() — it does NOT re-upload the PDF or re-run
 * detection. That matters: inference is a model judgement and varies between
 * runs, so re-inferring would price a different technique set than the one the
 * analyst actually approved.
 */
function awaitConfirmation(state) {
  return {
    status: 'needs-confirmation',
    report: {
      generatedFor: state.profile.customerName,
      document: state.document,
      techniques: state.techniques,
      needsConfirmation: state.techniques.filter((t) => t.needsConfirmation),
      coverage: null,
      quote: null,
      narrative: null,
      findings: [],
    },
  }
}

async function priceRemediation(state) {
  const { coverage, quote, adjudications } = await runPricingAgent({
    techniques: state.techniques,
    rules: state.catalog.rules,
    profile: state.profile,
    techniqueIndex: state.catalog.techniqueIndex,
    adjudicate: state.options?.adjudicate !== false,
  })
  return { coverage, quote, adjudications, status: 'priced' }
}

async function buildEstimate(state) {
  const report = await runEstimationAgent({
    document: state.document,
    coverage: state.coverage,
    quote: state.quote,
    techniques: state.techniques,
    profile: state.profile,
    rules: state.catalog.rules,
    narrate: state.options?.narrate !== false,
  })
  return {
    report: { ...report, adjudications: state.adjudications, detectionStats: state.detectionStats },
    status: 'complete',
  }
}

/** Branch decision: can we price straight away, or does a human need to look? */
export function routeAfterDetection(state) {
  const pending = state.techniques.filter((t) => t.needsConfirmation)
  if (pending.length > 0 && state.options?.autoConfirm !== true) {
    return 'awaitConfirmation'
  }
  return 'priceRemediation'
}

/**
 * The resume half of the pipeline: everything after the analyst has ruled on
 * the low-confidence inferences. Same node functions as the full graph, so the
 * two paths cannot drift apart.
 */
export function createConfirmationGraph() {
  return new StateGraph(EstimationState)
    .addNode('priceRemediation', priceRemediation)
    .addNode('buildEstimate', buildEstimate)
    .addEdge(START, 'priceRemediation')
    .addEdge('priceRemediation', 'buildEstimate')
    .addEdge('buildEstimate', END)
    .compile()
}

export function createEstimationGraph() {
  return new StateGraph(EstimationState)
    .addNode('analyseDocument', analyseDocument)
    .addNode('detectTechniques', detectTechniques)
    .addNode('awaitConfirmation', awaitConfirmation)
    .addNode('priceRemediation', priceRemediation)
    .addNode('buildEstimate', buildEstimate)
    .addEdge(START, 'analyseDocument')
    .addEdge('analyseDocument', 'detectTechniques')
    .addConditionalEdges('detectTechniques', routeAfterDetection, [
      'awaitConfirmation',
      'priceRemediation',
    ])
    .addEdge('awaitConfirmation', END)
    .addEdge('priceRemediation', 'buildEstimate')
    .addEdge('buildEstimate', END)
    .compile()
}

/**
 * Convenience wrapper used by the API route.
 *
 * @param {object} input
 * @param {Buffer} input.bytes
 * @param {string} input.filename
 * @param {object} input.profile
 * @param {object} input.catalog
 * @param {object} [input.options] { infer, adjudicate, narrate, autoConfirm }
 */
export async function runEstimation({ bytes, filename, profile, catalog, options = {} }) {
  const graph = createEstimationGraph()
  const final = await graph.invoke({ bytes, filename, profile, catalog, options })
  return { status: final.status, report: final.report }
}

/**
 * Resume a run the analyst has just adjudicated. Takes the techniques and
 * document from the stored assessment rather than the original upload.
 *
 * @param {object} input
 * @param {object} input.document         from the stored report
 * @param {Array}  input.techniques       already filtered by applyAnalystDecision
 * @param {object} [input.detectionStats] carried through from the first run
 * @param {object} input.profile
 * @param {object} input.catalog
 * @param {object} [input.options]        { adjudicate, narrate }
 */
export async function runConfirmedEstimation({
  document,
  techniques,
  detectionStats,
  profile,
  catalog,
  options = {},
}) {
  const graph = createConfirmationGraph()
  const final = await graph.invoke({
    document,
    techniques,
    detectionStats,
    profile,
    catalog,
    options,
  })
  return { status: final.status, report: final.report }
}
