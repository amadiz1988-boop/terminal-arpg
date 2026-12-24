// Bounded in-process loader mutations: never rewrite shared worktree sources.
import {registerHooks, syncBuiltinESMExports} from 'node:module';
import fs, {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const here = new URL('./', import.meta.url), root = new URL('../ops/ro-stack/dashboard/', here);
const files = ['refine-session.mjs', 'card-synthesis-session.mjs', 'merchant-ui.mjs', 'kafra-ui.mjs', 'world-tree/core.mjs'];
const chosen = process.env.G211_SERVICE_MUTATION;
if (chosen) {
  const mutation = JSON.parse(chosen);
  const target = new URL(mutation.file, root).href;
  const mutateSource = source => {
    const starts = []; let from = 0, at;
    while ((at = source.indexOf(mutation.before, from)) !== -1) { starts.push(at); from = at + mutation.before.length; }
    if (starts.length !== mutation.count) throw Error(`MUTATION_TARGET_CHANGED ${mutation.name}: ${starts.length}`);
    const position = starts[mutation.index ?? 0];
    return source.slice(0, position) + mutation.after + source.slice(position + mutation.before.length);
  };
  registerHooks({load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (url !== target) return result;
    const source = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString('utf8');
    return {...result, source: mutateSource(source)};
  }});
  // The UI tests execute the real callback via VM; mutate those read bytes only
  // inside this child, just like the module loader, never the shared source file.
  const originalRead = fs.readFileSync;
  fs.readFileSync = (path, ...args) => {
    const value = originalRead(path, ...args);
    if (!(path instanceof URL) || path.href !== target) return value;
    const changed = mutateSource(typeof value === 'string' ? value : value.toString('utf8'));
    return typeof value === 'string' ? changed : Buffer.from(changed);
  };
  syncBuiltinESMExports();
} else {
  const out = process.argv[2]; if (!out) throw Error('evidence directory argument required');
  mkdirSync(out, {recursive: true});
  const mutations = [];
  const add = (file, name, before, after, index = 0) => {
    const source = readFileSync(new URL(file, root), 'utf8'), count = source.split(before).length - 1;
    if (!count || index >= count) throw Error(`missing mutation target ${name}`);
    mutations.push({file, name: `${file.replaceAll('/', '-')}-${name}`, before, after, index, count});
  };
  for (const file of files) {
    add(file, 'deadline-bypass', "=== 'GET') {", "=== 'NO_READ_DEADLINE') {");
    add(file, 'timeout-english-leak', "error.message = '讀取逾時，請手動重新讀取'", "error.message = 'READ_TIMEOUT'");
    add(file, 'http-status-lost', '{status: response.status}', '{status: 0}');
    const signal = ', {signal: this.waitAbort.signal}', source = readFileSync(new URL(file, root), 'utf8');
    const count = source.split(signal).length - 1;
    for (let index = 0; index < count; index++) add(file, `scope-signal-${index + 1}`, signal, '', index);
  }
  add('kafra-ui.mjs', 'submit-automatic-timeout-fallback', "else this.emit('UNCERTAIN', error.message);", "else { await this.readback(); this.emit('UNCERTAIN', error.message); }");
  add('kafra-ui.mjs', 'check-automatic-timeout-fallback', "if (!['READ_TIMEOUT', 'REQUEST_TIMEOUT', 'CANCELLED'].includes(error.code)) await this.readback().catch(() => {});", 'await this.readback().catch(() => {});');
  add('merchant-ui.mjs', 'legacy-json-envelope-lost', 'response.json().catch(() => ({}))', 'response.json()', 0);
  add('refine-frozen-ui.mjs', 'preflight-native-rejection-label', "notice.textContent=state==='REJECTED'||state==='CLOSED'?said(detail):", "notice.textContent=state==='REJECTED'||state==='CLOSED'?`精煉遭拒絕：${said(detail)}`:");
  add('world-tree/ui.mjs', 'preflight-native-rejection-label', "detail === '讀取逾時，請手動重新讀取'", 'false');
  const rows = [];
  for (const mutation of mutations) {
    const memory = spawnSync('powershell.exe', ['-NoProfile', '-Command', '(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory'], {encoding: 'utf8', timeout: 15000, windowsHide: true});
    const freeGiB = Number(memory.stdout.trim()) / 1024 / 1024;
    if (memory.status !== 0 || !Number.isFinite(freeGiB) || freeGiB < 4) throw Error(`STOP low/unknown RAM: ${freeGiB} GiB`);
    const start = performance.now();
    const run = spawnSync(process.execPath, ['--max-old-space-size=2048', '--import', import.meta.url, '--test', '--test-timeout=120000', fileURLToPath(new URL('test-g211-fix7-service-get.mjs', here)), fileURLToPath(new URL('test-g211-fix7-service-read-ui.mjs', here))], {
      env: {...process.env, G211_SERVICE_MUTATION: JSON.stringify(mutation)}, encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024, windowsHide: true,
    });
    const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
    writeFileSync(`${out}/${mutation.name}.txt`, output);
    const killed = run.status === 1 && !run.signal && !run.error && /AssertionError|ERR_ASSERTION/.test(output) && !/MUTATION_TARGET_CHANGED|cancelledByParent/.test(output);
    rows.push({name: mutation.name, killed, status: run.status, signal: run.signal, durationMs: Math.round(performance.now() - start), freeGiB: Math.round(freeGiB * 100) / 100});
    console.log(`${killed ? 'KILLED_ASSERTION' : 'INVALID_OR_SURVIVED'} ${mutation.name}`);
    writeFileSync(`${out}/summary.json`, JSON.stringify({total: mutations.length, tested: rows.length, killed: rows.filter(row => row.killed).length, rows}, null, 2));
    if (!killed) process.exitCode = 1;
  }
}
