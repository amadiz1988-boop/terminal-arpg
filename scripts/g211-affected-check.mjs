#!/usr/bin/env node
// G8L-211 pre-push "test where you touched" local check (npm run g211:affected).
// Catches in minutes what CI catches after ~1.5 h: mutation anchors that no longer exist, new files over the 800-line budget,
// stale dashboard static files / service media manifest, and the tests that literally mention a file you changed.
//   node scripts/g211-affected-check.mjs [--base origin/main] [--repo <dir>] [--jobs N] [--budget-sec 600] [--test-timeout-sec 120]
//        [--max-tests 20] [--verbose] [--run-mutations] [--strict-unique] [--with-browser] [--no-related] [--static-only]
// Ends with one line: AFFECTED_CHECK PASS|FAIL failures=[...]; exit 0/1.
import { execFileSync, spawn } from 'node:child_process';
import { cpus } from 'node:os';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CODE_EXT = new Set(['.mjs', '.cjs', '.js', '.jsx', '.ts', '.tsx']);
const TEST_DIRS = ['scripts/', 'tests/', 'ops/ro-stack/tests/'];
const EDIT_PROPS = new Set(['edits', 'replacements', 'patches', 'subs']);
// A test that needs a rathena/Native checkout or production credentials cannot run on a worker machine.
const NEEDS_ENV = [/\b(NATIVE_REPO|G108_NATIVE_ROOT|GHOST_ISLAND_NATIVE_ROOT|STANDBY_NATIVE_ROOT|RO_RATHENA_ROOT|CARD_SYNTHESIS_NATIVE_ROOT|WORLD_TREE_NATIVE_ROOT)\b/,
  /\b(RO_DB_PASSWORD|PROJECT_SCHEMA_TEST_DB_PASSWORD|WEB_HOT_PATH_DIAGNOSTIC_TOKEN|SYNTHETIC_SUPPORT_ADMIN_TOKEN)\b/];

const norm = (p) => p.replaceAll('\\', '/');
const isTestName = (p) => /(^|\/)test-[^/]*\.m?js$/.test(p) || /\.test\.[mc]?[jt]sx?$/.test(p) || isMutationName(p);
const isMutationName = (p) => /(mutation|mutant)s?[^/]*\.m?js$/i.test(path.posix.basename(p)) && TEST_DIRS.some((d) => p.startsWith(d)) && !p.includes('/lib/') && !p.includes('/archive/'); // archive/ = retired tests (e.g. #708 self-written Odin path): their products are gone, never checked or run

export function parseArgs(argv) {
  const o = { base: 'origin/main', repo: process.cwd(), jobs: Math.max(2, Math.min(6, Math.floor(cpus().length / 2))), budgetSec: 600,
    testTimeoutSec: 120, maxTests: 20, runMutations: false, strictUnique: false, verbose: false, withBrowser: false, related: true, staticOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => argv[++i];
    if (a === '--base') o.base = v(); else if (a === '--repo') o.repo = path.resolve(v());
    else if (a === '--jobs') o.jobs = Number(v()); else if (a === '--budget-sec') o.budgetSec = Number(v());
    else if (a === '--test-timeout-sec') o.testTimeoutSec = Number(v()); else if (a === '--max-tests') o.maxTests = Number(v());
    else if (a === '--run-mutations') o.runMutations = true; else if (a === '--with-browser') o.withBrowser = true;
    else if (a === '--verbose') o.verbose = true; else if (a === '--strict-unique') o.strictUnique = true; else if (a === '--no-related') o.related = false; else if (a === '--static-only') o.staticOnly = true;
    else throw new Error(`unknown argument ${a}`);
  }
  return o;
}

const git = (repo, args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean).map(norm);

// origin/main...HEAD plus uncommitted (staged, unstaged, untracked). Deleted files are not "touched products".
export function changedFiles(repo, base) {
  const out = new Set();
  for (const args of [['diff', '--name-only', '--diff-filter=ACMR', `${base}...HEAD`], ['diff', '--name-only', '--diff-filter=ACMR', 'HEAD'],
    ['ls-files', '--others', '--exclude-standard']]) for (const f of lines(git(repo, args))) out.add(f);
  return [...out].sort();
}

// ---- mutation anchors: fold the string literals of a mutation table with the TypeScript AST (no execution of the test) ----
export function makeFolder(ts, sf) {
  const decls = new Map();
  (function scan(n) {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) decls.set(n.name.text, n.initializer);
    if (ts.isFunctionDeclaration(n) && n.name && n.body?.statements.length === 1 && ts.isReturnStatement(n.body.statements[0])) decls.set(n.name.text, { fn: n });
    ts.forEachChild(n, scan);
  })(sf);
  const fold = (n, env = new Map(), depth = 0) => {
    if (!n || depth > 12) return undefined;
    if (ts.isStringLiteralLike(n)) return n.text;
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n)) return fold(n.expression, env, depth + 1);
    if (ts.isTemplateExpression(n)) {
      let s = n.head.text;
      for (const sp of n.templateSpans) { const v = fold(sp.expression, env, depth + 1); if (typeof v !== 'string') return undefined; s += v + sp.literal.text; }
      return s;
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const a = fold(n.left, env, depth + 1), b = fold(n.right, env, depth + 1);
      return typeof a === 'string' && typeof b === 'string' ? a + b : undefined;
    }
    if (ts.isIdentifier(n)) { if (env.has(n.text)) return env.get(n.text); const d = decls.get(n.text); return d && !d.fn ? fold(d, new Map(), depth + 1) : undefined; }
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) {
      const key = ts.isPropertyAccessExpression(n) ? n.name.text : fold(n.argumentExpression, env, depth + 1);
      let obj = ts.isIdentifier(n.expression) ? decls.get(n.expression.text) : undefined;
      if (obj && ts.isAsExpression(obj)) obj = obj.expression;
      if (obj && ts.isCallExpression(obj) && obj.arguments.length === 1) obj = obj.arguments[0]; // Object.freeze({...})
      if (obj && ts.isObjectLiteralExpression(obj)) {
        const p = obj.properties.find((x) => ts.isPropertyAssignment(x) && (x.name.text ?? '') === key);
        return p ? fold(p.initializer, new Map(), depth + 1) : undefined;
      }
      return undefined;
    }
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const d = decls.get(n.expression.text);
      const fn = d?.fn ?? (d && (ts.isArrowFunction(d) || ts.isFunctionExpression(d)) ? d : null);
      if (!fn) return undefined;
      const body = fn.body && ts.isBlock(fn.body) ? fn.body.statements[0]?.expression : fn.body;
      const args = n.arguments.map((a) => fold(a, env, depth + 1)), inner = new Map();
      fn.parameters.forEach((p, i) => { if (ts.isIdentifier(p.name) && typeof args[i] === 'string') inner.set(p.name.text, args[i]); });
      return fold(body, inner, depth + 1);
    }
    return undefined;
  };
  return fold;
}

const CODE_LIKE = /[(){}\[\];=<>'"`]|\w\.\w|\|\||&&/;
// a file name used as a path segment or a quoted string ('damage-fx-gl.mjs', `${D}app.js`), not the tail of a longer name
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nameRe = (base) => new RegExp(String.raw`(^|[\s'"` + '`' + String.raw`/])` + escapeRe(base) + String.raw`(?![\w.-])`);
const bareTag = (s) => /^[\w.-]{1,10}$/.test(s);
// -> [{ anchor, fileKeys: string[]|null }] ; fileKeys null = the row does not say which file (use every file the test names)
export function extractAnchors(ts, text, isFile = () => false) {
  const sf = ts.createSourceFile('m.mjs', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const fold = makeFolder(ts, sf), found = [], seen = new Set(), literals = new Set();
  const push = (anchor, fileKeys, node) => {
    const key = `${node.pos}:${anchor}`;
    // prose such as a test-name filter ("map switch releases") is not a code anchor; real anchors carry code punctuation
    if (seen.has(key) || typeof anchor !== 'string' || anchor.length < 4 || !CODE_LIKE.test(anchor)) return;
    seen.add(key); found.push({ anchor, fileKeys });
  };
  const fileOfEnclosing = (node) => {
    for (let p = node.parent; p; p = p.parent) {
      if (!ts.isObjectLiteralExpression(p)) continue;
      const prop = p.properties.find((x) => ts.isPropertyAssignment(x) && x.name.text === 'file');
      if (prop) { const v = fold(prop.initializer); return typeof v === 'string' ? [v] : null; }
    }
    return null;
  };
  const inEditProp = (node) => { for (let p = node.parent; p; p = p.parent) if (ts.isPropertyAssignment(p) && EDIT_PROPS.has(p.name.text)) return true; return false; };
  (function visit(n) {
    if (ts.isStringLiteralLike(n)) literals.add(n.text);
    if (ts.isArrayLiteralExpression(n)) {
      const strs = n.elements.map((e) => fold(e));
      if (n.elements.length === 2 && typeof strs[0] === 'string' && typeof strs[1] === 'string' && inEditProp(n)) push(strs[0], fileOfEnclosing(n), n);
      else if (n.elements.length >= 4 && ts.isArrayLiteralExpression(n.parent) && typeof strs[0] === 'string' && !isFile(strs[0])) {
        // row: [name, file, (suite tag)?, anchor, replacement, ...]
        let i = strs.findIndex((s, k) => k >= 1 && typeof s === 'string' && isFile(s));
        let keys = i >= 0 ? [strs[i]] : null;
        if (i < 0 && typeof strs[1] === 'string' && bareTag(strs[1])) { i = 1; keys = null; }
        if (i >= 0) {
          let j = i + 1;
          while (j < strs.length - 2 && typeof strs[j] === 'string' && bareTag(strs[j]) && !/[(){}\s=;]/.test(strs[j])) j++;
          if (typeof strs[j] === 'string' && typeof strs[j + 1] === 'string') push(strs[j], keys, n);
        }
      }
    }
    ts.forEachChild(n, visit);
  })(sf);
  return { anchors: found, fileLiterals: [...literals].filter((s) => isFile(s)) };
}

const countOf = (hay, needle) => { let c = 0, i = 0; while ((i = hay.indexOf(needle, i)) >= 0) { c++; i += needle.length; } return c; };

// Returns drifted anchors: the anchor text does not occur exactly once in any file it may apply to.
export function checkAnchors({ ts, testText, tracked, readTracked, onlyFiles = null, strictUnique = false }) {
  const byBase = new Map();
  for (const f of tracked) { const b = path.posix.basename(f); (byBase.get(b) ?? byBase.set(b, []).get(b)).push(f); }
  const resolve = (key) => { const k = norm(key); if (tracked.has(k)) return [k]; const t = [...tracked].filter((f) => f.endsWith('/' + k)); return t.length ? t : (byBase.get(path.posix.basename(k)) ?? []).filter((f) => k.endsWith(path.posix.basename(k))); };
  const isFile = (s) => s.length < 200 && !s.includes('\n') && resolve(s).length > 0 && /\.[a-z0-9]+$/i.test(s);
  const { anchors, fileLiterals } = extractAnchors(ts, testText, isFile);
  const union = [...new Set(fileLiterals.flatMap(resolve))];
  const drift = [];
  for (const { anchor, fileKeys } of anchors) {
    let cands = fileKeys ? [...new Set(fileKeys.flatMap(resolve))] : union;
    if (!cands.length) cands = union;
    if (!cands.length) continue;
    if (onlyFiles && !cands.some((f) => onlyFiles.has(f))) continue;
    const counts = cands.map((f) => countOf(readTracked(f), anchor));
    if (!counts.includes(1) && (strictUnique || Math.max(...counts) === 0)) drift.push({ anchor, files: cands, found: Math.max(...counts) });
  }
  return { total: anchors.length, drift };
}

// ---- running things ----
function runCmd(cmd, args, { cwd, timeoutMs, env }) {
  return new Promise((resolveRun) => {
    const t0 = Date.now(); let out = '', done = false;
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const finish = (code, note = '') => { if (done) return; done = true; clearTimeout(timer); resolveRun({ code, out: out + note, ms: Date.now() - t0 }); };
    const timer = setTimeout(() => {
      if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); else child.kill('SIGKILL');
      finish(124, `\nTIMEOUT after ${Math.round(timeoutMs / 1000)}s`);
    }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; if (out.length > 400000) out = out.slice(-200000); });
    child.stderr.on('data', (d) => { out += d; if (out.length > 400000) out = out.slice(-200000); });
    child.on('error', (e) => finish(127, String(e)));
    child.on('close', (code) => finish(code ?? 1));
  });
}

async function pool(items, jobs, worker) {
  let next = 0; const results = [];
  await Promise.all(Array.from({ length: Math.min(jobs, items.length) }, async () => { while (next < items.length) { const i = next++; results[i] = await worker(items[i]); } }));
  return results;
}

const tail = (s, n = 14) => s.trimEnd().split('\n').slice(-n).join('\n');

export async function main(argv = process.argv.slice(2)) {
  const o = parseArgs(argv), repo = o.repo, t0 = Date.now(), failures = [], notes = [];
  const log = (s) => console.log(s);
  let changed;
  try { changed = changedFiles(repo, o.base); } catch (e) { log(`cannot diff against ${o.base}: ${e.message.split('\n')[0]}`); log('AFFECTED_CHECK FAIL failures=[diff]'); return 1; }
  const changedSet = new Set(changed);
  const tracked = new Set(lines(git(repo, ['ls-files', '--cached', '--others', '--exclude-standard'])));
  const textCache = new Map();
  const read = (f) => { if (!textCache.has(f)) textCache.set(f, existsSync(path.join(repo, f)) ? readFileSync(path.join(repo, f), 'utf8').replaceAll('\r\n', '\n') : ''); return textCache.get(f); };
  log(`AFFECTED_CHECK repo=${repo} base=${o.base} changed=${changed.length}`);
  const code = changed.filter((f) => CODE_EXT.has(path.posix.extname(f)) && !isTestName(f));
  const changedTests = changed.filter((f) => isTestName(f) && CODE_EXT.has(path.posix.extname(f)));

  // 1. cheap checks, always (the same scripts the CI fast job runs)
  const node = process.execPath, cheap = [
    ['structure-budget', ['scripts/check-structure-budget.mjs']],
    ['flow-registry', ['scripts/check-flow-registry.mjs']], // push-sweep V8: the P-GUARD flow registry must be green before a push (CI runs it too; on main it had been red unnoticed)
    ['dashboard-static-files', ['scripts/generate-dashboard-static-files.mjs', '--check']],
    ['service-media-manifest', ['scripts/build-service-media-manifest.mjs', '--check']],
    ['ci-change-classifier', ['scripts/ci-change-classifier.mjs', '--base', o.base]],
  ].filter(([, a]) => existsSync(path.join(repo, a[0])));
  const jobs = [];
  jobs.push(pool(cheap, o.jobs, async ([name, args]) => {
    const r = await runCmd(node, args, { cwd: repo, timeoutMs: 120000 });
    log(`[${r.code === 0 ? 'PASS' : 'FAIL'}] ${name} (${(r.ms / 1000).toFixed(1)}s)${name === 'ci-change-classifier' ? ' ' + r.out.split('\n')[0] : ''}`);
    if (r.code !== 0) { failures.push(name); log(tail(r.out)); }
  }));

  // 2. which tests mention the changed files
  const testFiles = [...tracked].filter((f) => TEST_DIRS.some((d) => f.startsWith(d)) && isTestName(f) && CODE_EXT.has(path.posix.extname(f)));
  const refs = new Map(); // test -> {tier, files:Set}
  const genericBase = new Set();
  for (const p of code) {
    const re = nameRe(path.posix.basename(p));
    if (testFiles.filter((t) => re.test(read(t))).length > 30) genericBase.add(path.posix.basename(p));
  }
  const importRe = /(?:from|import\s*\(|require\s*\(|import)\s*['"](\.[^'"]+)['"]/g;
  for (const t of testFiles) {
    const text = read(t), dir = path.posix.dirname(t), imports = new Set();
    for (const m of text.matchAll(importRe)) imports.add(path.posix.normalize(path.posix.join(dir, m[1])));
    for (const p of code) {
      if (t === p) continue;
      const base = path.posix.basename(p);
      let tier = 0;
      if (text.includes(p) || imports.has(p)) tier = 1;
      else if (nameRe(base).test(text)) tier = 2;
      if (tier === 2 && !isMutationName(t) && genericBase.has(base)) continue; // 'app.js' is named by hundreds of tests: only a path/import counts
      if (tier) { const r = refs.get(t) ?? { tier: 9, files: new Set() }; r.tier = Math.min(r.tier, tier); r.files.add(p); refs.set(t, r); }
    }
  }
  for (const t of changedTests) if (!refs.has(t)) refs.set(t, { tier: 0, files: new Set() });
  for (const t of changedTests) refs.get(t).tier = 0;

  // 3. mutation tests: anchors still unique? (static, no mutant is run)
  const ts = (await import(pathToFileURL(path.join(repo, 'node_modules/typescript/lib/typescript.js')).href).catch(() => import('typescript'))).default;
  const mutTests = [...refs.keys()].filter(isMutationName);
  let anchorTotal = 0;
  for (const t of mutTests) {
    const own = changedSet.has(t);
    const { total, drift } = checkAnchors({ ts, testText: read(t), tracked, readTracked: read, onlyFiles: own ? null : new Set(code), strictUnique: o.strictUnique });
    anchorTotal += total;
    if (!drift.length) { log(`[PASS] anchors ${t} (${total} anchors)`); continue; }
    failures.push(`anchor-drift:${path.posix.basename(t)}`);
    log(`[FAIL] anchor drift ${t}: ${drift.length}/${total} anchor(s) no longer occur in the product file`);
    for (const d of drift.slice(0, 8)) log(`    ${d.found === 0 ? 'GONE' : 'AMBIGUOUS x' + d.found}  ${JSON.stringify(d.anchor.slice(0, 70))}  in ${d.files.map((f) => path.posix.basename(f)).join(',')}`);
    if (drift.length > 8) log(`    ... ${drift.length - 8} more`);
  }

  // 4. runnable tests
  const skipped = [];
  const runnable = [...refs.entries()].filter(([t]) => o.runMutations || !isMutationName(t));
  // closest first: a path/import hit, then the test whose own name shares words with the changed file (damage-fx-view <-> test-g211-damage-view)
  const words = (f) => new Set(path.posix.basename(f).replace(/\.[^.]*$/, '').split(/[^a-z0-9]+/i).filter((w) => w.length > 2 && !/^(test|g211|mjs|the|app|odin)$/i.test(w)).map((w) => w.toLowerCase()));
  const nameScore = (t, r) => Math.max(0, ...[...r.files].map((f) => { const a = words(f); return [...words(t)].filter((w) => a.has(w)).length; }));
  runnable.sort(([a, x], [b, y]) => x.tier - y.tier || nameScore(b, y) - nameScore(a, x) || y.files.size - x.files.size || a.localeCompare(b));
  const mjs = [], vit = [];
  for (const [t] of runnable) {
    const text = read(t);
    if (NEEDS_ENV.some((re) => re.test(text) && !process.env[(text.match(re) ?? [])[0]])) { skipped.push([t, 'needs rathena/Native checkout or prod credentials']); continue; }
    if (!o.withBrowser && /\b(puppeteer|playwright|chrome(-|\.exe)|--remote-debugging)/i.test(text)) { skipped.push([t, 'needs a real browser (--with-browser)']); continue; }
    if (/Usage: /.test(text) && /process\.argv/.test(text)) { skipped.push([t, 'a CLI harness, not a self-running test']); continue; }
    if (/(powershell(\.exe)?|ps51)/i.test(text)) { skipped.push([t, 'spawns Windows PowerShell 5.1 (machine dependent)']); continue; }
    if (/\.test\.[mc]?[jt]sx?$/.test(t)) { if (refs.get(t).tier <= 1) vit.push(t); else skipped.push([t, 'vitest file named only by basename (vitest related covers imports)']); } else mjs.push(t);
  }
  const cap = o.maxTests;
  for (const t of mjs.splice(cap)) skipped.push([t, `over --max-tests ${cap}`]);
  for (const t of vit.splice(12)) skipped.push([t, 'over 12 vitest files']);
  const ran = { n: 0 }, vitRan = { n: 0 };
  const deadline = t0 + o.budgetSec * 1000;
  if (!o.staticOnly) {
    const results = await pool(mjs, o.jobs, async (t) => {
      if (Date.now() > deadline) { skipped.push([t, `over --budget-sec ${o.budgetSec}`]); return null; }
      ran.n++;
      const r = await runCmd(node, [t], { cwd: repo, timeoutMs: Math.min(o.testTimeoutSec * 1000, Math.max(5000, deadline - Date.now())) });
      log(`[${r.code === 0 ? 'PASS' : 'FAIL'}] ${t} (${(r.ms / 1000).toFixed(1)}s)`);
      if (r.code !== 0) { failures.push(t); log(tail(r.out)); }
      return r;
    });
    void results;
    const vitestBin = path.join(repo, 'node_modules/vitest/vitest.mjs');
    const vitJobs = [];
    const player = vit.filter((f) => f.startsWith('ops/ro-stack/tests/player-tooling/')), root = vit.filter((f) => !player.includes(f));
    if (root.length) vitJobs.push(['vitest ' + root.length + ' file(s)', [vitestBin, 'run', ...root]]);
    if (player.length) vitJobs.push(['vitest player-tooling ' + player.length + ' file(s)', [vitestBin, 'run', '--config', 'ops/ro-stack/tests/player-tooling/vitest.config.mjs', ...player]]);
    // vitest's own module-graph selection for everything that imports a changed source file (the upstream "affected" mechanism)
    const relatedSrc = code.filter((f) => !f.startsWith('scripts/'));
    if (o.related && relatedSrc.length && relatedSrc.length <= 60 && existsSync(vitestBin)) vitJobs.push([`vitest related ${relatedSrc.length} file(s)`, [vitestBin, 'related', '--run', '--passWithNoTests', ...relatedSrc]]);
    await pool(vitJobs, 1, async ([name, args]) => {
      vitRan.n++;
      const r = await runCmd(node, args, { cwd: repo, timeoutMs: Math.max(30000, Math.min(o.testTimeoutSec * 2000, deadline - Date.now())) });
      log(`[${r.code === 0 ? 'PASS' : 'FAIL'}] ${name} (${(r.ms / 1000).toFixed(1)}s)`);
      if (r.code !== 0) { failures.push(name); log(tail(r.out, 25)); }
    });
  }
  await Promise.all(jobs);
  if (changedTests.some(isMutationName) && !o.runMutations) notes.push('changed mutation tests were statically anchor-checked only; add --run-mutations to run them');
  const byWhy = new Map();
  for (const [t, why] of skipped) (byWhy.get(why) ?? byWhy.set(why, []).get(why)).push(t);
  for (const [why, ts2] of byWhy) log(`[SKIP] ${ts2.length} test(s): ${why}${o.verbose ? '' : ' e.g. ' + ts2.slice(0, 3).join(', ')}`);
  if (o.verbose) for (const [t, why] of skipped) log(`    skipped ${t}: ${why}`);
  for (const n of notes) log(`NOTE ${n}`);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  log(`summary: changed=${changed.length} code=${code.length} tests-run=${ran.n}+${vitRan.n}vitest-jobs mutation-tests-checked=${mutTests.length} anchors=${anchorTotal} skipped=${skipped.length} time=${secs}s`);
  log(`AFFECTED_CHECK ${failures.length ? 'FAIL' : 'PASS'} failures=${JSON.stringify(failures)}`);
  return failures.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().then((c) => { process.exitCode = c; }, (e) => { console.error(e); console.log('AFFECTED_CHECK FAIL failures=["internal-error"]'); process.exitCode = 1; });
