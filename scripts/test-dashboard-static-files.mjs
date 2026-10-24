import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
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
