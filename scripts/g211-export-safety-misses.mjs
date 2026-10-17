#!/usr/bin/env node
// G8L-211: turns dashboard logs into a miss list (character, field, time). The state-push safety net (state-sse.mjs) logs one
// JSON object per missed field: {"event":"g211.safety_miss","characterId":7,"field":"character.hp","serverValueHash":"...",
// "serverValue":"...","nativeValue":"...","detectedAt":"2026-10-16T04:00:00.000Z","epoch":"...","seq":1}. Any text before the first
// "{" of a line (a log prefix) is ignored; lines that are not safety misses are skipped.
// Usage: node scripts/g211-export-safety-misses.mjs <log...> [--format csv|json] [--out file]   (no file: read stdin)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const SAFETY_MISS_EVENT = 'g211.safety_miss';
export const COLUMNS = Object.freeze(['characterId', 'field', 'detectedAt', 'serverValueHash', 'serverValue', 'nativeValue']);

export function parseMisses(text) {
  const rows = [];
  for (const line of String(text).split(/\r?\n/)) {
    const start = line.indexOf('{"event":"' + SAFETY_MISS_EVENT + '"');
    if (start < 0) continue;
    try {
      const entry = JSON.parse(line.slice(start));
      if (entry.event === SAFETY_MISS_EVENT && entry.characterId !== undefined && entry.field && entry.detectedAt) rows.push(Object.fromEntries(COLUMNS.map((key) => [key, entry[key] ?? ''])));
    } catch {}
  }
  return rows.sort((a, b) => String(a.detectedAt).localeCompare(String(b.detectedAt)) || Number(a.characterId) - Number(b.characterId));
}

const cell = (value) => (/[",\r\n]/.test(String(value)) ? '"' + String(value).replaceAll('"', '""') + '"' : String(value));
export const toCsv = (rows) => [COLUMNS.join(','), ...rows.map((row) => COLUMNS.map((key) => cell(row[key])).join(','))].join('\n') + '\n';
export const toJson = (rows) => JSON.stringify(rows, null, 2) + '\n';

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const take = (flag) => { const i = args.indexOf(flag); if (i < 0) return null; const [, value] = args.splice(i, 2); return value; };
  const format = take('--format') ?? 'csv', out = take('--out');
  if (!['csv', 'json'].includes(format)) { console.error('--format must be csv or json'); process.exit(2); }
  const text = args.length ? args.map((file) => readFileSync(file, 'utf8')).join('\n') : readFileSync(0, 'utf8');
  const rows = parseMisses(text);
  const body = format === 'json' ? toJson(rows) : toCsv(rows);
  if (out) writeFileSync(out, body); else process.stdout.write(body);
  console.error(`g211-export-safety-misses: ${rows.length} miss(es)`);
}
