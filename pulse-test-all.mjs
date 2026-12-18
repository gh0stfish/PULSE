// Run every PULSE test suite and both examples. Usage: node pulse-test-all.mjs   (or: npm test)
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const dir = dirname(fileURLToPath(import.meta.url));
const jobs = [
  ['original suite (library, generation, invariants)', 'pulse-test.mjs'],
  ['memory', 'pulse-test-memory.mjs'],
  ['emotions', 'pulse-test-emotions.mjs'],
  ['reactions to player actions', 'pulse-test-reactions.mjs'],
  ['decisions, styles, effects', 'pulse-test-decisions.mjs'],
  ['conversation manager', 'pulse-test-conversation.mjs'],
  ['initiation', 'pulse-test-initiation.mjs'],
  ['SDK, persistence, determinism, migration', 'pulse-test-sdk.mjs'],
  ['content packs, clock, JSON bridge, server', 'pulse-test-content.mjs'],
  ['world card and rules mask (3.0)', 'pulse-test-world.mjs'],
  ['beliefs and observe (3.0)', 'pulse-test-beliefs.mjs'],
  ['intentions and tick (3.0)', 'pulse-test-intentions.mjs'],
  ['action learning (3.0)', 'pulse-test-learning.mjs'],
  ['3.0 integration: rules + beliefs end to end', 'pulse-test-integration.mjs'],
  ['documentation snippets', 'pulse-test-docs.mjs'],
  ['example: town reactions', 'examples/town-reactions.mjs'],
  ['example: quickstart', 'examples/quickstart.mjs'],
  ['example: Maple Street', 'examples/maple-street.mjs'],
];
let bad = 0; const rows = [];
for (const [label, file] of jobs) {
  const r = spawnSync(process.execPath, [join(dir, file)], { encoding: 'utf8', timeout: 180000 });
  const ok = r.status === 0; if (!ok) { bad++; console.log(`\n--- ${file} FAILED ---\n${(r.stdout || '').split('\n').filter(l => /FAIL|Error/.test(l)).join('\n')}\n${r.stderr}`); }
  const m = /(\d+) passed, (\d+) failed/.exec(r.stdout || ''); rows.push(`${ok ? 'PASS' : 'FAIL'}  ${label}${m ? `  (${m[1]} checks)` : ''}`);
}
console.log('\n' + rows.join('\n') + `\n\n${bad ? bad + ' suite(s) failed' : 'ALL SUITES PASSED'}`);
process.exit(bad ? 1 : 0);
