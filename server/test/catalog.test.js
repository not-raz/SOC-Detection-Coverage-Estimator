/**
 * Tests for the reference data.
 *
 * Two things matter here. First, the catalogue that actually ships has to be
 * internally consistent — a rule tagged with a technique that is not in the
 * bundled list would silently never match, quietly understating coverage.
 * Second, a malformed catalogue must fail at load rather than produce a wrong
 * quote, so the failure is a deploy problem and never an invoice problem.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadCatalog } from '../src/lib/catalog.js'

const TECHNIQUES = [
  { id: 'T1486', name: 'Data Encrypted for Impact', tactics: ['impact'], description: 'encrypts' },
]

const LOG_SOURCES = [{ id: 'edr', name: 'EDR', category: 'endpoint' }]

/** Write a catalogue pair to a scratch directory and return the paths. */
async function fixture(rules, techniques = TECHNIQUES) {
  const dir = await mkdtemp(join(tmpdir(), 'soc-catalog-'))
  const techniquesPath = join(dir, 'techniques.json')
  const ruleCatalog = join(dir, 'rules.json')
  await writeFile(techniquesPath, JSON.stringify(techniques))
  await writeFile(ruleCatalog, JSON.stringify({ version: 'test', log_sources: LOG_SOURCES, rules }))
  return { techniques: techniquesPath, ruleCatalog }
}

const rule = (over = {}) => ({
  id: 'CR-001',
  name: 'Ransomware encryption',
  description: 'mass file writes',
  attack: ['T1486'],
  log_source: 'edr',
  severity: 'critical',
  status: 'production',
  ...over,
})

test('the shipped catalogue loads and indexes cleanly', async () => {
  const catalog = await loadCatalog()

  assert.ok(catalog.techniques.length > 0)
  assert.ok(catalog.rules.length > 0)
  assert.equal(catalog.techniqueIndex.size, catalog.techniques.length)
  assert.equal(catalog.logSourceIndex.size, catalog.logSources.length)
})

test('every shipped rule points at a technique and a log source that exist', async () => {
  const { rules, techniqueIndex, logSourceIndex } = await loadCatalog()

  for (const r of rules) {
    for (const tag of r.attack) {
      assert.ok(techniqueIndex.has(tag), `rule ${r.id} references unknown technique ${tag}`)
    }
    assert.ok(logSourceIndex.has(r.log_source), `rule ${r.id} references unknown source`)
  }
})

test('a rule tagged with an unknown technique fails the load', async () => {
  const paths = await fixture([rule({ attack: ['T9999'] })])

  await assert.rejects(loadCatalog(paths), /unknown technique T9999/)
})

test('a rule needing an unknown log source fails the load', async () => {
  const paths = await fixture([rule({ log_source: 'nowhere' })])

  await assert.rejects(loadCatalog(paths), /unknown log source nowhere/)
})

test('a fixture load never replaces the real cached catalogue', async () => {
  const real = await loadCatalog()
  const scratch = await loadCatalog(await fixture([rule()]))

  assert.equal(scratch.rules.length, 1)
  assert.equal((await loadCatalog()).rules.length, real.rules.length)
})
