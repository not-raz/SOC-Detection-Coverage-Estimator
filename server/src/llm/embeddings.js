/**
 * Embedding provider for the secondary (semantic) coverage-matching pass.
 *
 * Primary coverage matching is a deterministic join on ATT&CK technique ids,
 * because detection rules carry `attack.tXXXX` tags. Embeddings only power the
 * secondary pass: finding rules whose *description* is close to a technique
 * even though nobody tagged them. That means the system stays useful even if
 * this layer is unavailable.
 *
 * Providers:
 *   none   - DEFAULT. Semantic pass disabled; partial coverage is decided by
 *            Postgres full-text retrieval plus LLM adjudication, which needs no
 *            native dependencies and judges wording better than cosine anyway.
 *   local  - Sentence-transformers model run in-process via onnxruntime.
 *            No API key, no network at request time (model cached on disk).
 *            Requires the Visual C++ runtime on Windows; works in the container.
 *   tfidf  - Dependency-free lexical vector. Kept for offline experiments only.
 *            `scripts/smoke-embeddings.js` shows it does NOT reliably separate
 *            related from unrelated rule text, so never trust it silently.
 *
 * OpenRouter deliberately is not an option here: it exposes chat completions
 * only and has no embeddings endpoint.
 */

const PROVIDER = process.env.EMBEDDINGS_PROVIDER ?? 'none'
const LOCAL_MODEL = process.env.EMBEDDING_MODEL ?? 'Xenova/all-MiniLM-L6-v2'

/** all-MiniLM-L6-v2 output width. The pgvector column is sized to this. */
export const LOCAL_DIM = 384
/** Width of the lexical fallback vector. */
export const TFIDF_DIM = 384

export const EMBEDDING_DIM = PROVIDER === 'tfidf' ? TFIDF_DIM : LOCAL_DIM

/** Callers gate the optional semantic pass on this instead of catching throws. */
export const SEMANTIC_ENABLED = PROVIDER !== 'none'

let extractorPromise = null

async function getExtractor() {
  if (!extractorPromise) {
    extractorPromise = (async () => {
      const { pipeline, env } = await import('@huggingface/transformers')
      // Keep the model on disk inside the container so restarts do not re-download.
      env.cacheDir = process.env.MODEL_CACHE_DIR ?? './models'
      return pipeline('feature-extraction', LOCAL_MODEL)
    })()
  }
  return extractorPromise
}

async function embedLocal(texts) {
  const extractor = await getExtractor()
  const output = await extractor(texts, { pooling: 'mean', normalize: true })
  return output.tolist()
}

/**
 * Hashed bag-of-words with sublinear term weighting, L2 normalised.
 * Not a neural embedding, but cosine similarity over it is a genuine signal
 * for this domain because rule text and technique text share vocabulary
 * (lsass, kerberos, shadow copy, rdp ...).
 */
function embedTfidfOne(text) {
  const vec = new Float64Array(TFIDF_DIM)
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2)

  const counts = new Map()
  for (const t of tokens) counts.set(t, (counts.get(t) ?? 0) + 1)

  for (const [token, count] of counts) {
    let h = 2166136261
    for (let i = 0; i < token.length; i++) {
      h ^= token.charCodeAt(i)
      h = Math.imul(h, 16777619)
    }
    const idx = Math.abs(h) % TFIDF_DIM
    vec[idx] += 1 + Math.log(count)
  }

  let norm = 0
  for (const v of vec) norm += v * v
  norm = Math.sqrt(norm) || 1
  return Array.from(vec, (v) => v / norm)
}

/**
 * @param {string[]} texts
 * @returns {Promise<number[][]>} one unit-length vector per input
 */
export async function embed(texts) {
  const input = Array.isArray(texts) ? texts : [texts]
  if (input.length === 0) return []

  if (PROVIDER === 'none') {
    throw new Error(
      'embeddings are disabled (EMBEDDINGS_PROVIDER=none); the semantic pass is optional and callers must handle this',
    )
  }
  if (PROVIDER === 'tfidf') return input.map(embedTfidfOne)

  try {
    return await embedLocal(input)
  } catch (err) {
    // A missing native binary or model download must not take the API down;
    // the deterministic technique-id join is still fully functional.
    console.warn(
      `[embeddings] local provider failed (${err.message}); falling back to tfidf`,
    )
    return input.map(embedTfidfOne)
  }
}

export function describeProvider() {
  return { provider: PROVIDER, model: PROVIDER === 'tfidf' ? 'hashed-tfidf' : LOCAL_MODEL, dim: EMBEDDING_DIM }
}
