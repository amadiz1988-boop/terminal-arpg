// Single source of truth for rAthena job id -> key / zh-TW name tables used by the Web.
// Source data: scripts/data/ro-job-table.json. Consumers keep literal tables (classic scripts and
// VM-sliced tests cannot import), but those literals are generated between job-table markers here.
// Usage: node scripts/build-ro-job-table.mjs --check | --write
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tablePath = join(root, 'scripts/data/ro-job-table.json');

export function loadJobTable() {
  const table = JSON.parse(readFileSync(tablePath, 'utf8'));
  if (table.schema !== 'ro-job-table-v1') throw new Error('unexpected job table schema');
  return table.jobs;
}

const ids = (jobs, pick) => jobs.filter(pick).map((job) => job.id).join(', ');
export const FORMATS = {
  names: (jobs, indent) => jobs.map((job) => `${indent}${job.id}: '${job.zh}',`),
  keys: (jobs, indent) => jobs.map((job) => `${indent}${job.id}: '${job.key}',`),
  ranking: (jobs, indent) => [`${indent}${ids(jobs, (job) => job.kind !== 'mount')},`],
  // Third classes have two ids with one name (reached from the second or from the rebirth class): the later id -> the first one.
  'same-name': (jobs, indent) => jobs.filter((job) => job.kind !== 'mount')
    .map((job, _, list) => [job.id, list.find((first) => first.zh === job.zh).id])
    .filter(([id, first]) => id !== first).map(([id, first]) => `${indent}${id}: ${first},`),
  fallback: (jobs, indent) => jobs.filter((job) => job.base !== undefined).map((job) => `${indent}${job.id}: ${job.base},`),
  legacy: (jobs, indent) => [`${indent}${ids(jobs, (job) => job.kind === 'legacy')}`],
};

export const TARGETS = [
  ['ops/ro-stack/dashboard/player-tables.js', ['names']],
  ['ops/ro-stack/dashboard/player-showcase.js', ['ranking', 'same-name']],
  ['ops/ro-stack/dashboard.mjs', ['ranking']],
  ['ops/ro-stack/player-stats-read.mjs', ['same-name']],
  ['ops/ro-stack/dashboard/ro-asset-resolver.js', ['keys']],
  ['ops/ro-stack/dashboard/job-change-ui.mjs', ['names']],
  ['ops/ro-stack/dashboard/appearance-paperdoll.mjs', ['fallback']],
  ['ops/ro-stack/openkore-plugins/status-export/status-export.pl', ['legacy']],
];

export function render(text, regions, jobs) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(eol);
  for (const region of regions) {
    const begin = lines.findIndex((line) => line.includes(`job-table:begin ${region}`));
    const end = lines.findIndex((line) => line.includes(`job-table:end ${region}`));
    if (begin < 0 || end <= begin) throw new Error(`missing job-table markers: ${region}`);
    const indent = lines[begin].match(/^\s*/)[0];
    lines.splice(begin + 1, end - begin - 1, ...FORMATS[region](jobs, indent));
  }
  return lines.join(eol);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  if (mode !== '--check' && mode !== '--write') throw new Error('usage: --check | --write');
  const jobs = loadJobTable();
  let stale = 0;
  for (const [file, regions] of TARGETS) {
    const path = join(root, file), before = readFileSync(path, 'utf8'), after = render(before, regions, jobs);
    if (before === after) continue;
    stale += 1;
    if (mode === '--write') writeFileSync(path, after);
    else console.error(`STALE ${file}`);
  }
  if (mode === '--check' && stale) process.exit(1);
  console.log(mode === '--write' ? `wrote ${stale} file(s)` : 'job table up to date');
}
