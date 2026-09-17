import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const indexRoot = path.join(root, 'docs', 'ro-asset-index');
const files = ['items.json', 'equipment.json', 'skills.json', 'monsters.json', 'npcs.json', 'maps.json', 'paper-doll.json'];
const grades = new Set(['A', 'B', 'C', 'D', 'X']);
for (const file of files) {
  const document = JSON.parse(fs.readFileSync(path.join(indexRoot, file), 'utf8'));
  assert.equal(document.schemaVersion, 1, `${file} schemaVersion`);
  assert.ok(Array.isArray(document.entries), `${file} entries`);
  for (const entry of document.entries) {
    assert.ok(entry.translationStatus, `${file} translationStatus`);
    assert.ok(entry.assetStatus, `${file} assetStatus`);
    assert.ok(grades.has(entry.verificationGrade), `${file} verificationGrade`);
    assert.ok(Array.isArray(entry.aliases), `${file} aliases`);
    assert.ok(Array.isArray(entry.provenance), `${file} provenance`);
  }
}
console.log('RO_ASSET_INDEX_SCHEMA_PASS');

