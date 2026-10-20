// G8L-211 TT: A4 through the P-GUARD page fixture (scripts/g211-page-fixture.mjs, scenario `command`): the REAL dashboard page, one
// command press, the result pushed on the state stream, then 5 virtual seconds. The page runs in a child process (scripts/g211-tt/
// run-command-page.mjs: the fixture's module scripts need --experimental-vm-modules). A bad page for a self test is the real source
// with one text changed IN MEMORY (`pageFiles`: { repo-relative file -> source => changed source }); no repo file is touched.
// A page that did not load (a script failed, a module was skipped) or that never received the frame cannot vouch for "0 reads":
// that is a FIXTURE_ERROR thrown to the caller, never a pass.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readRepo } from './dashboard-slice.mjs';

const CHILD = fileURLToPath(new URL('../../g211-tt/run-command-page.mjs', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const TAG = '@@TT@@ ';

export async function runCommandPage({ path, body, view, views = null, pageFiles = {}, timeoutMs = 120000 }) {
  const files = Object.fromEntries(Object.entries(pageFiles).map(([rel, edit]) => [rel, edit(readRepo(rel))]));
  const input = JSON.stringify({ files, command: { path, body, views: views ?? [view] } });
  const out = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--max-old-space-size=2048', '--experimental-vm-modules', '--no-warnings', CHILD], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`FIXTURE_ERROR:page fixture did not finish in ${timeoutMs} ms`)); }, timeoutMs);
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    child.stdin.end(input);
  });
  const line = out.stdout.split('\n').find(entry => entry.startsWith(TAG));
  if (!line) throw new Error(`FIXTURE_ERROR:page fixture exited ${out.code} without a result: ${(out.stderr || out.stdout).slice(0, 400)}`);
  const result = JSON.parse(line.slice(TAG.length));
  if (result.failed.length || result.skipped.length) throw new Error(`FIXTURE_ERROR:the page did not load: ${[...result.failed.map(item => `failed ${item.rel}`), ...result.skipped.map(item => `skipped ${item.rel}`)].slice(0, 4).join(', ')}`);
  if (!result.a4) throw new Error('FIXTURE_ERROR:no a4 section in the fixture result');
  if (result.a4.streams < 1) throw new Error('FIXTURE_ERROR:the result frame reached no open state stream');
  return { ...result.a4, violations: result.violations, errors: result.errors };
}
