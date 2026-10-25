import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { materializeRecordedAssets, safeLocalPath } from '../scripts/prepare-web-offline-assets.mjs';

const roots: string[] = [];
const links: string[] = [];
afterEach(() => {
  // Remove link entries directly before recursive cleanup; Windows can hide
  // dangling entries from lstat even though they still keep a directory busy.
  for (const link of links.splice(0)) rmSync(link, { force: true });
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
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

  it('rejects a hidden dangling link by native path identity, including Windows 8.3 aliases', () => {
    // E: has 8dot3 disabled. Use the system volume for the Windows alias fixture.
    const base = process.platform === 'win32' ? join(homedir(), 'AppData/Local/Temp') : tmpdir();
    const root = mkdtempSync(join(base, 'web-offline-alias-'));
    roots.push(root);
    const link = join(root, 'long-dangling-symlink-name.webp');
    const external = join(root, 'external.webp');
    links.push(link);
    symlinkSync(external, link, 'file');
    let shortLink = link;
    if (process.platform === 'win32') {
      const listing = spawnSync('cmd.exe', ['/d', '/c', 'dir', '/x', '/a', root], {
        encoding: 'utf8', timeout: 10000, windowsHide: true,
      });
      expect(listing.error).toBeUndefined();
      expect(listing.status).toBe(0);
      const alias = listing.stdout.match(/\b[A-Z0-9_-]+~\d+\.WEB\b/i)?.[0];
      expect(alias).toBeDefined();
      shortLink = join(root, alias!);
    }
    expect(() => safeLocalPath(shortLink, undefined, {
      lstatSync: (value: string, options: { throwIfNoEntry: boolean }) =>
        value === shortLink ? undefined : lstatSync(value, options),
    })).toThrow('asset_symlink_forbidden');
    expect(existsSync(external)).toBe(false);
  }, 30000);

  it.each(['EACCES', 'EMFILE', 'EIO'])('rejects a hidden dangling link even when directory enumeration fails with %s', (code) => {
    const f = fixture();
    const external = join(f.root, 'external.webp');
    rmSync(f.source);
    links.push(f.source);
    symlinkSync(external, f.source, 'file');
    expect(() => safeLocalPath(f.source, undefined, {
      lstatSync: (value: string, options: { throwIfNoEntry: boolean }) =>
        value === f.source ? undefined : lstatSync(value, options),
      opendirSync: () => { throw Object.assign(new Error(code), { code }); },
    })).toThrow('asset_symlink_forbidden');
    expect(existsSync(external)).toBe(false);
  });

  it('rejects a symlink returned by the second lstat after missing-path queries', () => {
    const f = fixture();
    const external = join(f.root, 'external.webp');
    rmSync(f.source);
    links.push(f.source);
    symlinkSync(external, f.source, 'file');
    // Capture actual link Stats while its target exists, independently of the
    // volume-specific dangling lstat behavior.
    writeFileSync(external, f.bytes);
    const linkInfo = lstatSync(f.source);
    unlinkSync(external);
    let calls = 0;
    expect(() => safeLocalPath(f.source, undefined, {
      lstatSync: (value: string, options: { throwIfNoEntry: boolean }) => {
        if (value !== f.source) return lstatSync(value, options);
        return ++calls === 1 ? undefined : linkInfo;
      },
      readlinkSync: () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); },
    })).toThrow('asset_symlink_forbidden');
    expect(existsSync(external)).toBe(false);
  });

  it('materializes a genuinely absent differently-cased file in a case-sensitive directory', () => {
    const f = fixture();
    const parent = dirname(f.target);
    mkdirSync(parent, { recursive: true });
    if (process.platform === 'win32') {
      const setup = spawnSync('fsutil.exe', ['file', 'setCaseSensitiveInfo', parent, 'enable'], {
        encoding: 'utf8', timeout: 10000, windowsHide: true,
      });
      expect(setup.error).toBeUndefined();
      expect(setup.status, setup.stdout + setup.stderr).toBe(0);
    }
    const sibling = join(parent, 'FIXTURE.webp');
    writeFileSync(sibling, 'preserve case-sensitive sibling');
    expect(lstatSync(f.target, { throwIfNoEntry: false })).toBeUndefined();
    expect(materializeRecordedAssets(f.checkout, [f.asset])).toBe(1);
    expect(readFileSync(f.target)).toEqual(f.bytes);
    expect(readFileSync(sibling, 'utf8')).toBe('preserve case-sensitive sibling');
  }, 30000);

  it.each(['EACCES', 'EMFILE', 'EIO', 'EINVAL'])('fails closed when the native link query fails with %s', (code) => {
    const f = fixture();
    expect(() => safeLocalPath(f.target, undefined, {
      readlinkSync: () => { throw Object.assign(new Error(code), { code }); },
    })).toThrow(code);
    expect(existsSync(f.target)).toBe(false);
  });

  it.each(['EACCES', 'EIO'])('fails closed when lstat fails with %s', (code) => {
    const f = fixture();
    expect(() => safeLocalPath(f.target, undefined, {
      lstatSync: () => { throw Object.assign(new Error(code), { code }); },
    })).toThrow(code);
    expect(existsSync(f.target)).toBe(false);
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
