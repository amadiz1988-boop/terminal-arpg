import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { TARGETS, loadJobTable, render } from '../../scripts/build-ro-job-table.mjs';
import { resolveJobName } from '../../ops/ro-stack/job-name-resolver.mjs';
import { jobBodySources } from '../../scripts/lib/ro-showcase-job-bodies.mjs';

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
// G8L-211 job-appearance-3rd: rebirth / third / expanded classes a live character can hold (4059 on production).
//   id/enum: rAthena mmo.hpp e_job; zh: twRO client msgstringtable.txt job-name block (lines 1630-1688);
//   key: roBrowser DB/Jobs/JobNameTable.js sprite (4001-4007 reuse first-job sprites, _T reuses the third-job sprite).
const THIRD: [string, string][] = [['盧恩騎士', 'runeknight'], ['咒術士', 'warlock'], ['遊俠', 'ranger'], ['大主教', 'archbishop'],
  ['機械工匠', 'mechanic'], ['十字斬首者', 'guillotinecross']];
const THIRD2: [string, string][] = [['皇家禁衛隊', 'royalguard'], ['妖術師', 'sorcerer'], ['宮廷樂師', 'minstrel'], ['浪姬舞者', 'wanderer'],
  ['修羅', 'sura'], ['基因學者', 'genetic'], ['魅影追蹤者', 'shadowchaser']];
const EXTRA: [number, string, string][] = [
  [4001, '進階初學者', 'novice'], [4002, '進階劍士', 'swordsman'], [4003, '進階魔法師', 'mage'], [4004, '進階弓箭手', 'archer'],
  [4005, '進階服事', 'acolyte'], [4006, '進階商人', 'merchant'], [4007, '進階盜賊', 'thief'], [4008, '騎士領主', 'lordknight'],
  [4009, '神官', 'highpriest'], [4010, '超魔導師', 'highwizard'], [4011, '神工匠', 'whitesmith'], [4012, '神射手', 'sniper'],
  [4013, '十字刺客', 'assassincross'], [4015, '聖殿十字軍', 'paladin'], [4016, '武術宗師', 'champion'], [4017, '智者', 'professor'],
  [4018, '神行太保', 'stalker'], [4019, '創造者', 'creator'], [4020, '搞笑藝人', 'clown'], [4021, '冷豔舞姬', 'gypsy'],
  [4047, '拳聖', 'stargladiator'], [4049, '悟靈士', 'soullinker'],
  ...THIRD.map(([zh, key], i): [number, string, string] => [4054 + i, zh, key]),
  ...THIRD.map(([zh, key], i): [number, string, string] => [4060 + i, zh, key]),
  ...THIRD2.map(([zh, key], i): [number, string, string] => [4066 + i, zh, key]),
  ...THIRD2.map(([zh, key], i): [number, string, string] => [4073 + i, zh, key]),
];
const MOUNT: [number, string, string][] = [[13, '騎士', 'knight'], [21, '十字軍', 'crusader'],
  [4014, '騎士領主', 'lordknight'], [4022, '聖殿十字軍', 'paladin'],
  ...(['runeknight', 'runeknight', 'royalguard', 'royalguard', 'ranger', 'ranger', 'mechanic', 'mechanic'])
    .map((key, i): [number, string, string] => [4080 + i, EXTRA.find(([, , k]) => k === key)![1], key])];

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
  const expected = [...OPEN, ...LEGACY, ...EXTRA, ...MOUNT];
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
    for (const [id] of [...OPEN, ...LEGACY, ...EXTRA]) if (!ids.includes(id)) out.push(`ranking lacks ${id}`);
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
    for (const [id, , key] of [...OPEN, ...LEGACY, ...EXTRA, ...MOUNT])
      for (const [sex, suffix] of [['M', 'male'], ['F', 'female']])
        expect(bodyFor(id, sex) ?? null).toBe(manifest.body[`${key}-${suffix}`] ?? null);
    expect(bodyFor(21, 'M')).not.toBe(manifest.body['taekwon-male']);
    expect(bodyFor(4046, 'M')).toBe(manifest.body['taekwon-male']);
  });

  // 12/01 G8L-211 急件：阿修羅關東煮（4059）在奧丁之眼／排行榜顯示「職業外觀製作中」＝body 層為 null。
  // Every class a character can hold draws a body and hair for each sex the RO client ships (roBrowser JobNameTable;
  // bard/clown/minstrel are male-only, dancer/gypsy/wanderer female-only).
  it('every rankable class, 4059 included, resolves a body and hair layer for every sex the client has', () => {
    const window: Record<string, Any> = {};
    vm.runInNewContext(readAll()[RESOLVER], { window });
    const maleOnly = new Set(['bard', 'clown', 'minstrel']), femaleOnly = new Set(['dancer', 'gypsy', 'wanderer']);
    const missing: string[] = [];
    for (const [id, , key] of [...OPEN, ...LEGACY, ...EXTRA, ...MOUNT])
      for (const sex of ['M', 'F']) {
        if ((sex === 'F' && maleOnly.has(key)) || (sex === 'M' && femaleOnly.has(key))) continue;
        const layers = window.roAssetResolver.resolvePaperDoll({ character: { classId: id, sex, hair: 1 }, equipment: [] }, manifest).layers;
        if (!layers.body?.stand?.src || !layers.hair?.stand) missing.push(`${id}${sex}`);
      }
    expect(missing).toEqual([]);
    const gx = window.roAssetResolver.resolvePaperDoll({ character: { classId: 4059, sex: 'M', hair: 1 }, equipment: [] }, manifest).layers;
    expect(gx.body).toBe(manifest.body['guillotinecross-male']);
    expect(gx.body).not.toBe(manifest.body['assassin-male']);
  });

  // Deploy contract: a body sheet the manifest points at is either in the deployed base release or in the job-body
  // private record with the same bytes (the ?v= prefix is the file's sha256), so the deployer can carry every one.
  it('every manifest body sheet is in the base release or the job-body private record with matching bytes', () => {
    const base = new Set(JSON.parse(readFileSync(new URL('docs/project-control/web-runtime-assets-manifest-v1.2.0.json', root), 'utf8'))
      .assets.map((a: Any) => a.relative_path));
    const record = JSON.parse(readFileSync(new URL('docs/project-control/showcase-job-bodies-v1-private-assets.json', root), 'utf8'));
    const rows = new Map(record.files.map((f: Any) => [`public/ro/client/showcase/body/${f.path}`, f]));
    const bad: string[] = [];
    for (const actions of Object.values(manifest.body) as Any[])
      for (const action of Object.values(actions) as Any[]) {
        const [path, query] = String(action.src).split('?');
        const rel = `public${path}`, row: Any = rows.get(rel);
        if (base.has(rel)) continue;
        if (!row || !row.sha256.startsWith(new URLSearchParams(query).get('v'))) bad.push(rel);
      }
    expect(bad).toEqual([]);
    expect(record.fileCount).toBe(record.files.length);
    expect(record.totalBytes).toBe(record.files.reduce((sum: number, f: Any) => sum + f.bytes, 0));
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

// The showcase body generator names sprites only through roBrowser JobNameTable and reads only the client's
// assumed-winner rows (fixture: no client bytes needed).
describe('job body sprite sources (scripts/lib/ro-showcase-job-bodies.mjs)', () => {
  function fixture(names: Record<number, string>, rows: [string, string][]) {
    const dir = mkdtempSync(join(tmpdir(), 'job-body-src-'));
    const jobsDir = join(dir, 'rb', 'src', 'DB', 'Jobs');
    mkdirSync(jobsDir, { recursive: true });
    // JobNameTable stores CP949 bytes as latin1 escapes; these fixture names are ASCII so latin1 = the name.
    writeFileSync(join(jobsDir, 'JobNameTable.js'), `export default ${JSON.stringify(names)};\n`);
    const header = 'cp949_b64,utf8_path,safe_path,source,size,sha256,type,priority,variant,assumed_winner';
    const lines = rows.map(([path, winner]) => `x,${path},${path},data0.grf,1,${'0'.repeat(64)},act,2,0,${winner}`);
    mkdirSync(join(dir, 'client'));
    writeFileSync(join(dir, 'client', 'MANIFEST.csv'), [header, ...lines].join('\n'));
    return { dir, clientRoot: join(dir, 'client'), robrowserRoot: join(dir, 'rb') };
  }
  const body = (sex: string, name: string, ext: string) => ['data', 'sprite', '인간족', '몸통', sex, `${name}_${sex}.${ext}`].join('\\');
  const both = (name: string, sexes = ['남', '여']): [string, string][] => sexes.flatMap((s) => [[body(s, name, 'act'), '1'], [body(s, name, 'spr'), '1']] as [string, string][]);

  it('shares one key per sprite, skips mounts, keeps only sexes the client has, ignores non-winner rows', async () => {
    const f = fixture({ 7: 'kn', 4030: 'kn', 13: 'peco', 19: 'bd' }, [...both('kn'), ...both('bd', ['남']), [body('여', 'bd', 'act'), '1'], [body('여', 'bd', 'spr'), '0']]);
    try {
      const out = await jobBodySources({ ...f, jobs: [{ id: 7, key: 'knight', kind: 'open' }, { id: 4030, key: 'knight', kind: 'trans' },
        { id: 13, key: 'knight', kind: 'mount' }, { id: 19, key: 'bard', kind: 'open' }] });
      expect([...out.keys()]).toEqual(['knight', 'bard']);
      expect(Object.keys(out.get('knight').sexes)).toEqual(['male', 'female']);
      expect(Object.keys(out.get('bard').sexes)).toEqual(['male']);
      expect(out.get('knight').sexes.male.act.path).toBe(join(f.clientRoot, 'extract', 'raw', 'data0', body('남', 'kn', 'act')));
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  });

  it('fails closed: one key on two sprites, a job missing from JobNameTable, a sprite the client lacks', async () => {
    const f = fixture({ 7: 'kn', 4008: 'lk', 8: 'pr' }, [...both('kn'), ...both('lk')]);
    try {
      await expect(jobBodySources({ ...f, jobs: [{ id: 7, key: 'knight', kind: 'open' }, { id: 4008, key: 'knight', kind: 'trans' }] })).rejects.toThrow(/兩個 sprite/);
      await expect(jobBodySources({ ...f, jobs: [{ id: 9, key: 'wizard', kind: 'open' }] })).rejects.toThrow(/JobNameTable 沒有 job 9/);
      await expect(jobBodySources({ ...f, jobs: [{ id: 8, key: 'priest', kind: 'open' }] })).rejects.toThrow(/客戶端沒有 priest/);
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  });
});
