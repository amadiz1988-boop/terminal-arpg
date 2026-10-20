// G8L-211 P-GUARD static layer vs every bypass sample of the three PR #260 reviews (scripts/fixtures/g211-flow-bypass-samples.mjs):
// each sample is applied to a copy of this repo (ops/ro-stack + docs/g211) and the guard CLI entry run({ --json }) must FAIL it
// (or PASS a not-a-flow sample). Only the public run() is used, so the same file judged the guard before and after the AST rewrite.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { SAMPLES, applySample } from './fixtures/g211-flow-bypass-samples.mjs';
import { run } from './check-flow-registry.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const TODAY = '2026-10-18';
const copy = mkdtempSync(join(tmpdir(), 'flowcorpus-'));
for (const dir of ['ops/ro-stack', 'docs/g211'])
  cpSync(join(REPO, dir), join(copy, dir), { recursive: true, filter: (src) => !/[\\/](?:node_modules|assets|runtime|logs?)(?:[\\/]|$)/.test(src.slice(REPO.length)) && (!/\.\w+$/.test(src) || /\.(?:m?js|html?|json)$/.test(src)) });
const read = (rel) => (existsSync(join(copy, rel)) ? readFileSync(join(copy, rel), 'utf8') : null);
const verdict = (s) => {
  const originals = new Map();
  const { files } = applySample(s, (rel) => { const t = read(rel); if (!originals.has(rel)) originals.set(rel, t); return t; });
  try {
    for (const [rel, text] of Object.entries(files)) { mkdirSync(dirname(join(copy, rel)), { recursive: true }); writeFileSync(join(copy, rel), text); }
    return JSON.parse(run({ root: copy, args: ['--json'], env: {}, today: TODAY }).out);
  } finally {
    for (const [rel, text] of originals) if (text === null) rmSync(join(copy, rel), { force: true }); else writeFileSync(join(copy, rel), text);
  }
};

const results = [];
test.after(() => {
  rmSync(copy, { recursive: true, force: true });
  const missed = results.filter((r) => r.result !== r.expect);
  console.log(`bypass corpus: ${results.length - missed.length}/${results.length} as expected; static misses: ${missed.map((r) => r.id).join(', ') || 'none'}`);
});
for (const s of SAMPLES) {
  test(`[${s.source}] ${s.id} ${s.name}: static guard ${s.expect}`, () => {
    const out = verdict(s);
    results.push({ id: s.id, expect: s.expect, result: out.result });
    assert.equal(out.result, s.expect, `${s.id}: ${JSON.stringify(out.unexpected?.slice(0, 5))}`);
    if (s.expect === 'FAIL') {
      const touched = s.edits.map(([rel]) => rel);
      assert.ok(out.unexpected.some((line) => touched.some((rel) => line.includes(`file=${rel}`)) || /INTERNAL_|RULES_/.test(line)), `${s.id} failed for an unrelated reason: ${JSON.stringify(out.unexpected.slice(0, 5))}`);
    }
  });
}
