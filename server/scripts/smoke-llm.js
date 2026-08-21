/**
 * Cheapest possible check that the OpenRouter key works, the model id is
 * reachable, and the JSON-with-zod call path behaves.
 *
 *   node scripts/smoke-llm.js
 */
import { z } from 'zod'
import { config, llmConfigured } from '../src/config.js'
import { structuredCall } from '../src/llm/model.js'

console.log(`model:  ${config.llm.model}`)
console.log(`key:    ${llmConfigured ? 'configured' : 'MISSING'}`)
if (!llmConfigured) process.exit(1)

const Schema = z.object({
  techniqueId: z.string().regex(/^T1\d{3}(\.\d{3})?$/),
  tactic: z.string().min(1),
})

const started = Date.now()
try {
  const { data, attempts } = await structuredCall({
    system: 'You map attacker behaviour to MITRE ATT&CK technique ids.',
    user: 'An adversary deletes volume shadow copies with vssadmin before encrypting files. Which single ATT&CK technique id is that, and its tactic?',
    schema: Schema,
    shapeHint: '{"techniqueId":"T1234","tactic":string}',
  })
  console.log(`result: ${JSON.stringify(data)} (attempts: ${attempts}, ${Date.now() - started}ms)`)
  // T1490 Inhibit System Recovery is the expected answer; a near miss still
  // proves connectivity, so only hard-fail on a broken call.
  console.log(data.techniqueId === 'T1490' ? 'PASS: correct technique' : 'PASS: reachable (unexpected id)')
} catch (err) {
  console.error('FAIL:', err.message)
  process.exit(1)
}
