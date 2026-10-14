// Source and target file access for the single-item deploy (G8L-216).
// Reads only the files an item names: no tree listing, no repo-wide grep, no history walk.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
export const fail = (code, details) => Object.assign(Error(code), { details });
export const twTime = (ms = Date.now()) => new Date(ms + 8 * 3600e3).toISOString().replace('Z', '+08:00');
export const normalize = (p) => String(p).replace(/\\/g, '/').replace(/^\.\//, '');

export function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw fail('GIT_FAILED', { args: args.slice(0, 3), stderr: String(r.stderr ?? '').slice(0, 300) });
  return r.stdout;
}

// One commit, read lazily in cat-file batches. Uncommitted or other-branch work never ships.
export function sourceAt(repo, ref = 'HEAD') {
  const sha = git(repo, ['rev-parse', '--verify', ref + '^{commit}']).trim();
  const cache = new Map();
  const load = (paths) => {
    const want = [...new Set(paths)].filter((p) => !cache.has(p));
    if (!want.length) return;
    const r = spawnSync('git', ['-C', repo, 'cat-file', '--batch'], { input: want.map((p) => `${sha}:${p}`).join('\n') + '\n', windowsHide: true, maxBuffer: 1024 * 1024 * 1024 });
    if (r.error || r.status !== 0) throw fail('GIT_FAILED', { args: ['cat-file'] });
    let at = 0;
    for (const p of want) {
      const nl = r.stdout.indexOf(10, at), head = r.stdout.toString('utf8', at, nl).split(' ');
      if (head[1] !== 'blob') { cache.set(p, null); at = nl + 1; continue; }
      const size = Number(head[2]);
      cache.set(p, r.stdout.subarray(nl + 1, nl + 1 + size));
      at = nl + 1 + size + 1;
    }
  };
  const buf = (p) => { load([p]); return cache.get(p); };
  return { sha, load, buf, has: (p) => buf(p) != null, text: (p) => buf(p)?.toString('utf8') ?? null };
}

// The item's files: an explicit list, or the name-status diff of one range (one PR / commit range).
export function rangeFiles(repo, range) {
  const parts = git(repo, ['diff', '--no-renames', '--name-status', '-z', range, '--']).split('\0').filter(Boolean);
  const out = [];
  for (let i = 0; i < parts.length; i += 2) out.push({ path: parts[i + 1], op: parts[i] === 'D' ? 'delete' : 'write' });
  return out;
}

export const safeRel = (p) => !!p && !p.includes('..') && !path.isAbsolute(p) && !/^[A-Za-z]:/.test(p) && !p.startsWith('/');

// Real-path confinement: the nearest existing part of root/p, with junctions and symlinks
// resolved, must stay inside the real root directory.
export function inside(root, p) {
  if (!safeRel(p)) return false;
  let real, base, cur = path.join(root, ...p.split('/'));
  try { base = fs.realpathSync(root); } catch { return false; }
  while (!fs.lstatSync(cur, { throwIfNoEntry: false })) cur = path.dirname(cur);
  try { real = fs.realpathSync(cur); } catch { return false; }
  const rel = path.relative(base, real);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function targetView(root) {
  const abs = (p) => path.join(root, ...p.split('/'));
  const buf = (p) => { try { return fs.readFileSync(abs(p)); } catch { return null; } };
  return { root, abs, buf, has: (p) => fs.existsSync(abs(p)), dirMissing: (p) => !fs.existsSync(path.dirname(abs(p))) };
}

// Atomic replace plus hash check. A running executable cannot be overwritten on Windows but can
// be renamed, so a refused rename first moves the live file aside and then moves the new one in.
export function swapFile(file, buf, asideTag = 'prev') {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.single-item.tmp';
  fs.writeFileSync(tmp, buf);
  try { fs.renameSync(tmp, file); } catch (e) {
    if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
    const aside = `${file}.${asideTag}.aside`;
    fs.rmSync(aside, { force: true });
    fs.renameSync(file, aside);
    fs.renameSync(tmp, file);
    try { fs.rmSync(aside, { force: true }); } catch { /* still mapped by the old process; removed next time */ }
  }
  const now = fs.readFileSync(file);
  if (sha256(now) !== sha256(buf)) throw fail('WRITE_HASH_MISMATCH', { path: file });
}

// Secrets the tool has loaded. Receipts and CLI output pass through redact(), so a loaded
// password or test account name never reaches stdout, logs or receipts.
const SECRETS = new Set();
export const addSecret = (v) => { if (v) SECRETS.add(String(v)); };
export function redact(text) {
  let out = String(text);
  for (const v of SECRETS) for (const form of new Set([v, encodeURIComponent(v), JSON.stringify(v).slice(1, -1)])) out = out.split(form).join('[REDACTED]');
  return out;
}
