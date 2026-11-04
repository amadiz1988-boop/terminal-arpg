// G8L-211 gacha Ebisu chest-fix (-r2): the Web reads manifest-r2.json and the Git record pins the r2 film/poster.
// Public part: the tracked record lists the three new files (and still lists the old ones, which are immutable)
// and the gacha app fetches manifest-r2.json. Private bytes are checked by test-g211-gacha-ebisu-r2-private.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const R2 = { video: 'films/god-5-ebisu-r2.mp4', poster: 'films/god-5-ebisu-poster-r2.jpg', manifest: 'manifest-r2.json' };
const OLD = ['gods/films/god-5-ebisu.mp4', 'gods/films/god-5-ebisu-poster.jpg', 'gods/manifest.json'];

export function checkRecord(record) {
  const paths = new Set(record.files.map((f) => f.path));
  for (const p of [R2.video, R2.poster, R2.manifest].map((x) => 'gods/' + x)) assert.ok(paths.has(p), `record lacks ${p}`);
  for (const p of OLD) assert.ok(paths.has(p), `record dropped immutable ${p}`);
}
export function checkApp(source) {
  assert.ok(source.includes("SRC.gods + 'manifest-r2.json'"), 'gacha app must fetch gods/manifest-r2.json');
  assert.ok(!source.includes("SRC.gods + 'manifest.json'"), 'gacha app must not fetch the old gods/manifest.json');
}

const record = JSON.parse(read('docs/project-control/world-tree-gacha-v1-private-assets.json'));
const app = read('ops/ro-stack/dashboard/poc/gacha-v1/app.js');

test('record lists the ebisu r2 film, poster and manifest and keeps the old files', () => checkRecord(record));
test('gacha app reads manifest-r2.json', () => checkApp(app));
test('mutation: record without r2 files is rejected', () => {
  assert.throws(() => checkRecord({ files: record.files.filter((f) => !f.path.includes('-r2') && !f.path.endsWith('manifest-r2.json')) }), /record lacks/);
});
test('mutation: app pointing back to manifest.json is rejected', () => {
  assert.throws(() => checkApp(app.replace("SRC.gods + 'manifest-r2.json'", "SRC.gods + 'manifest.json'")), /manifest-r2/);
});
