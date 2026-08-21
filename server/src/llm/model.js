/**
 * LLM access via OpenRouter, plus a schema-validated call helper.
 *
 * Why not `withStructuredOutput`: OpenRouter fronts many providers and native
 * JSON-schema support varies per model, so a request that works with one model
 * id fails with another. Asking for JSON in the prompt and validating with zod
 * behaves identically on every model the course key can reach, and gives us a
 * repair loop we control.
 */
import { ChatOpenAI } from '@langchain/openai'
import { config, llmConfigured } from '../config.js'

let cached = null

export function getModel(overrides = {}) {
  if (!llmConfigured) {
    throw new Error(
      'OPENROUTER_API_KEY is not set. Copy .env.example to .env and add your key.',
    )
  }
  if (cached && Object.keys(overrides).length === 0) return cached

  const model = new ChatOpenAI({
    apiKey: config.llm.apiKey,
    model: overrides.model ?? config.llm.model,
    temperature: overrides.temperature ?? config.llm.temperature,
    maxRetries: 2,
    configuration: {
      baseURL: config.llm.baseURL,
      defaultHeaders: {
        // OpenRouter uses these for attribution on its dashboard.
        'HTTP-Referer': 'https://github.com/soc-coverage-estimator',
        'X-Title': 'SOC Coverage Estimator',
      },
    },
  })

  if (Object.keys(overrides).length === 0) cached = model
  return model
}

/** Models like to wrap JSON in ```json fences despite being told not to. */
function stripFences(text) {
  const trimmed = text.trim()
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if (fenced) return fenced[1].trim()
  // Fall back to the outermost JSON object or array in the response.
  const start = trimmed.search(/[[{]/)
  if (start === -1) return trimmed
  const openChar = trimmed[start]
  const closeChar = openChar === '{' ? '}' : ']'
  const end = trimmed.lastIndexOf(closeChar)
  return end > start ? trimmed.slice(start, end + 1) : trimmed
}

/**
 * Call the model and validate the reply against a zod schema, repairing once
 * on failure by handing the model its own error.
 *
 * @param {object}   opts
 * @param {string}   opts.system     system prompt describing the role
 * @param {string}   opts.user       the task and input
 * @param {import('zod').ZodType} opts.schema
 * @param {string}   [opts.shapeHint] plain-language description of the JSON shape
 * @param {number}   [opts.attempts]
 * @param {object}   [opts.modelOverrides]
 */
export async function structuredCall({
  system,
  user,
  schema,
  shapeHint = '',
  attempts = 2,
  modelOverrides = {},
}) {
  const model = getModel(modelOverrides)
  const instruction = [
    system,
    '',
    'Reply with JSON only. No prose, no markdown, no code fences.',
    shapeHint ? `Expected shape: ${shapeHint}` : '',
  ]
    .filter(Boolean)
    .join('\n')

  let lastError = null
  let lastRaw = ''

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const messages = [
      { role: 'system', content: instruction },
      { role: 'user', content: user },
    ]
    if (lastError) {
      messages.push(
        { role: 'assistant', content: lastRaw.slice(0, 4000) },
        {
          role: 'user',
          content: `That response was rejected: ${lastError}. Return corrected JSON only.`,
        },
      )
    }

    const reply = await model.invoke(messages)
    lastRaw = typeof reply.content === 'string' ? reply.content : JSON.stringify(reply.content)

    try {
      const parsed = schema.parse(JSON.parse(stripFences(lastRaw)))
      return { data: parsed, attempts: attempt }
    } catch (err) {
      lastError = err.message.slice(0, 500)
      if (attempt === attempts) {
        throw new Error(
          `LLM returned invalid JSON after ${attempts} attempt(s): ${lastError}`,
        )
      }
    }
  }
}
