#!/usr/bin/env node
// Bounded test for scripts/check-structure-budget.mjs. Uses a temporary git repo removed in finally.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { countLines, evaluate, buildBaseline, measure, main } from './check-structure-budget.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'structure-budget-'));
const write = (rel, lines) => {
  const abs = path.join(dir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, Array.from({ length: lines }, (_, i) => 'line ' + i).join('\n') + (lines ? '\n' : ''));
};
const rules = (r) => r.violations.map((v) => v.rule + ':' + v.file).sort();
let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log('ok - ' + name); };

try {
  check('G8L-227 F4: AGENTS stays within 400 lines and preserves the exact World Tree policy in docs', () => {
    const agents = fs.readFileSync(new URL('../AGENTS.md', import.meta.url), 'utf8');
    const moved = fs.readFileSync(new URL('../docs/project-control/agents-world-tree-services.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n')
      .replace(/<!-- source: AGENTS.md @ 5fee3ca8ed1c4dcc17cb56d6fd307db5c4b09468 -->\n$/, '');
    assert.ok(countLines(agents) <= 400);
    assert.ok(agents.includes('(docs/project-control/agents-world-tree-services.md)'));
    // SHA256 of the full section at the reviewed head 5fee3ca8, normalized to LF.
    assert.equal(createHash('sha256').update(moved).digest('hex'), '55283c5cf0ec3be742dd3014780c36dea786f9c94f46b51aecc05a03c4001f85');
  });
  execFileSync('git', ['init', '-q', dir]);
  check('countLines edge cases', () => {
    assert.equal(countLines(''), 0);
    assert.equal(countLines('a'), 1);
    assert.equal(countLines('a\n'), 1);
    assert.equal(countLines('a\r\nb\r\n'), 2);
  });

  write('AGENTS.md', 400);
  write('src/ok.mjs', 800);
  write('src/legacy-big.mjs', 1600);
  write('src/legacy-mid.mjs', 1000);
  write('node_modules/pkg/huge.js', 5000);
  write('public/ro/data.js', 5000);
  write('scripts/fixtures/big.mjs', 5000);
  write('data/huge.json', 5000);
  fs.writeFileSync(path.join(dir, '.gitignore'), 'ignored/\n');
  write('ignored/huge.mjs', 5000);

  const baseline = buildBaseline(measure(dir).files, null);
  check('init baseline registers only files above 800 lines', () => {
    assert.deepEqual(baseline.files, { 'src/legacy-big.mjs': 1600, 'src/legacy-mid.mjs': 1000 });
  });
  check('clean tree passes; generated/vendor/fixture/json/ignored excluded', () => {
    assert.deepEqual(evaluate({ root: dir, baseline }).violations, []);
  });

  write('AGENTS.md', 401);
  write('src/new-big.mjs', 801);
  write('src/legacy-big.mjs', 1601);
  check('R3 and R5 violations detected, untracked new file included', () => {
    assert.deepEqual(rules(evaluate({ root: dir, baseline })), [
      'R3_AGENTS_LINE_LIMIT:AGENTS.md',
      'R5_LARGE_FILE_GREW:src/legacy-big.mjs',
      'R5_NEW_FILE_OVER_LIMIT:src/new-big.mjs',
    ]);
  });

  write('AGENTS.md', 400);
  write('src/new-big.mjs', 800);
  write('src/legacy-big.mjs', 1500);
  check('shrinking back to limits passes', () => {
    assert.deepEqual(evaluate({ root: dir, baseline }).violations, []);
  });

  const basePath = 'budget.json';
  fs.writeFileSync(path.join(dir, basePath), JSON.stringify(baseline));
  const logs = [];
  check('CLI write-baseline without --execute is a dry run', () => {
    assert.equal(main(['--root', dir, '--baseline', basePath, '--write-baseline'], (m) => logs.push(m)), 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, basePath), 'utf8')).files['src/legacy-big.mjs'], 1600);
  });
  write('src/legacy-mid.mjs', 1200);
  fs.rmSync(path.join(dir, 'src/legacy-mid.mjs'));
  check('CLI --execute tightens only (lowers, drops deleted, never adds)', () => {
    assert.equal(main(['--root', dir, '--baseline', basePath, '--write-baseline', '--execute'], (m) => logs.push(m)), 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, basePath), 'utf8')).files, { 'src/legacy-big.mjs': 1500 });
  });
  check('CLI check exit codes', () => {
    assert.equal(main(['--root', dir, '--baseline', basePath], (m) => logs.push(m)), 0);
    write('src/legacy-big.mjs', 1501);
    assert.equal(main(['--root', dir, '--baseline', basePath], (m) => logs.push(m)), 1);
    assert.equal(main(['--root', dir, '--baseline', 'missing.json'], (m) => logs.push(m)), 1);
    assert.equal(main(['--bogus'], (m) => logs.push(m)), 2);
  });

  write('src/legacy-big.mjs', 1500);
  write('docs/project-control/deployment-scope-stop-rules.md', 401);
  check('R3 deployment rules document line cap', () => {
    assert.deepEqual(rules(evaluate({ root: dir, baseline: JSON.parse(fs.readFileSync(path.join(dir, basePath), 'utf8')) })), [
      'R3_DOC_LINE_LIMIT:docs/project-control/deployment-scope-stop-rules.md',
    ]);
  });

  check('--staged checks only staged content; unstaged/untracked violations do not block', () => {
    const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.email=t@t', '-c', 'user.name=t', ...a]);
    write('src/ok.mjs', 10);
    git('add', 'src/ok.mjs');
    // deployment rules doc (401) and src/new-big.mjs remain unstaged/untracked over the limit.
    write('src/new-big.mjs', 900);
    assert.equal(main(['--root', dir, '--baseline', basePath, '--staged'], (m) => logs.push(m)), 0);
    git('add', 'src/new-big.mjs');
    assert.equal(main(['--root', dir, '--baseline', basePath, '--staged'], (m) => logs.push(m)), 1);
    // Staged content wins over the working tree: shrink on disk but keep the oversized index copy.
    write('src/new-big.mjs', 10);
    assert.equal(main(['--root', dir, '--baseline', basePath, '--staged'], (m) => logs.push(m)), 1);
    git('add', 'src/new-big.mjs');
    assert.equal(main(['--root', dir, '--baseline', basePath, '--staged'], (m) => logs.push(m)), 0);
  });
  console.log('STRUCTURE_BUDGET_TEST = PASS ' + passed + '/' + passed);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
