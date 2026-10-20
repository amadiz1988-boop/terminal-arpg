// Bounded critical-line mutations. Run separately from the normal CI suite.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const original = fs.readFileSync(new URL('./resolve-app-pin.mjs', import.meta.url), 'utf8');
const test = fileURLToPath(new URL('./test-resolve-app-pin.mjs', import.meta.url));
const mutations = [
  ['no-lf-normalization', "app.replaceAll('\\r\\n', '\\n')", 'app'],
  ['check-always-green', 'process.exitCode = changed ? 1 : 0;', 'process.exitCode = 0;'],
  ['check-writes', 'if (check) {', 'if (false) {'],
  ['ignore-g95-drift', 'nextPin !== pin || nextHtml !== html', 'nextHtml !== html'],
  ['ignore-html-drift', 'nextPin !== pin || nextHtml !== html', 'nextPin !== pin'],
  ['no-merge-guard', "throw Error('UNRESOLVED_MERGE')", 'void 0'],
  ['allow-duplicate-pin', "[...pin.matchAll(pinPattern)].length !== 1", "[...pin.matchAll(pinPattern)].length === 0"],
  ['allow-duplicate-src', "[...html.matchAll(srcPattern)].length !== 1", "[...html.matchAll(srcPattern)].length === 0"],
  ['rewrite-unchanged-pin', 'if (nextPin !== pin) fs.writeFileSync', 'if (true) fs.writeFileSync'],
  ['rewrite-unchanged-html', 'if (nextHtml !== html) fs.writeFileSync', 'if (true) fs.writeFileSync'],
  ['omit-pin-write', 'fs.writeFileSync(pinPath, nextPin)', 'void 0'],
  ['omit-html-write', 'fs.writeFileSync(htmlPath, nextHtml)', 'void 0'],
];
const dir = fs.mkdtempSync(path.join(process.env.TEST_TMPDIR || os.tmpdir(), 'app-pin-mutations-'));
let survivors = 0;
try {
  for (const [name, from, to] of mutations) {
    if (original.split(from).length !== 2) throw Error(`MUTATION_ANCHOR ${name}`);
    const script = path.join(dir, `${name}.mjs`);
    fs.writeFileSync(script, original.replace(from, to));
    const r = spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', test], {
      env: { ...process.env, APP_PIN_SCRIPT: script }, encoding: 'utf8', timeout: 30000,
    });
    if (r.error || r.signal) throw Error(`INVALID_MUTATION_RUN ${name}: ${r.error || r.signal}`);
    const killed = r.status !== 0 && /(?:fail [1-9]|# fail [1-9])/.test(r.stdout);
    console.log(`${killed ? 'KILLED' : 'SURVIVED'} ${name} exit=${r.status}`);
    if (!killed) survivors++;
  }
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log(`mutations=${mutations.length} survivors=${survivors}`);
process.exitCode = survivors ? 1 : 0;
