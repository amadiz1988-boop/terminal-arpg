import {mkdirSync, lstatSync, openSync, closeSync, fstatSync, readSync, writeSync, fsyncSync, unlinkSync, constants} from 'node:fs';
import {resolve, dirname, isAbsolute, join} from 'node:path';
const CAP = 16 * 1024 * 1024, RECORD = 64 * 1024;
const sensitive = /password|passwd|cookie|authorization|token|secret/i;
export function credentialSafe(value, reject = false) {
  return JSON.parse(JSON.stringify(value, (key, item) => {
    if (!sensitive.test(key)) return item;
    if (reject) throw Error('CREDENTIAL_ARGUMENT');
    return '[REDACTED]';
  }));
}
// CLI-owned evidence, not an authenticated central log. One writer; offline readers need no lock.
export class AdminAudit {
  stat(path) {return lstatSync(path);}
  constructor(directory) {
    if (!directory || !isAbsolute(directory)) throw Error('AUDIT_REQUIRED');
    this.directory = resolve(directory); this.path = join(this.directory, 'journal.jsonl'); this.reserved = 0;
    this.check(dirname(this.directory));
    try {mkdirSync(this.directory, {mode: 0o700});} catch (e) {if (e.code !== 'EEXIST') throw e;}
    this.check(this.directory);
  }
  check(path) {
    for (let current = path; ; current = dirname(current)) {
      const stat = this.stat(current);
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('AUDIT_UNSAFE');
      if (current === this.directory && process.platform !== 'win32' && (stat.mode & 0o077)) throw Error('AUDIT_UNSAFE');
      if (current === dirname(current)) break;
    }
  }
  open(flags) {
    this.check(this.directory);
    try {
      const stat = this.stat(this.path);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1) throw Error('AUDIT_UNSAFE');
    } catch (e) {if (e.code !== 'ENOENT') throw e;}
    const fd = openSync(this.path, flags | (constants.O_NOFOLLOW ?? 0), 0o600), stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || process.platform !== 'win32' && (stat.mode & 0o077)) {
      closeSync(fd); throw Error('AUDIT_UNSAFE');
    }
    return fd;
  }
  query(limit = 100) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw Error('AUDIT_LIMIT');
    let fd;
    try {fd = this.open(constants.O_RDONLY);} catch (e) {if (e.code === 'ENOENT') return []; throw e;}
    try {
      const size = fstatSync(fd).size;
      if (size > CAP) throw Error('AUDIT_FULL');
      const buffer = Buffer.alloc(size), bytes = readSync(fd, buffer, 0, size, 0), text = buffer.toString('utf8', 0, bytes);
      const lines = text.split('\n'), partial = lines.pop();
      const rows = lines.slice(-limit).map(line => {
        if (Buffer.byteLength(line) >= RECORD) throw Error('AUDIT_RECORD_TOO_LARGE');
        return JSON.parse(line);
      });
      if (partial) rows.push({event: 'audit_incomplete', status: 'UNKNOWN'});
      return rows.slice(-limit);
    } finally {closeSync(fd);}
  }
  start(meta) {
    meta = credentialSafe(meta);
    const encode = fields => Buffer.from(JSON.stringify({...meta, ...credentialSafe(fields), timestamp: new Date().toISOString()}) + '\n');
    if (encode({event: 'intent', status: 'INTENT'}).length > RECORD) throw Error('AUDIT_RECORD_TOO_LARGE');
    if (this.fd === undefined) {
      this.check(this.directory);
      this.lockPath = join(this.directory, '.writer');
      try {this.lock = openSync(this.lockPath, 'wx', 0o600);} catch {throw Error('AUDIT_WRITER_LOCKED');}
      try {this.fd = this.open(constants.O_APPEND | constants.O_CREAT | constants.O_RDWR);} catch (e) {this.close(); throw e;}
    }
    const size = fstatSync(this.fd).size;
    if (size + this.reserved + 8 * RECORD > CAP) throw Error('AUDIT_FULL');
    if (size) {const last = Buffer.alloc(1); readSync(this.fd, last, 0, 1, size - 1); if (last[0] !== 10) throw Error('AUDIT_INCOMPLETE');}
    let remaining = 8 * RECORD; this.reserved += remaining;
    const operation = {meta, write: fields => {
      this.check(this.directory);
      const stat = this.stat(this.path), opened = fstatSync(this.fd);
      if (stat.isSymbolicLink() || stat.ino !== opened.ino || stat.dev !== opened.dev || stat.nlink !== 1) throw Error('AUDIT_UNSAFE');
      const buffer = encode(fields);
      if (buffer.length > RECORD || buffer.length > remaining) throw Error('AUDIT_RECORD_TOO_LARGE');
      if (opened.size + buffer.length > CAP) throw Error('AUDIT_FULL');
      let offset = 0;
      while (offset < buffer.length) offset += writeSync(this.fd, buffer, offset, buffer.length - offset);
      fsyncSync(this.fd); remaining -= buffer.length; this.reserved -= buffer.length;
    }, release: () => {this.reserved -= remaining; remaining = 0;}};
    try {operation.write({event: 'intent', status: 'INTENT'});} catch (e) {operation.release(); throw e;}
    return operation;
  }
  close() {
    if (this.fd !== undefined) {closeSync(this.fd); this.fd = undefined;}
    if (this.lock !== undefined) {closeSync(this.lock); this.lock = undefined; unlinkSync(this.lockPath);}
  }
}
