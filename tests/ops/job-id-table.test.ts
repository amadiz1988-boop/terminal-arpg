import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { TARGETS, loadJobTable, render } from '../../scripts/build-ro-job-table.mjs';
import { resolveJobName } from '../../ops/ro-stack/job-name-resolver.mjs';

// G8L-211 jobid-table: every Web job id table follows rAthena e_job and Native's open jobs.
// Independent oracle (not read from the table under test):
//   id/enum: rAthena src/common/mmo.hpp e_job (JOB_KNIGHT2=13, JOB_CRUSADER2=21, JOB_TAEKWON=4046)
//   zh/open ids: Native conf/world_tree_job_change.json rules (currentJob/nextJob, displayNameZh)
const OPEN: [number, string, string][] = [
  [0, '初心者', 'novice'], [1, '劍士', 'swordsman'], [2, '魔法師', 'mage'], [3, '弓箭手', 'archer'],
  [4, '服事', 'acolyte'], [5, '商人', 'merchant'], [6, '盜賊', 'thief'], [7, '騎士', 'knight'],
  [8, '祭司', 'priest'], [9, '巫師', 'wizard'], [10, '鐵匠', 'blacksmith'], [11, '獵人', 'hunter'],
  [12, '刺客', 'assassin'], [14, '十字軍', 'crusader'], [15, '武道家', 'monk'], [16, '賢者', 'sage'],
  [17, '流氓', 'rogue'], [18, '鍊金術師', 'alchemist'], [19, '吟遊詩人', 'bard'], [20, '舞孃', 'dancer'],
];
const LEGACY: [number, string, string][] = [
  [23, '超級初心者', 'supernovice'], [24, '神槍手', 'gunslinger'], [25, '忍者', 'ninja'], [4046, '跆拳', 'taekwon'],
];
const MOUNT: [number, string, string][] = [[13, '騎士', 'knight'], [21, '十字軍', 'crusader']];

const root = new URL('../../', import.meta.url);
const TARGET_LIST = TARGETS as [string, string[]][];
const APP = 'ops/ro-stack/dashboard/app.js';
const DASH = 'ops/ro-stack/dashboard.mjs';
const RESOLVER = 'ops/ro-stack/dashboard/ro-asset-resolver.js';
const CHANGE_UI = 'ops/ro-stack/dashboard/job-change-ui.mjs';
const PERL = 'ops/ro-stack/openkore-plugins/status-export/status-export.pl';
const TABLE = 'scripts/data/ro-job-table.json';
const FILES = [...new Set(TARGET_LIST.map(([file]) => file)), TABLE];
const readAll = (): Record<string, string> =>
  Object.fromEntries(FILES.map((f) => [f, readFileSync(new URL(f, root), 'utf8').replace(/\r\n/g, '\n')]));
const manifest = JSON.parse(readFileSync(new URL('public/ro/client/showcase/manifest.json', root), 'utf8'));

// oxlint-disable-next-line no-explicit-any
type Any = any;
const slice = (src: string, from: string, to: string) => {
  const start = src.indexOf(from);
  const end = src.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`missing ${from}`);
  return src.slice(start, end);
};
const evalExpr = (code: string): Any => vm.runInNewContext(`(${code})`);
// "const x = Object.freeze({ ... " up to `close` -> the object literal value.
const objectAfter = (src: string, decl: string, close: string): Any =>
  evalExpr(slice(src, decl, close).replace(/^[^{]*/, '').replace(/[,;)\s]*$/, ''));
const idList = (src: string, decl: string): number[] =>
  [...evalExpr(slice(src, decl, ']);').replace(/^[^[]*/, '') + ']')];

// Everything a violation can hide in, computed from source text so mutants can be applied in memory.
function violations(files: Record<string, string>): string[] {
  const out: string[] = [];
  const table = JSON.parse(files[TABLE]).jobs as { id: number; enum: string; key: string; zh: string }[];
  const byId = new Map(table.map((job) => [job.id, job]));
  const expected = [...OPEN, ...LEGACY, ...MOUNT];
  for (const [id, zh, key] of expected) {
    const row = byId.get(id);
    if (!row || row.zh !== zh || row.key !== key) out.push(`table row ${id} is ${JSON.stringify(row)}`);
  }
  if (byId.get(21)?.enum !== 'JOB_CRUSADER2' || byId.get(4046)?.enum !== 'JOB_TAEKWON') out.push('enum names');
  if (table.length !== expected.length) out.push('extra table rows');

  const names = objectAfter(files[APP], 'const jobNames = {', '  firstJobs = {');
  const appKeys = objectAfter(files[APP], 'const showcaseJobKeys = Object.freeze({', 'const showcaseActionLabels');
  const resolverKeys = objectAfter(files[RESOLVER], 'const jobBodyKeys = Object.freeze({', '  const normalize');
  const uiNames = objectAfter(files[CHANGE_UI], 'export const JOB_NAMES = Object.freeze({', 'export const jobName');
  for (const [id, zh, key] of expected) {
    if (names[id] !== zh) out.push(`app.js jobNames[${id}]=${String(names[id])}`);
    if (appKeys[id] !== key) out.push(`app.js showcaseJobKeys[${id}]=${String(appKeys[id])}`);
    if (resolverKeys[id] !== key) out.push(`resolver jobBodyKeys[${id}]=${String(resolverKeys[id])}`);
    if (uiNames[id] !== zh) out.push(`job-change-ui JOB_NAMES[${id}]=${String(uiNames[id])}`);
  }
  for (const ids of [idList(files[APP], 'const rankingJobIds'), idList(files[DASH], 'const rankingClassIds')]) {
    for (const [id] of [...OPEN, ...LEGACY]) if (!ids.includes(id)) out.push(`ranking lacks ${id}`);
    for (const [id] of MOUNT) if (ids.includes(id)) out.push(`ranking offers mount id ${id}`);
  }
  const firstJobIds = idList(files[DASH], 'const allowedFirstJobIds');
  if (firstJobIds.includes(21) || !firstJobIds.includes(4046)) out.push(`allowedFirstJobIds ${firstJobIds.join()}`);
  if (!/job-table:begin legacy\n\s*23, 24, 25, 4046\n/.test(files[PERL])) out.push('perl eden legacy ids');

  const jobs = loadJobTable();
  for (const [file, regions] of TARGET_LIST)
    if (render(files[file], regions, jobs) !== files[file]) out.push(`${file} drifted from the job table`);
  return out;
}

describe('G8L-211 job id table', () => {
  it('every open job id has its zh-TW name and the right key in every consumer; 21 is not taekwon', () => {
    expect(violations(readAll())).toEqual([]);
    const table = loadJobTable() as Any[];
    expect(table.find((job) => job.id === 21)).toMatchObject({ enum: 'JOB_CRUSADER2', key: 'crusader', zh: '十字軍' });
    expect(table.filter((job) => job.key === 'taekwon').map((job) => job.id)).toEqual([4046]);
  });

  it('the resolver draws the crusader body for rAthena id 21 (knight for 13), taekwon only for 4046', () => {
    const window: Record<string, Any> = {};
    vm.runInNewContext(readAll()[RESOLVER], { window });
    const bodyFor = (classId: number, sex: string) =>
      window.roAssetResolver.resolvePaperDoll({ character: { classId, sex, hair: 1 }, equipment: [] }, manifest).layers.body;
    for (const [id, , key] of [...OPEN, ...LEGACY, ...MOUNT])
      for (const [sex, suffix] of [['M', 'male'], ['F', 'female']])
        expect(bodyFor(id, sex) ?? null).toBe(manifest.body[`${key}-${suffix}`] ?? null);
    expect(bodyFor(21, 'M')).not.toBe(manifest.body['taekwon-male']);
    expect(bodyFor(4046, 'M')).toBe(manifest.body['taekwon-male']);
  });

  it('server and skill-tree names agree with the open job list', () => {
    const skillTrees = JSON.parse(readFileSync(new URL('public/ro/data/skill-trees.json', root), 'utf8'));
    for (const [id, zh] of [...OPEN, ...LEGACY]) {
      expect(resolveJobName(id)).toBe(zh);
      expect(skillTrees.jobs[String(id)].name).toBe(zh);
    }
    expect(resolveJobName(21)).toBeNull();
  });

  it('mutants are caught: 21 back to taekwon, dropped second jobs, drifted literals', () => {
    const base = readAll();
    const mutants: [string, string, string, string][] = [
      ['table 21 key', TABLE, '"enum": "JOB_CRUSADER2",\n      "key": "crusader"', '"enum": "JOB_CRUSADER2",\n      "key": "taekwon"'],
      ['app.js keys 21', APP, "  21: 'crusader',", "  21: 'taekwon',"],
      ['app.js names 21', APP, "    21: '十字軍',", "    21: '跆拳',"],
      ['app.js names lose a second job', APP, "    15: '武道家',\n", ''],
      ['resolver keys 21', RESOLVER, "    21: 'crusader',", "    21: 'taekwon',"],
      ['job-change-ui monk name', CHANGE_UI, "15: '武道家'", "15: '武僧'"],
      ['dashboard ranking offers 21', DASH, '  0, 1, 2, 3, 4, 5, 6, 7,', '  0, 1, 2, 3, 4, 5, 6, 21, 7,'],
      ['first-job ids keep 21', DASH, '  1, 2, 3, 4, 5, 6, 23,', '  1, 2, 3, 4, 5, 6, 21, 23,'],
      ['perl eden keeps 21', PERL, '    23, 24, 25, 4046\n', '    21, 23, 24, 25, 4046\n'],
    ];
    for (const [label, file, from, to] of mutants) {
      expect(base[file], `${label}: anchor`).toContain(from);
      const mutated = { ...base, [file]: base[file].replace(from, () => to) };
      expect(violations(mutated).length, label).toBeGreaterThan(0);
    }
  });
});
