/**
 * Loads and caches the reference data: the ATT&CK technique subset and the
 * detection rule catalogue. Read once at startup, then served from memory —
 * these files are static within a deployment.
 *
 * The rule catalogue shipped in the repo is SYNTHETIC. A real deployment points
 * DB-backed rules at the customer's actual inventory; nothing here ever needs
 * real customer content to demonstrate the system.
 */
import { readFile } from 'node:fs/promises'
import { config } from '../config.js'

let cache = null

export async function loadCatalog() {
  if (cache) return cache

  const [techniquesRaw, catalogRaw] = await Promise.all([
    readFile(config.paths.techniques, 'utf8'),
    readFile(config.paths.ruleCatalog, 'utf8'),
  ])

  const techniques = JSON.parse(techniquesRaw)
  const catalog = JSON.parse(catalogRaw)

  const techniqueIndex = new Map(techniques.map((t) => [t.id, t]))
  const logSourceIndex = new Map(catalog.log_sources.map((s) => [s.id, s]))

  // Fail fast on a malformed catalogue rather than producing a silently wrong quote.
  for (const rule of catalog.rules) {
    for (const tag of rule.attack) {
      if (!techniqueIndex.has(tag)) {
        throw new Error(`rule ${rule.id} references unknown technique ${tag}`)
      }
    }
    if (!logSourceIndex.has(rule.log_source)) {
      throw new Error(`rule ${rule.id} references unknown log source ${rule.log_source}`)
    }
  }

  cache = {
    techniques,
    techniqueIndex,
    rules: catalog.rules,
    logSources: catalog.log_sources,
    logSourceIndex,
    catalogVersion: catalog.version,
  }
  return cache
}

/** Test seam: drop the cache so a suite can reload modified fixtures. */
export function resetCatalogCache() {
  cache = null
}
