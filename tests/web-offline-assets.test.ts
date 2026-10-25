import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { materializeRecordedAssets, safeLocalPath } from '../scripts/prepare-web-offline-assets.mjs';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), 'web-offline-assets-'));
  roots.push(root);
  const checkout = join(root, 'checkout');
  mkdirSync(checkout);
  const bytes = Buffer.from('private materializer contract fixture');
  const source = join(root, 'source.webp');
  writeFileSync(source, bytes);
  const asset = { path: 'public/ro/client/ui/fixture.webp', source, size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex') };
  return { root, checkout, bytes, source, asset, target: join(checkout, asset.path) };
};

describe('offline private asset preparation', () => {
  it.each(['prepare-web-offline-assets.mjs', 'test-canonical-web-offline.mjs'])('requires explicit sources at the %s CLI', (program) => {
    const file = fileURLToPath(new URL(`../scripts/${program}`, import.meta.url));
    const result = spawnSync(process.execPath, [file], {
      env: { ...process.env, WEB_OFFLINE_ASSET_SOURCES: '' },
      encoding: 'utf8', timeout: 30000, windowsHide: true,
    });
    expect(result.error).toBeUndefined();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('WEB_OFFLINE_ASSET_SOURCES');
    expect(result.stdout).not.toContain('"program":');
  }, 60000);

  it('preflight validates without writing and still checks sources on a repeated run', () => {
    const f = fixture();
    materializeRecordedAssets(f.checkout, [f.asset], { verifyOnly: true });
    expect(existsSync(f.target)).toBe(false);
    materializeRecordedAssets(f.checkout, [f.asset]);
    rmSync(f.source);
    expect(() => materializeRecordedAssets(f.checkout, [f.asset])).toThrow();
    expect(readFileSync(f.target)).toEqual(f.bytes);
  });

  it('materializes exact recorded bytes and is idempotent', () => {
    const f = fixture();
    expect(materializeRecordedAssets(f.checkout, [f.asset])).toBe(1);
    expect(readFileSync(f.target)).toEqual(f.bytes);
    expect(materializeRecordedAssets(f.checkout, [f.asset])).toBe(0);
  });

  it.each(['missing', 'hash', 'size', 'conflict'])('rejects %s before writing any asset', (failure) => {
    const f = fixture();
    const second = { ...f.asset, path: 'public/ro/client/ui/second.webp', source: join(f.root, 'second.webp') };
    writeFileSync(second.source, f.bytes);
    if (failure === 'missing') rmSync(second.source);
    if (failure === 'hash') writeFileSync(second.source, Buffer.alloc(f.bytes.length));
    if (failure === 'size') second.size += 1;
    if (failure === 'conflict') {
      mkdirSync(join(f.checkout, 'public/ro/client/ui'), { recursive: true });
      writeFileSync(join(f.checkout, second.path), 'do not overwrite');
    }
    expect(() => materializeRecordedAssets(f.checkout, [f.asset, second])).toThrow();
    expect(existsSync(f.target)).toBe(false);
    if (failure === 'conflict') expect(readFileSync(join(f.checkout, second.path), 'utf8')).toBe('do not overwrite');
  });

  it.each(['../escape.webp', '/absolute.webp', 'public/../escape.webp', 'public\\escape.webp'])('rejects unsafe destination %s', (path) => {
    const f = fixture();
    expect(() => materializeRecordedAssets(f.checkout, [{ ...f.asset, path }])).toThrow();
    expect(existsSync(f.target)).toBe(false);
  });

  it.each(['source', 'target'])('rejects a dangling %s symlink without creating its external file', (side) => {
    const f = fixture();
    const external = join(f.root, 'private-assets/local-ingest/external.webp');
    mkdirSync(join(f.root, 'private-assets/local-ingest'), { recursive: true });
    const link = side === 'source' ? f.source : f.target;
    if (side === 'source') rmSync(f.source);
    else mkdirSync(join(f.checkout, 'public/ro/client/ui'), { recursive: true });
    writeFileSync(external, f.bytes);
    let failure: unknown;
    try {
      symlinkSync(external, link, 'file');
      expect(lstatSync(link).isSymbolicLink()).toBe(true);
      // Link rejection must precede guards that would resolve its target.
      expect(() => materializeRecordedAssets(f.checkout, [f.asset])).toThrow('asset_symlink_forbidden');
      expect(readFileSync(external)).toEqual(f.bytes);
      unlinkSync(external);
      // Win11 24H2+ libuv names the link and returns ENOENT for a dangling
      // target (GetFileInformationByName). Older Windows still lstats the link.
      // The directory entry must remain, and rejection must precede creation.
      expect(readdirSync(dirname(link))).toContain(basename(link));
      const dangling = lstatSync(link, { throwIfNoEntry: false });
      if (dangling !== undefined) expect(dangling.isSymbolicLink()).toBe(true);
      expect(() => materializeRecordedAssets(f.checkout, [f.asset])).toThrow('asset_symlink_forbidden');
      expect(existsSync(external)).toBe(false);
      // 22H2 lstats a dangling link. 24H2's GetFileInformationByName returns
      // ENOENT for that link alone while opendir still lists its name.
      // Force that shape here so both volumes exercise the same fail-closed rule.
      const hidden = link.toLowerCase();
      const missing = (value: string, options?: { throwIfNoEntry?: boolean }) => {
        if (String(value).toLowerCase() !== hidden) return lstatSync(value, options);
        const error = Object.assign(new Error(`ENOENT: no such file or directory, lstat '${value}'`), { code: 'ENOENT' });
        if (options?.throwIfNoEntry === false) return undefined;
        throw error;
      };
      expect(() => safeLocalPath(link, undefined, { lstatSync: missing })).toThrow('asset_symlink_forbidden');
      expect(existsSync(external)).toBe(false);
      expect(readdirSync(dirname(link))).toContain(basename(link));
    } catch (error) {
      failure = error;
    } finally {
      try {
        // Remove the link entry itself. On the 24H2 dangling-lstat ENOENT
        // volume, unlinkSync(link) is also ENOENT while the name remains.
        // rmSync deletes that entry; it must never touch the external file.
        let unlinked = false;
        try { unlinkSync(link); unlinked = true; }
        catch { unlinked = false; }
        if (!unlinked) rmSync(link, { force: true });
      } catch (error) {
        if (failure) console.error('symlink fixture cleanup failed:', error);
        else failure = error;
      }
    }
    if (failure) throw failure;
    if (readdirSync(dirname(link)).includes(basename(link))) throw Error('symlink fixture cleanup left the link');
    if (existsSync(external)) throw Error('symlink fixture cleanup must not recreate the external file');
  });

  it.each(['ghost-island-production', 'private-assets/local-ingest'])('rejects forbidden source and destination %s', (name) => {
    const f = fixture();
    const forbidden = join(f.root, name);
    mkdirSync(forbidden, { recursive: true });
    const source = join(forbidden, 'fixture.webp');
    writeFileSync(source, f.bytes);
    expect(() => materializeRecordedAssets(f.checkout, [{ ...f.asset, source }])).toThrow();
    expect(() => materializeRecordedAssets(forbidden, [f.asset])).toThrow();
  });
});
