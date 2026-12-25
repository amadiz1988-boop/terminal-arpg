import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const generator = join(root, 'scripts/generate-dashboard-static-files.mjs');
const run = (...args) => spawnSync(process.execPath, [generator, ...args], {
  encoding: 'utf8', windowsHide: true, timeout: 30_000,
});

test('checked-in dashboard publication policy reproduces exactly (--check)', () => {
  const result = run('--check');
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('publication generator checks bytes, rejects drift, and writes a default-deny resolver', async () => {
  const fixture = mkdtempSync(join(tmpdir(), 'static-generator-'));
  const manifest = join(fixture, 'scripts/dashboard-static-files.json');
  const output = join(fixture, 'ops/ro-stack/dashboard-static-files.mjs');
  mkdirSync(join(fixture, 'scripts'), {recursive: true});
  mkdirSync(join(fixture, 'ops/ro-stack'), {recursive: true});
  writeFileSync(manifest, JSON.stringify({schemaVersion: 1, files: ['index.html', 'assets/film.mp4']}));
  try {
    const written = run('--root', fixture, '--write');
    assert.equal(written.status, 0, written.stdout + written.stderr);
    assert.equal(run('--root', fixture, '--check').status, 0);
    const {createDashboardStaticTarget} = await import(pathToFileURL(output).href);
    const webRoot = join(fixture, 'web');
    const target = createDashboardStaticTarget(webRoot);
    assert.equal(target(join(webRoot, 'index.html')), join(webRoot, 'index.html'));
    assert.equal(target(join(webRoot, 'assets/film.mp4')), join(webRoot, 'assets/film.mp4'));
    assert.equal(target(join(webRoot, 'private.mjs')), null);
    writeFileSync(output, readFileSync(output, 'utf8') + '\n// manual drift\n');
    const drift = run('--root', fixture, '--check');
    assert.equal(drift.status, 1, drift.stdout + drift.stderr);
    assert.match(drift.stdout + drift.stderr, /out of date/);
    assert.equal(run('--root', fixture, '--write').status, 0);
    assert.equal(run('--root', fixture, '--check').status, 0);
    writeFileSync(manifest, JSON.stringify({schemaVersion: 1, files: ['../private.mjs']}));
    assert.equal(run('--root', fixture, '--write').status, 1);
  } finally {rmSync(fixture, {recursive: true, force: true});}
});

// 清單漏列＝正式機回 404，本機測試卻照過（12/25 打招呼的三個檔就是這樣漏的；原本的測試只比清單和產出檔一不一致，沒看網頁實際載入哪些檔）
test('公開的程式 import 的檔，一定也在公開清單上（含動態 import）', async () => {
  const {default: ts} = await import('typescript');
  const {files} = JSON.parse(readFileSync(join(root, 'scripts/dashboard-static-files.json'), 'utf8')), listed = new Set(files), missing = [];
  let seen = 0;
  for (const file of files.filter(name => /\.m?js$/.test(name))) {
    const path = join(root, 'ops/ro-stack/dashboard', file);
    if (!existsSync(path)) continue; // 檔案在不在由 check-dashboard-static-presence.mjs 管
    for (const {fileName} of ts.preProcessFile(readFileSync(path, 'utf8'), true, true).importedFiles) {
      if (!/^(\.{0,2})\//.test(fileName)) continue;
      const target = new URL(fileName, `http://x/${file}`).pathname.slice(1);
      seen++; if (!listed.has(target)) missing.push(`${file} → ${target}`);
    }
  }
  assert.ok(seen > 200, `只看到 ${seen} 個 import`);
  assert.deepEqual(missing, []);
});
