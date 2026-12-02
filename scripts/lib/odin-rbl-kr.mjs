// G8L-211 A1 R3: the Korean client (ro-client-full/kr-feb2026) fills the names the Taiwan client lacks; Taiwan first, as MANIFEST-UNIFIED.csv
// orders its roots (tw, kr-grf, kr-loose). Legacy asks one name and takes the first archive that holds it (Core/FileManager.js:199-300 search
// order over the GRFs); here the order is Taiwan's rows, then the Korean GRFs' unshadowed rows, then the Korean loose files.
// The Korean manifest names files in UTF-8; Legacy's key is the cp949 bytes read as latin1 (rbl-client-static.mjs rblKey), so each name goes
// back to cp949 through the reverse of the decoder the repo already reads cp949 with (scripts/lib/ro-rbl-source.mjs:39, TextDecoder 'euc-kr').
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rblKey } from '../../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { sha256 } from './odin-rbl-assets.mjs';

export const KR_DIR = 'kr-feb2026';

let reverse = null;
// Every two-byte cp949 code (lead 0x81-0xfe, trail 0x41-0xfe) decoded once; a character's first code wins.
function table() {
  if (reverse) return reverse;
  reverse = new Map();
  const decoder = new TextDecoder('euc-kr', { fatal: true });
  for (let lead = 0x81; lead <= 0xfe; lead++) for (let trail = 0x41; trail <= 0xfe; trail++) {
    let char;
    try { char = decoder.decode(Uint8Array.of(lead, trail)); } catch { continue; }
    if (char.length === 1 && char !== '�' && !reverse.has(char)) reverse.set(char, String.fromCharCode(lead, trail));
  }
  return reverse;
}

// A UTF-8 name as Legacy's latin1 cp949 string, or null when a character has no cp949 code.
export function cp949Latin1(text) {
  let out = '';
  for (const char of text) {
    if (char.charCodeAt(0) < 0x80) { out += char; continue; }
    const code = table().get(char);
    if (!code) return null;
    out += code;
  }
  return out;
}

// RFC 4180 fields (a quoted field may hold commas).
export function csvFields(line) {
  const fields = [];
  for (let i = 0; i <= line.length;) {
    if (line[i] === '"') {
      let value = '', j = i + 1;
      for (; j < line.length; j++) {
        if (line[j] === '"' && line[j + 1] === '"') { value += '"'; j++; } else if (line[j] === '"') break; else value += line[j];
      }
      fields.push(value);
      i = j + 2;
    } else {
      const end = line.indexOf(',', i);
      fields.push(line.slice(i, end < 0 ? line.length : end));
      i = end < 0 ? line.length + 1 : end + 1;
    }
  }
  return fields;
}

// Adds the Korean rows whose key the manifest lacks. Answers { added, unencodable } and folds the Korean manifests into manifest.sha256 / count.
export function addKoreanRows(manifest, clientRoot) {
  const root = join(clientRoot, KR_DIR);
  const sources = [['MANIFEST-KR.csv', 'raw'], ['MANIFEST-KR-loose.csv', 'loose']];
  let added = 0, unencodable = 0;
  const digests = [manifest.sha256];
  for (const [name, dir] of sources) {
    const bytes = readFileSync(join(root, name));
    digests.push(sha256(bytes));
    for (const line of bytes.toString('utf8').replace(/^﻿/, '').split(/\r?\n/).slice(1)) {
      if (!line) continue;
      const [source, path, size, sha, , shadowedBy] = csvFields(line);
      manifest.count++;
      if (shadowedBy) continue; // an earlier Korean GRF holds the same name: that row is the one in raw/
      const latin1 = cp949Latin1(path);
      if (latin1 === null) { unencodable++; continue; }
      const key = rblKey(latin1);
      if (manifest.rows.has(key)) continue;
      manifest.rows.set(key, { path, safe: null, source: `${KR_DIR}/${source}`, size: Number(size), sha256: sha, winner: true, file: join(root, dir, ...path.split('/')) });
      added++;
    }
  }
  manifest.sha256 = sha256(Buffer.from(digests.join('\n')));
  return { added, unencodable };
}
