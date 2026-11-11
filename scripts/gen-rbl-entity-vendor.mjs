#!/usr/bin/env node
// G8L-211 P1: the Odin eye's entity code is roBrowserLegacy's own (PLAN g211-odin-port-design §0, §3). This generator copies it from the pinned
// fixture scripts/fixtures/rbl-entity-00018f7/ (verbatim upstream files, SOURCE.json pins every git blob) into
// ops/ro-stack/dashboard/vendor/robrowser-legacy/, making only the changes PLAN §3.3 allows:
//   V1 every `import X from '<legacy path>'` line becomes `import { X } from '<odin-rbl-adapter.mjs>'`, plus one line importing Date;
//   V2 a class method / prototype block gets a function shell (lines ending in `// V2`);
//   V3 handler statements get a function shell (lines ending in `// V3`);
//   V4 a provenance header above the upstream file header (§6.2), and `// <src>:<from>-<to> blob <hex>` above each excerpt.
// Function bodies are never touched. node scripts/gen-rbl-entity-vendor.mjs [--check]   compare every output byte (default, read-only)
//                                     node scripts/gen-rbl-entity-vendor.mjs --write     regenerate
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = resolve(import.meta.dirname, '..');
export const FIXTURE = join(repo, 'scripts/fixtures/rbl-entity-00018f7');
export const OUT = join(repo, 'ops/ro-stack/dashboard/vendor/robrowser-legacy');
export const COMMIT = '00018f7';
export const gitBlobId = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

// Whole files (PLAN §3.1 A). adapter: the import path from the output file; names: what its Legacy imports become.
export const FILES = Object.freeze([
  { src: 'Renderer/Entity/EntityWalk.js', adapter: '../../../../odin-rbl-adapter.mjs', date: true },
  { src: 'Renderer/Entity/EntityAction.js', adapter: '../../../../odin-rbl-adapter.mjs', date: true },
  { src: 'Renderer/Entity/EntityAnimations.js', adapter: '../../../../odin-rbl-adapter.mjs', date: false },
  { src: 'Utils/PathFinding.js', adapter: null, date: false },
]);
// Excerpts (PLAN §3.1 B), in output order. lines: inclusive 1-based ranges of the fixture file; first: the text the first line must be
// (a moved upstream line fails the generator instead of copying the wrong code); open / close: the V2/V3 shell; header: the first
// line is a method header the shell replaces (V2: `set(unit) {` -> `export function set(unit) {`).
export const EXCERPTS = Object.freeze([
  { src: 'Renderer/Entity/Entity.js', lines: [[102, 124], [129, 135]], first: '\tstatic TYPE_CART = -8;',
    open: 'export class EntityStatics {', close: '}', why: 'Entity.TYPE_* and Entity.VT, as statics of the class OdinEntity extends' },
  { src: 'Renderer/Entity/Entity.js', lines: [[229, 438]], first: '\tset(unit) {', header: true, open: 'export function set(unit) {',
    why: 'Entity.set as a function the adapter puts on OdinEntity.prototype' },
  { src: 'Renderer/Entity/Entity.js', lines: [[634, 701]], first: '\tlookTo(to_x, to_y) {', header: true, open: 'export function lookTo(to_x, to_y) {',
    why: 'Entity.lookTo as a function on OdinEntity.prototype' },
  { src: 'Renderer/Entity/Entity.js', lines: [[736, 827]], first: 'Entity.prototype.objecttype = Entity.TYPE_UNKNOWN;', flat: true,
    open: 'export function declareFields(Entity) {', close: '}', why: 'the prototype data fields set() whitelists, declared on OdinEntity.prototype' },
  { src: 'Renderer/Entity/EntityRender.js', lines: [[48, 49]], first: 'const WALK_STEP_SIZE = 4.6;', flat: true },
  { src: 'Renderer/Entity/EntityRender.js', lines: [[893, 1053]], first: 'function getAnimationDelay(type, entity, act) {' },
  { src: 'Engine/MapEngine/Main.js', lines: [[44, 54]], first: 'function onPlayerMove(pkt) {' },
  { src: 'Engine/MapEngine/Entity.js', lines: [[116, 123], [138, 138]], first: 'function onEntitySpam(pkt) {', flat: true, close: '\t}\n}',
    why: 'onEntitySpam: get / new Entity / set / EntityManager.add only (the warp effect, falcon and life cache are not ported)', shell: 'V3' },
  { src: 'Engine/MapEngine/Entity.js', lines: [[436, 453]], first: 'function onEntityStopMove(pkt) {' },
  { src: 'Engine/MapEngine/Entity.js', lines: [[695, 695], [700, 700]], flat: true, first: '\t\t\tif (dstEntity) {',
    open: 'export function attackLook(srcEntity, dstEntity) {', close: '\t\t\t}\n}', why: 'onEntityAction:695,700 (lookTo when the target is on screen)', shell: 'V3' },
  { src: 'Engine/MapEngine/Entity.js', lines: [[848, 885]], first: '\t\t\tif (pkt.leftDamage) {',
    open: 'export function attackAction(srcEntity, pkt, animSpeed, delayTime) {', close: '}', why: 'onEntityAction:848-885 (the attack setAction)', shell: 'V3' },
  { src: 'Engine/MapEngine/Entity.js', lines: [[1473, 1476]], flat: true, first: '\tif (dstEntity) {',
    open: 'export function skillLook(srcEntity, dstEntity) {', close: '\t}\n}', why: 'onEntityUseSkill:1473-1476 (no turn toward oneself)', shell: 'V3' },
  { src: 'Engine/MapEngine/Entity.js', lines: [[2817, 2834]], first: '\t\tfunction impendingAttack() {',
    open: 'export function hurtAction(dstEntity, pkt) {', close: '\t\timpendingAttack();\n}', why: 'onEntityWillBeHitSub:2817-2834 (impendingAttack, run at the hurt cue)', shell: 'V3' },
]);
export const EXCERPT_EXPORTS = 'export { WALK_DIST_TO_MOTION, getAnimationDelay, calcAnimation, onPlayerMove, onEntitySpam, onEntityStopMove };';
export const EXCERPT_IMPORTS = ['Altitude', 'Client', 'Date', 'Entity', 'EntityManager', 'JobId', 'Renderer', 'Session', 'entityAction'];

const IMPORT = /^import (\w+) from '[^']+';$/;
export function readFixture(dir = FIXTURE) {
  const meta = JSON.parse(readFileSync(join(dir, 'SOURCE.json'), 'utf8'));
  const text = {};
  for (const [path, blob] of Object.entries(meta.blobs)) {
    const bytes = readFileSync(join(dir, path));
    if (gitBlobId(bytes) !== blob) throw new Error(`rbl-entity fixture ${path} is not the pinned blob ${blob}`);
    // Three upstream files are CRLF; the vendor copy is LF (PLAN §3.3: compared with CRLF normalised).
    text[path] = bytes.toString('utf8').replaceAll('\r\n', '\n');
  }
  return { meta, text };
}

function provenance(src, blob, changes) {
  return [
    `// Ported from roBrowserLegacy (https://github.com/MrAntares/roBrowserLegacy) ${COMMIT}, src/${src}`,
    `// git blob ${blob}. GPL-3.0 (this repository: LICENSE). Function bodies are verbatim.`,
    `// Changes (G8L-211, DECISIONS 11/11): ${changes}.`,
    '// Generated by scripts/gen-rbl-entity-vendor.mjs --write; do not edit.',
  ];
}

function wholeFile({ src, adapter, date }, text, blob) {
  const lines = text.split('\n'), names = [];
  const body = lines.map(line => {
    const match = IMPORT.exec(line);
    if (!match) return line;
    names.push(match[1]);
    return `import { ${match[1]} } from '${adapter}';`;
  });
  if (names.length && !adapter) throw new Error(`${src}: imports but has no adapter path`);
  if (date) {
    const last = body.findLastIndex(line => line.startsWith('import { '));
    body.splice(last + 1, 0, `import { Date } from '${adapter}';`);
  }
  const changes = names.length ? `imports point to odin-rbl-adapter.mjs (V1)${date ? ', Date included' : ''}` : 'provenance header only (V4)';
  return [...provenance(src, blob, changes), ...body].join('\n');
}

function excerpts(text, meta) {
  const out = [
    `// Ported from roBrowserLegacy (https://github.com/MrAntares/roBrowserLegacy) ${COMMIT}: excerpts of`,
    `// ${[...new Set(EXCERPTS.map(e => `src/${e.src}`))].join(', ')}.`,
    '// GPL-3.0 (this repository: LICENSE). Function bodies and statements are verbatim; each excerpt names its lines and git blob.',
    '// Changes (G8L-211, DECISIONS 11/11): imports point to odin-rbl-adapter.mjs (V1); class methods and prototype fields get a function shell (V2);',
    '// handler statements get a function shell (V3). Shell lines end in `// V2` or `// V3`.',
    '// Generated by scripts/gen-rbl-entity-vendor.mjs --write; do not edit.',
    `import { ${EXCERPT_IMPORTS.join(', ')} } from '../../odin-rbl-adapter.mjs';`,
  ];
  for (const e of EXCERPTS) {
    const source = text[e.src].split('\n'), tag = e.shell ?? 'V2';
    const picked = e.lines.flatMap(([from, to]) => source.slice(from - 1, to));
    if (picked[0] !== e.first) throw new Error(`${e.src}:${e.lines[0][0]} is ${JSON.stringify(picked[0])}, expected ${JSON.stringify(e.first)}`);
    // A function or block (not a run of statements, `flat`) ends where it closes: a closing brace no deeper than its first line.
    const end = picked.at(-1), indent = line => /^\t*/.exec(line)[0].length;
    if (!e.flat && (!/^\t*\}[;)]*$/.test(end) || indent(end) > indent(e.first)))
      throw new Error(`${e.src}:${e.lines.at(-1)[1]} is ${JSON.stringify(end)}, not the block's closing brace`);
    out.push('', `// ${e.src}:${e.lines.map(([a, b]) => a === b ? `${a}` : `${a}-${b}`).join(',')} blob ${meta.blobs[e.src]}${e.why ? ` — ${e.why}` : ''}`);
    if (e.open) out.push(`${e.open} // ${tag}`);
    out.push(...(e.header ? picked.slice(1) : picked));
    if (e.close) out.push(...e.close.split('\n').map(line => `${line} // ${tag}`));
  }
  out.push('', `${EXCERPT_EXPORTS} // V2`, '');
  return out.join('\n');
}

export function generate(dir = FIXTURE) {
  const { meta, text } = readFixture(dir);
  const files = new Map();
  for (const file of FILES) files.set(file.src, wholeFile(file, text[file.src], meta.blobs[file.src]));
  files.set('excerpts.js', excerpts(text, meta));
  return files;
}

export function run(argv = process.argv.slice(2), log = console.log) {
  const write = argv.includes('--write');
  const files = generate();
  let stale = 0;
  for (const [path, content] of files) {
    const target = join(OUT, path);
    if (write) { mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, content); continue; }
    let current = null;
    try { current = readFileSync(target, 'utf8'); } catch {}
    if (current !== content) { stale++; log(`STALE ${path}`); }
  }
  log(write ? `rbl-entity vendor wrote ${files.size} files` : stale ? `rbl-entity vendor check FAILED: ${stale} stale` : `rbl-entity vendor check OK: ${files.size} files`);
  return stale ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = run();
