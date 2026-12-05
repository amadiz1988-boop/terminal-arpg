#!/usr/bin/env node
// G8L-211 B1: the Odin eye's screen pipeline is roBrowserLegacy's own (plan B, B0 probe REPORT §1.1). This generator copies the import closure of the
// pipeline roots from the pinned fixture scripts/fixtures/rbl-entity-00018f7/ (verbatim upstream files, SOURCE.json pins every git blob) into
// ops/ro-stack/dashboard/vendor/rbl/. Function bodies are never touched; only import strings change:
//   V1  a vite alias (Core/ Renderer/ ...) becomes a relative path, so native ES modules and module workers load it without an import map or bundler;
//   V1b `X?raw` becomes `X.raw.js` (a generated `export default "<text>"` module, the vite ?raw replacement);
//   V1c an environment-boundary module (UI/ Network/ Engine/ Controls/ Plugins/ App/, npm packages, ?url) becomes a shell under __stubs__/:
//       hand shells live in ops/ro-stack/dashboard/odin-rbl-env/, every other boundary import gets an automatic no-op shell (_stub.js).
// The vendor tree has import-time side effects (Renderer.js creates a canvas): load it in a browser only, never import it from node.
//   node scripts/gen-rbl-vendor.mjs [--check]                  compare every output byte (default, read-only)
//   node scripts/gen-rbl-vendor.mjs --write                    regenerate ops/ro-stack/dashboard/vendor/rbl/
//   node scripts/gen-rbl-vendor.mjs --manifest                 print the closure manifest (file count, stub list) as JSON
//   node scripts/gen-rbl-vendor.mjs --sync-fixture <legacy-git-repo>   (re)build the fixture from the pinned upstream commit (git blobs, byte exact)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = resolve(import.meta.dirname, '..');
export const FIXTURE = join(repo, 'scripts/fixtures/rbl-entity-00018f7');
export const OUT = join(repo, 'ops/ro-stack/dashboard/vendor/rbl');
export const HAND = join(repo, 'ops/ro-stack/dashboard/odin-rbl-env');
export const COMMIT = '00018f7458da9a43a2cfddd47c85891bcf3537c3';
export const gitBlobId = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

export const ROOTS = Object.freeze(['Renderer/MapRenderer.js', 'Renderer/EntityManager.js', 'Renderer/EffectManager.js', 'Renderer/Effects/Damage.js',
  'Audio/SoundManager.js', 'Renderer/Entity/Entity.js', 'Engine/MapEngine/Entity.js', 'Engine/MapEngine/Skill.js', 'Core/ThreadEventHandler.js',
  'Engine/MapEngine/Item.js', // G8L-211 H3: the floor item handlers (onItemExistInGround / onItemSpamInGround / onItemInGroundVanish) and Renderer/ItemObject.js
  'Engine/MapEngine/Pet.js']); // G8L-211 M1: the pet handlers (onPetAction ZC_PET_ACT, onPetInformationUpdate ZC_CHANGESTATE_PET)
export const ALIASES = Object.freeze(['App', 'Audio', 'Controls', 'Core', 'DB', 'Engine', 'Loaders', 'Network', 'Plugins', 'Preferences', 'Renderer', 'UI', 'Utils', 'Vendors']);
const BOUNDARY = ['UI/', 'Network/', 'Engine/', 'Controls/', 'Plugins/', 'App/'];
// Packet handlers and the pure logic they use are vendored as they are (B0 REPORT §1.1).
const ALLOW = new Set(['Engine/SessionStorage.js', 'Engine/MapEngine/Entity.js', 'Engine/MapEngine/Skill.js', 'Engine/MapEngine/OffhandWeapon.js', 'Engine/MapEngine/StatusEffects.js', 'Engine/MapEngine/Item.js', 'Engine/MapEngine/Pet.js']);
// Hand shells: stub path under __stubs__/ -> file in odin-rbl-env/. Each must be imported by the closure (checked).
export const HAND_STUBS = Object.freeze({ 'Network/NetworkManager.js': 'NetworkManager.js', 'Network/PacketVerManager.js': 'PacketVerManager.js', 'UI/Background.js': 'Background.js',
  'npm/granny-ro-js/wasm.js': 'granny-ro-js-wasm.js', // G8L-211 H2: the .gr2 decoder, loaded on the first 3D monster
  'Engine/MapEngine/Guild.js': 'Guild.js' }); // G8L-211 guild emblem: requestGuildEmblem (MapEngine/Entity.js:275, :1107)
// G8L-211 H2: the npm package Legacy depends on (package.json:68 "granny-ro-js": "~1.5.0"), verbatim from its pinned fixture, next to its shell.
export const GRANNY = Object.freeze({ fixture: join(repo, 'scripts/fixtures/granny-ro-js-1.5.0'), file: 'dist/granny-ro.wasm.esm.js', out: '__stubs__/npm/granny-ro-js/granny-ro.wasm.esm.js' });
export function grannyFile() {
  const meta = JSON.parse(readFileSync(join(GRANNY.fixture, 'SOURCE.json'), 'utf8')), bytes = readFileSync(join(GRANNY.fixture, GRANNY.file));
  if (createHash('sha256').update(bytes).digest('hex') !== meta.files[GRANNY.file]) throw new Error(`granny-ro-js fixture ${GRANNY.file} is not the pinned file`);
  return bytes.toString('utf8');
}
export const STUB_CORE = '_stub.js';
// The numbers B0 measured; the test pins them too, so a closure change is a reviewed change.
export const EXPECTED = Object.freeze({ files: 235, raw: 71, stubs: 52, handStubs: 5, autoStubs: 47 }); // G8L-211 H3: + Engine/MapEngine/Item.js, Renderer/ItemObject.js and 7 UI shells Item.js imports; M1: + Engine/MapEngine/Pet.js and 3 UI shells; H2: granny-ro-js/wasm by hand; guild emblem: Engine/MapEngine/Guild.js by hand

const IMPORT_RE = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"\n]+)\2/g;
const lf = text => text.replaceAll('\r\n', '\n');
const relFrom = (from, to) => { const r = posix.relative(posix.dirname(from), to); return r.startsWith('.') ? r : `./${r}`; };

function classify(from, spec) {
  let query = '';
  const q = spec.indexOf('?');
  if (q >= 0) { query = spec.slice(q + 1); spec = spec.slice(0, q); }
  let rel;
  if (spec.startsWith('.')) rel = posix.normalize(posix.join(posix.dirname(from), spec));
  else if (ALIASES.includes(spec.split('/')[0])) rel = spec;
  else return { kind: 'npm', rel: `npm/${spec.replace(/\.js$/, '')}.js` };
  if (query === 'raw') return { kind: 'raw', rel };
  if (query) return { kind: 'stub', rel: `${rel}.${query}.js` };
  if (!/\.m?js$/.test(rel)) rel += '.js';
  return { kind: !ALLOW.has(rel) && BOUNDARY.some(b => rel.startsWith(b)) ? 'stub' : 'file', rel };
}

// The named exports an auto shell must provide, read from the import clause of each importer.
function noteStub(stubs, rel, importer, clause) {
  const s = stubs.get(rel) ?? stubs.set(rel, { importers: new Set(), names: new Set() }).get(rel);
  s.importers.add(importer);
  if (!clause) return;
  const braces = /\{([^}]*)\}/.exec(clause);
  if (braces) for (const part of braces[1].split(',')) { const n = part.trim().split(/\s+as\s+/)[0]; if (n && n !== 'default') s.names.add(n); }
}

// Reads upstream files from the fixture (checked against SOURCE.json), or from a git repo when syncing the fixture.
export function fixtureReader(dir = FIXTURE) {
  const meta = JSON.parse(readFileSync(join(dir, 'SOURCE.json'), 'utf8'));
  return { meta, read(rel) {
    const blob = meta.blobs[rel];
    if (!blob) throw new Error(`rbl vendor: ${rel} is not in the fixture SOURCE.json`);
    const bytes = readFileSync(join(dir, rel));
    if (gitBlobId(bytes) !== blob) throw new Error(`rbl vendor fixture ${rel} is not the pinned blob ${blob}`);
    return bytes;
  } };
}

// Walks the import closure of ROOTS. Returns what to write (all values are file text) and the manifest.
export function build(reader) {
  const files = new Map(), raws = new Map(), stubs = new Map(), sources = new Set();
  const visit = rel => {
    if (files.has(rel)) return;
    files.set(rel, null);
    sources.add(rel);
    const text = lf(reader.read(rel).toString('utf8'));
    const clauses = new Map(); // offset of the specifier -> import clause (to name auto-shell exports)
    for (const m of text.matchAll(/import\s+([\s\S]*?)\s+from\s*(['"])([^'"\n]+)\2/g)) if (!/[;'"]/.test(m[1])) clauses.set(m.index + m[0].length - m[3].length - 1, m[1]);
    const deps = [];
    const out = text.replace(IMPORT_RE, (all, pre, quote, spec, offset) => {
      if (/^(https?:|node:|data:)/.test(spec) || /\s/.test(spec)) return all;
      const c = classify(rel, spec);
      if (c.kind === 'file') { deps.push(c.rel); return `${pre}${quote}${relFrom(rel, c.rel)}${quote}`; }
      if (c.kind === 'raw') { raws.set(`${c.rel}.raw.js`, c.rel); sources.add(c.rel); return `${pre}${quote}${relFrom(rel, `${c.rel}.raw.js`)}${quote}`; }
      const stubRel = `__stubs__/${c.rel}`;
      noteStub(stubs, stubRel, rel, clauses.get(offset + pre.length + 1));
      return `${pre}${quote}${relFrom(rel, stubRel)}${quote}`;
    });
    files.set(rel, out);
    for (const d of deps) visit(d);
  };
  for (const root of ROOTS) visit(root);

  const out = new Map(files);
  for (const [rel, src] of raws) out.set(rel, `export default ${JSON.stringify(lf(reader.read(src).toString('utf8')))};\n`);
  const hand = [], auto = [];
  for (const [rel, s] of [...stubs].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const name = rel.replace(/^__stubs__\//, ''), handFile = HAND_STUBS[name];
    if (handFile) {
      out.set(rel, readFileSync(join(HAND, handFile), 'utf8').replaceAll('\r\n', '\n').replace('./_stub.js', relFrom(rel, `__stubs__/${STUB_CORE}`)));
      hand.push(rel);
      continue;
    }
    const lines = [`// Automatic no-op shell (B1): ${name}. Any property is a no-op; calls are counted in globalThis.__RBL_STUB_CALLS.`,
      `import { stub } from '${relFrom(rel, `__stubs__/${STUB_CORE}`)}';`, `const S = stub(${JSON.stringify(name)});`, 'export default S;'];
    for (const n of [...s.names].sort()) lines.push(`export const ${n} = S.${n};`);
    out.set(rel, `${lines.join('\n')}\n`);
    auto.push(rel);
  }
  for (const name of Object.keys(HAND_STUBS)) if (!hand.includes(`__stubs__/${name}`)) throw new Error(`hand shell ${name} is not imported by the closure`);
  out.set(`__stubs__/${STUB_CORE}`, readFileSync(join(HAND, STUB_CORE), 'utf8').replaceAll('\r\n', '\n'));
  out.set(GRANNY.out, grannyFile());
  const manifest = {
    upstream: COMMIT, files: files.size, rawModules: raws.size, stubs: stubs.size, handStubs: hand.length, autoStubs: auto.length,
    stubList: [...stubs].map(([rel, s]) => ({ rel, hand: hand.includes(rel), importers: [...s.importers].sort(), names: [...s.names].sort() })),
    sources: [...sources].sort(), outputFiles: out.size,
  };
  return { out, manifest };
}

export function generate(dir = FIXTURE) { return build(fixtureReader(dir)); }

function listFiles(dir, base = dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? listFiles(join(dir, e.name), base) : [join(dir, e.name).slice(base.length + 1).replaceAll('\\', '/')]));
}

// --sync-fixture: copies the closure from the pinned upstream commit (git blobs, byte exact) into the fixture and pins every blob in SOURCE.json.
export function syncFixture(legacyRepo, dir = FIXTURE, log = console.log) {
  const git = (...args) => execFileSync('git', ['-C', legacyRepo, ...args], { maxBuffer: 1 << 28 });
  if (git('rev-parse', COMMIT).toString().trim() !== COMMIT) throw new Error(`${legacyRepo} has no commit ${COMMIT}`);
  const blobs = {}, bytes = new Map();
  const meta = JSON.parse(readFileSync(join(dir, 'SOURCE.json'), 'utf8'));
  const reader = { read(rel) {
    if (!bytes.has(rel)) bytes.set(rel, git('cat-file', 'blob', `${COMMIT}:src/${rel}`));
    return bytes.get(rel);
  } };
  const { manifest } = build(reader);
  for (const rel of manifest.sources) blobs[rel] = gitBlobId(reader.read(rel));
  // Entries pinned for other users of the fixture (the P1 entity generator) stay pinned.
  for (const [rel, blob] of Object.entries(meta.blobs)) {
    const now = gitBlobId(reader.read(rel));
    if (now !== blob) throw new Error(`${rel}: upstream blob ${now} differs from the pinned ${blob}`);
    blobs[rel] = blob;
  }
  const order = [...Object.keys(meta.blobs), ...Object.keys(blobs).filter(rel => !(rel in meta.blobs)).sort()];
  for (const rel of order) { const target = join(dir, rel); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, reader.read(rel)); }
  const sorted = Object.fromEntries(order.map(rel => [rel, blobs[rel]]));
  writeFileSync(join(dir, 'SOURCE.json'), `${JSON.stringify({ ...meta, blobs: sorted }, null, 2)}\n`);
  log(`rbl fixture synced: ${order.length} pinned files`);
}

export function run(argv = process.argv.slice(2), log = console.log) {
  const sync = argv.indexOf('--sync-fixture');
  if (sync >= 0) { syncFixture(resolve(argv[sync + 1] ?? '')); return 0; }
  const { out, manifest } = generate();
  if (argv.includes('--manifest')) { log(JSON.stringify(manifest, null, 1)); return 0; }
  if (argv.includes('--write')) {
    rmSync(OUT, { recursive: true, force: true });
    for (const [rel, content] of out) { const target = join(OUT, rel); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, content); }
    log(`rbl vendor wrote ${out.size} files (files=${manifest.files} raw=${manifest.rawModules} stubs=${manifest.stubs}: hand=${manifest.handStubs} auto=${manifest.autoStubs})`);
    return 0;
  }
  let stale = 0;
  for (const [rel, content] of out) {
    let current = null;
    try { current = lf(readFileSync(join(OUT, rel), 'utf8')); } catch {}
    if (current !== content) { stale++; log(`STALE ${rel}`); }
  }
  for (const rel of listFiles(OUT)) if (!out.has(rel)) { stale++; log(`EXTRA ${rel}`); }
  log(stale ? `rbl vendor check FAILED: ${stale} stale` : `rbl vendor check OK: ${out.size} files (files=${manifest.files} raw=${manifest.rawModules} stubs=${manifest.stubs}: hand=${manifest.handStubs} auto=${manifest.autoStubs})`);
  return stale ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = run();
