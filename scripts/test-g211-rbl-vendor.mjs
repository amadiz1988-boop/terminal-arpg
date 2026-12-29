// G8L-211 B1: the vendored roBrowserLegacy screen pipeline (ops/ro-stack/dashboard/vendor/rbl/, made by scripts/gen-rbl-vendor.mjs from the pinned
// fixture). Three things are held here: (1) the generator is current, (2) the closure numbers B0 measured are pinned, and the upstream bodies are
// untouched (only import strings differ), (3) in a real browser the module graph loads, Legacy registers its 134 packet hooks and nothing throws.
// CI has no client assets, so this smoke never enters a map (that is B3). Every wait is a condition with an upper bound.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, relative, resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { EXPECTED, FIXTURE, HAND, HAND_STUBS, OUT, ROOTS, generate, run } from './gen-rbl-vendor.mjs';

const repo = join(import.meta.dirname, '..');
const HOOKS = 134 + 67 + 7; // G8L-211 H3: + ItemEngine()'s 67 hooks (Engine/MapEngine/Item.js:744-815), none shared with EntityEngine / SkillEngine;
// G8L-211 M1: + PetEngine()'s 7 (Engine/MapEngine/Pet.js:387-395)
const lf = text => text.replaceAll('\r\n', '\n');
const walk = (dir, base = dir) => readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(join(dir, e.name), base) : [relative(base, join(dir, e.name)).replaceAll('\\', '/')]));
// An import string is the only thing the generator may change: compare two texts with every quoted import specifier blanked.
const blankImports = text => text.replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"\n]+)\2/g, '$1$2$2');

void test('the generator is current: --check finds no stale or extra file', () => {
  const lines = [];
  assert.equal(run(['--check'], line => lines.push(line)), 0, lines.join('\n'));
  assert.match(lines.at(-1), /^rbl vendor check OK: 360 files/); // G8L-211 H3: +9 (Item.js, ItemObject.js, 7 shells); M1: +4 (Pet.js, 3 shells); H2: +1 (the granny-ro-js package)
});

// G8L-211 H3: the closure gains a root, Engine/MapEngine/Item.js (the floor item handlers): +2 files (Item.js, Renderer/ItemObject.js), +7 automatic UI shells.
// G8L-211 M1: and Engine/MapEngine/Pet.js (the pet handlers): +1 file, +3 automatic UI shells (PetEvolution, PetInformations, SlotMachine).
void test('the closure is the one B0 measured plus H3 and M1: 235 files, 71 shader modules, 52 shells (5 by hand, 47 automatic)', () => {
  // G8L-211 guild emblem: Engine/MapEngine/Guild.js became a hand shell (odin-rbl-env/Guild.js, requestGuildEmblem).
  // G8L-211 H2: granny-ro-js/wasm became a hand shell (odin-rbl-env/granny-ro-js-wasm.js) with the npm package file beside it.
  const { out, manifest } = generate();
  assert.deepEqual([manifest.files, manifest.rawModules, manifest.stubs, manifest.handStubs, manifest.autoStubs], [EXPECTED.files, EXPECTED.raw, EXPECTED.stubs, EXPECTED.handStubs, EXPECTED.autoStubs]);
  assert.equal(out.size, 235 + 71 + 52 + 1 + 1, 'files + raw modules + shells + the shell core + the granny-ro-js package');
  assert.deepEqual(manifest.stubList.filter(s => s.hand).map(s => s.rel.replace('__stubs__/', '')).sort(), Object.keys(HAND_STUBS).sort());
  assert.deepEqual(walk(OUT).sort(), [...out.keys()].sort(), 'the vendor directory holds exactly the generated files');
  for (const root of ROOTS) assert.ok(manifest.sources.includes(root), root);
  // The three hand shells are the files in odin-rbl-env/ (the core is copied as it is), the other shells name only what their importers asked for.
  for (const [name, file] of Object.entries(HAND_STUBS)) assert.ok(statSync(join(HAND, file)).isFile(), `${name} -> odin-rbl-env/${file}`);
  assert.equal(lf(readFileSync(join(OUT, '__stubs__/_stub.js'), 'utf8')), lf(readFileSync(join(HAND, '_stub.js'), 'utf8')));
  assert.equal(walk(HAND).length, 6);
});

void test('upstream bodies are untouched: every vendored file equals its pinned fixture file once import strings are blanked', () => {
  const { manifest } = generate();
  const changed = [];
  let compared = 0;
  for (const rel of manifest.sources.filter(r => /\.m?js$/.test(r))) {
    const upstream = lf(readFileSync(join(FIXTURE, rel), 'utf8'));
    const vendored = lf(readFileSync(join(OUT, rel), 'utf8'));
    compared++;
    if (blankImports(upstream) !== blankImports(vendored)) changed.push(rel);
  }
  assert.deepEqual(changed, []);
  assert.equal(compared, EXPECTED.files);
  // Shader modules: the vendored string is the fixture text (LF) and nothing else.
  for (const rel of manifest.sources.filter(r => !/\.m?js$/.test(r))) {
    const vendored = readFileSync(join(OUT, `${rel}.raw.js`), 'utf8');
    assert.equal(vendored, `export default ${JSON.stringify(lf(readFileSync(join(FIXTURE, rel), 'utf8')))};\n`, rel);
  }
});

void test('every import in the vendor tree resolves to a vendored file (no vite alias, no ?raw, no npm name is left)', () => {
  const files = new Set(walk(OUT));
  const bad = [];
  for (const rel of files) {
    if (!rel.endsWith('.js')) continue;
    const text = readFileSync(join(OUT, rel), 'utf8');
    for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"\n]+)\1/g)) {
      const spec = m[2];
      if (/^(https?:|node:|data:)/.test(spec) || /\s/.test(spec)) continue;
      const target = new URL(spec, `http://v/${rel}`).pathname.slice(1);
      if (!spec.startsWith('.') || spec.includes('?') || !files.has(target)) bad.push(`${rel}: ${spec}`);
    }
  }
  assert.deepEqual(bad.slice(0, 10), []);
});

// D31 (control 11/29): the dashboard's browser modules (ops/ro-stack/dashboard/) may import the vendor tree; the server may not, neither itself nor
// through anything it imports (a browser module, a script). Tools and tests under scripts/ load vendor files on purpose, each in its own process, so
// they are not roots here; a script the server imports is followed. The server-only modules in dashboard/ are roots too (inventory kind 伺服器專用).
// → [the chain of files from a server module to each vendor file it reaches]
const IMPORTS = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.[^'"\n]+)\1/g;
function serverReaches(read = path => readFileSync(join(repo, path), 'utf8')) {
  const serverOnly = new Set(JSON.parse(readFileSync(join(repo, 'tests/ops/dashboard-file-inventory.json'), 'utf8'))
    .filter(entry => entry.kind === '伺服器專用').map(entry => `ops/ro-stack/dashboard/${entry.path}`));
  const roots = walk(join(repo, 'ops/ro-stack')).map(rel => `ops/ro-stack/${rel}`)
    .filter(path => /\.m?js$/.test(path) && !/(?:^|\/)(?:node_modules|tests?|archive)\//.test(path) && (!path.startsWith('ops/ro-stack/dashboard/') || serverOnly.has(path)));
  const from = new Map(roots.map(path => [path, null])), hits = [];
  for (const path of from.keys()) { // a Map keeps going over what is added while it runs
    if (path.includes('/vendor/rbl/')) { const chain = []; for (let at = path; at; at = from.get(at)) chain.unshift(at); hits.push(chain.join(' > ')); continue; }
    for (const m of read(path).matchAll(IMPORTS)) {
      const target = relative(repo, resolve(repo, dirname(path), m[2])).replaceAll('\\', '/');
      if (!from.has(target) && existsSync(join(repo, target)) && statSync(join(repo, target)).isFile()) from.set(target, path);
    }
  }
  return { roots, hits };
}
void test('the vendor tree is browser-only: the server never loads it (import-time side effects, LESSONS 11/03 #529)', () => {
  const { roots, hits } = serverReaches();
  assert.ok(roots.length > 200 && roots.includes('ops/ro-stack/dashboard.mjs'), `nonvacuous: ${roots.length} server modules`);
  // One file is allowed: the emote table (numbers and words), used by the emote rules the server and the page share. It imports nothing and touches nothing.
  assert.deepEqual(hits, ['ops/ro-stack/command-gate.mjs > ops/ro-stack/dashboard/emotion-contract.mjs > ops/ro-stack/dashboard/vendor/rbl/DB/Emotions.js']);
  assert.doesNotMatch(readFileSync(join(OUT, 'DB/Emotions.js'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''), /\bimport\b|\b(?:window|document|self|globalThis|fetch|process|setTimeout|setInterval)\b/);
  // Caught: a direct import, and one through a browser module the server imports.
  for (const [path, line] of [['ops/ro-stack/command-gate.mjs', "import './dashboard/vendor/rbl/Audio/SoundManager.js';"], ['ops/ro-stack/dashboard/emotion-contract.mjs', "const x = await import('./vendor/rbl/Audio/SoundManager.js');"]])
    assert.equal(serverReaches(p => readFileSync(join(repo, p), 'utf8') + (p === path ? `\n${line}\n` : '')).hits.length, 2, path);
});

const LOADING_LIST = '/api/auction/assets/loading/loading-manifest.json';
const TYPES = { '.js': 'text/javascript', '.html': 'text/html' };
const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
try {
  const [{ default: EntityEngine }, { default: SkillEngine }, { default: ItemEngine }, { default: PetEngine }, { hooks }] = await Promise.all([
    import('/Engine/MapEngine/Entity.js'), import('/Engine/MapEngine/Skill.js'), import('/Engine/MapEngine/Item.js'), import('/Engine/MapEngine/Pet.js'),
    import('/__stubs__/Network/NetworkManager.js')]);
  await Promise.all(['/Renderer/MapRenderer.js', '/Renderer/EntityManager.js', '/Renderer/EffectManager.js', '/Renderer/Effects/Damage.js',
    '/Audio/SoundManager.js', '/Renderer/Entity/Entity.js', '/Core/ThreadEventHandler.js'].map(url => import(url)));
  const before = hooks.size;
  EntityEngine();
  SkillEngine();
  ItemEngine();
  PetEngine();
  window.__smoke = { before, hooks: hooks.size, functions: [...hooks.values()].every(f => typeof f === 'function') };
} catch (error) { window.__smoke = { error: String(error?.stack ?? error) }; }
</script>`;

void test('browser smoke: the module graph loads, Legacy registers its packet hooks, no page error (no assets, no map)', { timeout: 120000 }, async () => {
  const server = createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (url === '/') { res.writeHead(200, { 'content-type': TYPES['.html'] }); res.end(PAGE); return; }
    const file = join(OUT, url);
    if (url === LOADING_LIST) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('[]'); return; } // the loading pictures' list, asked for at import (odin-rbl-env/Background.js); empty: no assets here
    if (!file.startsWith(OUT) || !/\.js$/.test(file)) { res.writeHead(404); res.end(); return; }
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES['.js'] }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const errors = [], missing = [], loaded = new Set();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
    page.on('response', response => { const path = new URL(response.url()).pathname; if (response.status() === 200) loaded.add(path.slice(1)); else missing.push(`${response.status()} ${path}`); });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const smoke = await (await page.waitForFunction(() => window.__smoke, null, { timeout: 60000 })).jsonValue();
    assert.equal(smoke.error, undefined, smoke.error);
    assert.deepEqual(errors, []);
    assert.deepEqual(missing, []);
    assert.equal(smoke.before, 0, 'importing the graph registers nothing; the engines do');
    assert.equal(smoke.hooks, HOOKS, 'EntityEngine(), SkillEngine(), ItemEngine() and PetEngine() register Legacy\'s own packet handlers');
    assert.equal(smoke.functions, true);
    const { manifest } = generate();
    const graph = [...loaded].filter(path => path.endsWith('.js'));
    assert.ok(graph.length >= 300, `the static module graph is loaded: ${graph.length} modules`);
    const vendored = new Set(walk(OUT));
    for (const path of graph) assert.ok(vendored.has(path), `${path} is a vendored file`);
    const notRequested = manifest.sources.filter(rel => !graph.includes(/\.m?js$/.test(rel) ? rel : `${rel}.raw.js`));
    // Three closure files are not in the static graph: AIDriver and wasmoon load lazily from DB.init / the Lua path (not run, B0 §1.2); Player.js is only a JSDoc typedef import.
    assert.deepEqual(notRequested, ['Core/AIDriver.js', 'Renderer/Entity/Player.js', 'Vendors/wasmoon-lua5.1.js'], 'every other closure file was requested');
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
