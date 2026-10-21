// G8L-211 TT-W: child process of A4. Runs the P-GUARD page fixture, scenario `command` (scripts/g211-page-fixture.mjs), with the
// options given as JSON on stdin ({ files, command }) and prints ONE result line `@@TT@@ <json>`. It is a child process because the
// fixture's module scripts need `node --experimental-vm-modules`, which the test runner process does not have.
import { runPage } from '../g211-page-fixture.mjs';

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const { files = {}, command } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
const result = await runPage({ files, scenario: 'command', command });
console.log(`@@TT@@ ${JSON.stringify({ ok: result.ok, violations: result.violations, a4: result.a4, failed: result.failed, skipped: result.skipped, errors: result.errors.slice(0, 5) })}`);
process.exit(0);
