// G8L-211 TT-W: "the pre-fail evidence comes for free" (PLAN §6.4). In a THROWAWAY checkout (--dir) turn one legacy row into wired the way
// a pack would (delete legacy/until, status wired, entry gate) and run the TT tests: the red lines are the pre-fail evidence of that pack.
// A synthetic #276 allowlist lists the row so RATCHET_WIRED_IN_ALLOWLIST can show. Nothing in the repo under test is changed.
// Usage: node scripts/g211-tt/wired-demo.mjs --dir <checkout> [--row stat.allocate]
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const dir = arg('--dir'), id = arg('--row', 'stat.allocate');
if (!dir) { console.error('usage: wired-demo.mjs --dir <throwaway checkout> [--row <id>]'); process.exit(2); }
const file = join(dir, 'ops/ro-stack/command-table.mjs');
const original = readFileSync(file, 'utf8');
const lines = original.split('\n');
const index = lines.findIndex(line => line.includes(`row('${id}'`));
if (index < 0) throw new Error(`no row ${id}`);
// `row(...)` builds legacy rows; a wired row is spelled out. Replace the call by an object literal with the same columns.
const call = lines[index];
lines[index] = `  Object.freeze({ id: '${id}', method: 'POST', path: ${/'(\/api\/[^']+)'/.exec(call)[1] ? `'${/'(\/api\/[^']+)'/.exec(call)[1]}'` : ''}, match: null, kind: 'native', native: 'allocate_stat_point', entry: { gate: true }, stopFarm: false, cells: ['stat', 'statusPoint'], reasons: 'auto', replaces: [], routeSet: true, flow: 'F040', owner: 'J1', status: 'wired' }),`;
writeFileSync(file, lines.join('\n'));
const tmp = mkdtempSync(join(tmpdir(), 'g211-tt-demo-'));
const allowlist = join(tmp, 'allowlist.json');
// every waits-native row of the ORIGINAL table is listed (so only the demo row's change shows), plus the demo row's own route
const { COMMAND_TABLE } = await import(new URL('../../ops/ro-stack/command-table.mjs', import.meta.url));
const routes = new Set([...COMMAND_TABLE.filter(row => (row.legacy ?? []).includes('waits-native')).map(row => row.path), COMMAND_TABLE.find(row => row.id === id).path]);
writeFileSync(allowlist, JSON.stringify({ entries: [...routes].map(path => ({ site: `dashboard.mjs::dispatch>route[${path}]::call:x` })) }));
const result = spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-concurrency=1', '--test-timeout=120000', ...['table', 'commands', 'ratchet', 'self'].map(name => `scripts/test-g211-tt-${name}.mjs`)],
  { cwd: dir, env: { ...process.env, G211_TT_ALLOWLIST: allowlist }, encoding: 'utf8', timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
writeFileSync(file, original);
const out = `${result.stdout}\n${result.stderr}`;
console.log(out.includes('✖ failing tests:') ? out.slice(out.indexOf('✖ failing tests:')) : out);
console.log(`exit=${result.status} (a non-zero exit is the expected pre-fail evidence)`);
