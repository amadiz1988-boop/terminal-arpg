// G8L-203: offline paperdoll-only port onto the supplied dashboard bytes.
// Writes only --stage and --evidence; never deploys or changes the input tree.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const option = (name) => {
  const index = process.argv.indexOf(name);
  assert(index > 0 && process.argv[index + 1], `required: ${name}`);
  return resolve(process.argv[index + 1]);
};
const source = option('--source');
const stage = option('--stage');
const evidence = option('--evidence');
const canonical = resolve(dirname(fileURLToPath(import.meta.url)), '../ops/ro-stack/dashboard');
const overlaps = (a, b) => {
  const child = relative(a, b);
  return child === '' || (!child.startsWith(`..${sep}`) && child !== '..' && !isAbsolute(child));
};
for (const output of [stage, evidence]) {
  for (const input of [source, canonical])
    assert(!overlaps(input, output) && !overlaps(output, input), 'output must be separate from input/source repo');
}
assert(!overlaps(stage, evidence) && !overlaps(evidence, stage), 'stage and evidence must be separate');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const names = ['app.js', 'index.html', 'game-glass.css', 'pet-companion.js', 'ro-asset-resolver.js', 'styles.css', 'ro-ui-kit.css'];
const original = Object.fromEntries(names.map((name) => [name, readFileSync(join(source, name))]));
assert(!existsSync(join(source, 'paperdoll-fit.js')), 'port expects the legacy input without paperdoll-fit.js');
const main = (name) => readFileSync(join(canonical, name), 'utf8').replace(/\r\n/g, '\n');
const functionText = (text, name) => {
  const start = text.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  assert(start >= 0, `missing function ${name}`);
  const end = text.indexOf('\n}\n', start);
  assert(end > start, `missing function end ${name}`);
  return text.slice(start, end + 2);
};
const replaceOnce = (text, before, after) => {
  assert(text.includes(before) && text.indexOf(before) === text.lastIndexOf(before), `expected unique anchor: ${before.slice(0, 90)}`);
  return text.replace(before, after);
};
const normalize = (bytes) => bytes.toString('utf8').replace(/\r\n/g, '\n');
const appMain = main('app.js');
let app = normalize(original['app.js']);
for (const name of ['preloadShowcaseSource', 'preloadCharacterShowcase'])
  app = replaceOnce(app, functionText(app, name), functionText(appMain, name));
const applyFit = appMain.match(/^const applyShowcaseFit = .*$/m)?.[0];
assert(applyFit, 'canonical applyShowcaseFit missing');
app = replaceOnce(app, '// Attachment basis.', `${applyFit}\n// Attachment basis.`);
app = replaceOnce(app, "function setupCharacterShowcase() {\n  const stage = $('#paperdollStage');\n  if (!stage) return;",
  "function setupCharacterShowcase() {\n  const stage = $('#paperdollStage');\n  if (!stage) return;\n  new ResizeObserver(() => applyShowcaseFit()).observe($('#paperdollSprite').parentElement);");

let html = normalize(original['index.html']);
html = replaceOnce(html, '<div class="paperdoll-viewport" aria-hidden="true">',
  '<div class="paperdoll-viewport" aria-hidden="true">\n                <span class="paperdoll-shadow" hidden></span>');
const kit = html.match(/^.*<script src="\/ro-ui-kit\.js[^\n]+$/m)?.[0];
assert(kit, 'ro-ui-kit script anchor missing');
html = replaceOnce(html, kit, `${kit}\n    <script src="/paperdoll-fit.js?v=g203-v6" defer></script>`);
for (const asset of ['app.js', 'game-glass.css']) {
  const reference = html.match(new RegExp(`/(?:${asset.replace('.', '\\.')})\\?[^"\\s]+`))?.[0];
  assert(reference, `missing cache version ${asset}`);
  html = replaceOnce(html, reference, `${reference}-g203-port-v1`);
}

let css = normalize(original['game-glass.css']);
const oldShadow = css.match(/#game \.ro-equipment-window #paperdollStage::after \{[^}]+\}/)?.[0];
const newShadow = main('game-glass.css').match(/\/\* G8L-203: ground shadow[^]*?\.showcase-fallback \.paperdoll-shadow \{ display: none; \}/)?.[0];
assert(oldShadow && newShadow, 'shadow CSS anchors missing');
css = replaceOnce(css, oldShadow, newShadow);

const patched = { 'app.js': app, 'index.html': html, 'game-glass.css': css };
const bytes = Object.fromEntries(Object.entries(patched).map(([name, text]) => [name,
  Buffer.from(original[name].includes(Buffer.from('\r\n')) ? text.replace(/\n/g, '\r\n') : text)]));
bytes['paperdoll-fit.js'] = readFileSync(join(canonical, 'paperdoll-fit.js'));
// Re-read all inputs before writing outputs, detecting a concurrent deployment.
for (const name of names) assert.equal(hash(readFileSync(join(source, name))), hash(original[name]), `input changed: ${name}`);
mkdirSync(stage, { recursive: true });
mkdirSync(join(evidence, 'before'), { recursive: true });
for (const name of names) writeFileSync(join(evidence, 'before', name), original[name]);
for (const [name, content] of Object.entries(bytes)) writeFileSync(join(stage, name), content);
const manifest = {
  task: 'G8L-203', source, stage, capturedAt: new Date().toISOString(),
  scope: 'paperdoll size, shadow and phone feet placement only',
  petPrerequisite: 'G8L-271 is a separate deployment; this port preserves all pet code/settings bytes. Re-port if it changes shared inputs.',
  inputs: names.map((name) => ({ name, path: join(source, name), sha256: hash(original[name]) })),
  swaps: Object.entries(bytes).map(([name, content]) => ({ src: join(stage, name), prod: join(source, name),
    prodShaBefore: name === 'paperdoll-fit.js' ? 'ABSENT' : hash(original[name]), stagedSha256: hash(content) })),
  equivalence: ['preloadShowcaseSource', 'preloadCharacterShowcase'].map((name) => ({ name, sha256: hash(functionText(app, name)),
    matchesMain: functionText(app, name) === functionText(appMain, name) })),
};
writeFileSync(join(evidence, 'swap-list.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify(manifest, null, 2));
