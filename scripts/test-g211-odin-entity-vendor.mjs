// G8L-211 P1 (PLAN g211-odin-port-design §3.3, §5.1): the vendored roBrowserLegacy code is the pinned upstream code. Whatever the generator
// does, this test reads the files the page loads and takes back only the changes §3.3 allows (V1 import lines, V2/V3 shell lines ending in
// `// V2` / `// V3`, V4 provenance comments); what is left must be the fixture's lines byte for byte, and the fixture its pinned git blobs.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { EXCERPTS, FILES, FIXTURE, OUT, generate, gitBlobId, readFixture, run } from './gen-rbl-entity-vendor.mjs';

const ADAPTER = /^import \{ (\w+) \} from '(?:\.\.\/)+odin-rbl-adapter\.mjs';$/;
const PROVENANCE = /^\/\/ (\S+\.js):([\d,-]+) blob ([0-9a-f]{40})(?: — .*)?$/;
// The only shapes a shell line may have: an exported function / class head, closing braces, the call that runs a handler's inner function,
// and the export list (PLAN §3.3 V2, V3).
const SHELL = /^(?:export (?:function \w+\([\w, ]*\)|class \w+) \{|\t*\}+|\t*impendingAttack\(\);|export \{ [\w, ]+ \};) \/\/ V[23]$/;
const byText = (a, b) => a.localeCompare(b);
const ranges = text => text.split(',').map(part => part.split('-').map(Number)).map(([a, b = a]) => [a, b]);

// Everything in `vendor` that is not the fixture, or not an allowed change. Empty when the vendored files are the upstream code.
function verbatimProblems(vendor, fixture) {
  const problems = [];
  for (const { src, adapter, date } of FILES) {
    const lines = vendor.get(src).split('\n'), upstream = fixture.text[src].split('\n');
    const header = lines.findIndex(line => !line.startsWith('// '));
    if (!lines[1].includes(`git blob ${fixture.meta.blobs[src]}`)) problems.push(`${src}: provenance names another blob`);
    const body = lines.slice(header).filter(line => !(date && line === `import { Date } from '${adapter}';`));
    if (body.length !== upstream.length) { problems.push(`${src}: ${body.length} lines, upstream ${upstream.length}`); continue; }
    body.forEach((line, i) => {
      if (line === upstream[i]) return;
      const v1 = ADAPTER.exec(line), was = /^import (\w+) from '[^']+';$/.exec(upstream[i]);
      if (!(v1 && was && v1[1] === was[1])) problems.push(`${src}:${i + 1} changed: ${JSON.stringify(line)}`);
    });
  }
  const lines = vendor.get('excerpts.js').split('\n');
  const starts = lines.flatMap((line, i) => (PROVENANCE.test(line) ? [i] : []));
  if (starts.length !== EXCERPTS.length) problems.push(`excerpts.js: ${starts.length} excerpts, expected ${EXCERPTS.length}`);
  starts.forEach((start, n) => {
    const [, src, spans, blob] = PROVENANCE.exec(lines[start]);
    if (blob !== fixture.meta.blobs[src]) problems.push(`excerpts.js:${start + 1} names blob ${blob}, ${src} is ${fixture.meta.blobs[src]}`);
    const end = (n + 1 < starts.length ? starts[n + 1] : lines.findIndex(line => line.startsWith('export {'))) - 1;
    const section = lines.slice(start + 1, end);
    for (const line of section.filter(line => / \/\/ V[23]$/.test(line))) if (!SHELL.test(line)) problems.push(`excerpts.js: shell line ${JSON.stringify(line)}`);
    const kept = section.filter(line => !/ \/\/ V[23]$/.test(line));
    const upstream = fixture.text[src].split('\n'), picked = ranges(spans).flatMap(([a, b]) => upstream.slice(a - 1, b));
    // A method whose head became the shell (`set(unit) {` -> `export function set(unit) {`): the head is the one line not kept.
    const head = /^\t(\w+)\(([\w, ]*)\) \{$/.exec(picked[0]);
    const expected = head && section[0] === `export function ${head[1]}(${head[2]}) { // V2` ? picked.slice(1) : picked;
    if (kept.join('\n') !== expected.join('\n')) problems.push(`excerpts.js: ${src}:${spans} is not the upstream lines`);
  });
  const last = lines.findIndex(line => line.startsWith('export {'));
  if (!SHELL.test(lines[last])) problems.push('excerpts.js: export list');
  return problems;
}

function vendored() {
  const files = new Map();
  for (const { src } of FILES) files.set(src, readFileSync(join(OUT, src), 'utf8'));
  files.set('excerpts.js', readFileSync(join(OUT, 'excerpts.js'), 'utf8'));
  return files;
}

test('the fixture is roBrowserLegacy 00018f7: every file is the git blob SOURCE.json pins', () => {
  const meta = JSON.parse(readFileSync(join(FIXTURE, 'SOURCE.json'), 'utf8'));
  assert.equal(meta.sha, '00018f7458da9a43a2cfddd47c85891bcf3537c3');
  const onDisk = [];
  const walk = dir => { for (const entry of readdirSync(dir, { withFileTypes: true })) entry.isDirectory() ? walk(join(dir, entry.name)) : onDisk.push(relative(FIXTURE, join(dir, entry.name)).replaceAll('\\', '/')); };
  walk(FIXTURE);
  assert.deepEqual(onDisk.filter(path => path !== 'SOURCE.json').sort(byText), Object.keys(meta.blobs).sort(byText), 'no unpinned file');
  for (const [path, blob] of Object.entries(meta.blobs)) assert.equal(gitBlobId(readFileSync(join(FIXTURE, path))), blob, path);
});

test('a fixture byte changed is refused, not copied', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rbl-fixture-'));
  try {
    cpSync(FIXTURE, dir, { recursive: true });
    const path = join(dir, 'Renderer/Entity/EntityWalk.js');
    writeFileSync(path, readFileSync(path, 'utf8').replace('walk.dist', 'walk.dist '));
    assert.throws(() => readFixture(dir), /not the pinned blob/);
    assert.throws(() => generate(dir), /not the pinned blob/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the generated files are current (gen-rbl-entity-vendor --check)', () => {
  const out = [];
  assert.equal(run(['--check'], line => out.push(line)), 0, out.join('\n'));
  assert.match(out.at(-1), /check OK: 5 files/);
});

test('what the page loads is upstream line for line once V1-V4 are taken back (PLAN §3.3)', () => {
  assert.deepEqual(verbatimProblems(vendored(), readFixture()), []);
});

test('the verbatim check sees a changed body line, a changed shell, and a changed import', () => {
  const fixture = readFixture();
  const cases = [
    ['Renderer/Entity/EntityWalk.js', 'this.walk.dist', 'this.walk.dist*1'],
    ['Renderer/Entity/EntityAction.js', "import { DB } from", "import { DBX } from"],
    ['excerpts.js', 'this.direction = (dir + 9) % 8;', 'this.direction = (dir + 1) % 8;'],
    ['excerpts.js', '\t\t\tsrcEntity.lookTo(dstEntity.position[0], dstEntity.position[1]);', '\t\t\tsrcEntity.lookTo(0, 0);'],
    ['excerpts.js', 'export function skillLook(srcEntity, dstEntity) { // V3', 'export function skillLook(srcEntity, dstEntity) { srcEntity.lookTo(0, 0); // V3'],
    ['excerpts.js', '\tif (dstEntity) {\n\t\tif (srcEntity && dstEntity !== srcEntity) {', '\tif (dstEntity) {\n\t\tif (srcEntity) {'],
  ];
  for (const [file, from, to] of cases) {
    const files = vendored();
    assert.ok(files.get(file).includes(from), `${file} has ${from}`);
    files.set(file, files.get(file).replace(from, to));
    assert.notDeepEqual(verbatimProblems(files, fixture), [], `${file}: ${to}`);
  }
});

test('only odin-entities.js and the adapter import the vendor; the vendor imports only the adapter (PLAN §3.2)', () => {
  const dashboard = join(OUT, '../..');
  const importers = [];
  for (const name of readdirSync(dashboard)) {
    if (!/\.(m?js)$/.test(name)) continue;
    if (/from '[^']*vendor\/robrowser-legacy\//.test(readFileSync(join(dashboard, name), 'utf8'))) importers.push(name);
  }
  assert.deepEqual(importers.sort(byText), ['odin-entities.js', 'odin-rbl-adapter.mjs']);
  for (const [path, text] of vendored()) {
    for (const [, from] of text.matchAll(/^import .* from '([^']+)';$/gm)) assert.match(from, /odin-rbl-adapter\.mjs$/, `${path} imports ${from}`);
  }
});
