import {afterEach, describe, expect, it} from 'vitest';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';

// Keep the actual CLI module on Node's loader path, including registerHooks mutation runs.
const {checkDashboardStaticPresence} = createRequire(import.meta.url)('../../scripts/check-dashboard-static-presence.mjs');

const roots: string[] = [];
afterEach(() => {for (const root of roots.splice(0)) rmSync(root, {recursive: true, force: true});});

describe('static publication file presence', () => {
  it('checks every exact path and rejects nonexistent paths and directories, not just bad extensions', () => {
    const root = mkdtempSync(join(tmpdir(), 'static-presence-'));
    roots.push(root);
    mkdirSync(join(root, 'assets'));
    writeFileSync(join(root, 'index.html'), 'page');
    writeFileSync(join(root, 'assets/film.hash.mp4'), 'media');
    mkdirSync(join(root, 'directory.jpg'));
    const manifest = {files: ['index.html', 'assets/film.hash.mp4', 'assets/film.mp4', 'directory.jpg', 'missing.mjs']};
    const result = checkDashboardStaticPresence(root, manifest);
    expect(result.total).toBe(5);
    expect(result.rows.map((row: {file: string}) => row.file)).toEqual(manifest.files);
    expect(result.missing.map((row: {file: string}) => row.file)).toEqual(['assets/film.mp4', 'directory.jpg', 'missing.mjs']);
    expect(checkDashboardStaticPresence(root, {files: ['index.html', 'assets/film.hash.mp4']}).missing).toEqual([]);
  });
});
