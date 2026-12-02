#!/usr/bin/env node
// G8L-211 G2 素材完整性紅線：Native 可推外觀值全集（scripts/data/look-universe.json）× 各畫面素材庫的鍵快照（scripts/data/asset-keys/*.json）
// → 每個 畫面×類別 的有／缺。缺件數寫在基準檔 scripts/data/asset-coverage-baseline.json，只准減：變多、或出現基準裡沒有的新缺件就紅。
// 「原廠無」（客戶端也沒有這個檔，scripts/data/asset-coverage-original-absent.json）另列，不算缺。
// 用法：
//   node scripts/check-asset-coverage.mjs                  檢查（CI）
//   node scripts/check-asset-coverage.mjs --report         另外印出各畫面×類別的完整表
//   （--keys-dir <目錄>、--baseline <檔> 改讀別處的鍵快照／基準，測試用）
//   node scripts/check-asset-coverage.mjs --write-baseline 缺件變少時下修基準（變多會拒絕；基準不存在時用 --init 建立）
//   RO_CLIENT_FULL=<ro-client-full> [RO_CLIENT_KR=<kr client>] node scripts/check-asset-coverage.mjs --write-absent   重產「原廠無」清單（本機，需客戶端清單）
// 原廠對照：原廠客戶端整包 GRF 保證路徑都在（roBrowserLegacy FileManager.js:199-238）；網頁只能打包子集，本檢查代替那個保證。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { KEYS_DIR, listKeyFiles, readKeys, rblKeys, showcaseKeys } from './lib/asset-coverage-keys.mjs';
import { LIBRARIES, PATHS, baselineOf, compareBaseline, computeAbsent, computeCoverage, loadContext, rblKey } from './lib/asset-coverage.mjs';
import { payloadOf } from './lib/odin-rbl-assets.mjs';

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, ''));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** 登記表＋快照新鮮度。回傳問題清單。 */
export function checkSnapshots({ keysDir = KEYS_DIR } = {}) {
  const problems = [], files = listKeyFiles(keysDir);
  for (const f of files) if (!LIBRARIES[f]) problems.push(`鍵快照 ${f}.json 沒有登記在 scripts/lib/asset-coverage.mjs 的 LIBRARIES（新素材庫要先登記它被哪些畫面讀）`);
  for (const f of Object.keys(LIBRARIES)) if (!files.includes(f)) problems.push(`缺鍵快照 ${f}.json（${LIBRARIES[f].what}）：由該庫的產生器寫出`);
  if (problems.length) return problems;
  // showcase、rbl 的來源（manifest、record）已提交：用它們重算快照，不一致＝產生器改了素材卻沒更新快照。
  if (existsSync(PATHS.showcaseManifest) && !same(readKeys('showcase', keysDir), showcaseKeys(readJson(PATHS.showcaseManifest))))
    problems.push('showcase 鍵快照與 public/ro/client/showcase/manifest.json 不一致：重跑 build-ro-character-showcase.mjs 或 node scripts/check-asset-coverage.mjs --write-keys');
  const rec = existsSync(PATHS.rblRecord) ? readJson(PATHS.rblRecord) : null;
  if (rec && !same(readKeys('rbl', keysDir), rblKeys(JSON.parse(payloadOf(rec).index), rec)))
    problems.push('rbl 鍵快照與 docs/project-control/odin-rbl-v1-private-assets.json 不一致：重跑 generate-odin-rbl-assets.mjs --write 或 --write-keys');
  return problems;
}

export function absentProblems(ctx) {
  if (!ctx.absent) return ['缺 scripts/data/asset-coverage-original-absent.json（原廠無清單）：RO_CLIENT_FULL=… node scripts/check-asset-coverage.mjs --write-absent'];
  if (!same(ctx.absent.universeSources, ctx.uni.sources) || !same(ctx.absent.clientSources, ctx.client.sources))
    return ['原廠無清單比全集或客戶端表舊（sources 不同）：重跑 --write-absent'];
  return [];
}

function clientLookup() {
  const root = process.env.RO_CLIENT_FULL;
  if (!root) throw new Error('--write-absent 需要 RO_CLIENT_FULL=<ro-client-full（含 MANIFEST.csv）>');
  const tw = new Set();
  const lines = readFileSync(`${root}/MANIFEST.csv`, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n').split('\n');
  const cB64 = lines[0].split(',').indexOf('cp949_b64');
  for (let i = 1; i < lines.length; i++) if (lines[i]) tw.add(rblKey(Buffer.from(lines[i].split(',')[cB64], 'base64').toString('latin1')));
  const kr = new Set(), krRoot = process.env.RO_CLIENT_KR;
  if (krRoot && existsSync(`${krRoot}/MANIFEST.csv`))
    for (const l of readFileSync(`${krRoot}/MANIFEST.csv`, 'utf8').replace(/\r\n/g, '\n').split('\n').slice(1)) if (l) kr.add(l.split(',')[0].replaceAll('\\', '/').toLowerCase());
  const dec = new TextDecoder('euc-kr');
  return { names: clientNames(root), has: (latin) => tw.has(rblKey(latin)) || kr.has(dec.decode(Buffer.from(latin, 'latin1')).replaceAll('\\', '/').toLowerCase()) };
}
/** 客戶端 datainfo 的頭飾／披風檔名表（build-look-universe.mjs extractClient 同一套讀法）。 */
async function clientNames(root) {
  const { runLuaTables } = await import('./lib/ro-lua51.mjs');
  const { manifestSource } = await import('./lib/ro-hateffect-source.mjs');
  const src = manifestSource({ origin: 'tw', manifest: `${root}/MANIFEST.csv`, raw: `${root}/extract/raw` });
  const dir = ['data', 'luafiles514', 'lua files', 'datainfo', ''].join('\\');
  const table = (files, name) => Object.fromEntries([...runLuaTables(files.map((f) => src.read(dir + f).bytes)).get(name)].filter(([k, v]) => Number.isInteger(k) && typeof v === 'string'));
  return { hat: table(['accessoryid.lub', 'accname.lub'], 'AccNameTable'), robe: table(['spriterobeid.lub', 'spriterobename.lub'], 'RobeNameTable') };
}

export async function main(argv = process.argv.slice(2), { log = console.log, err = console.error } = {}) {
  const has = (f) => argv.includes(f);
  if (has('--write-keys')) { // 由已提交的 manifest／record 重寫 showcase、rbl 快照（RAP1 由 build-ro-appearance.mjs 寫）
    const { writeKeys } = await import('./lib/asset-coverage-keys.mjs');
    writeKeys('showcase', showcaseKeys(readJson(PATHS.showcaseManifest)));
    const rec = readJson(PATHS.rblRecord);
    writeKeys('rbl', rblKeys(JSON.parse(payloadOf(rec).index), rec));
    log('ASSET_COVERAGE keys written: showcase, rbl');
    return 0;
  }
  if (has('--write-rap1')) { // 其他產生 RAP1 root 的流程：node scripts/check-asset-coverage.mjs --write-rap1 <store 目錄> <root.<hash>.json.br>
    const { readRap1Store, writeKeys } = await import('./lib/asset-coverage-keys.mjs');
    const at = argv.indexOf('--write-rap1');
    writeKeys('rap1', readRap1Store(argv[at + 1], argv[at + 2]));
    log('ASSET_COVERAGE keys written: rap1');
    return 0;
  }
  const opt = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
  const keysDir = opt('--keys-dir', KEYS_DIR), baselinePath = opt('--baseline', PATHS.baseline);
  const problems = checkSnapshots({ keysDir });
  if (problems.length) { err(`ASSET_COVERAGE FAIL（快照）:\n${problems.map((p) => `  ${p}`).join('\n')}`); return 1; }
  const lookup = has('--write-absent') ? clientLookup() : null;
  const ctx = await loadContext({ keysDir, absent: lookup ? null : undefined, clientNames: lookup ? await lookup.names : {} });
  if (lookup) {
    const out = computeAbsent(ctx, lookup.has);
    writeFileSync(PATHS.absent, `${JSON.stringify(out)}\n`);
    log(`ASSET_COVERAGE absent written: ${Object.entries(out.absent).map(([c, l]) => `${c}=${l.length}`).join(' ')}`);
    return 0;
  }
  const bad = absentProblems(ctx);
  if (bad.length) { err(`ASSET_COVERAGE FAIL:\n${bad.map((p) => `  ${p}`).join('\n')}`); return 1; }
  const cells = computeCoverage(ctx);
  const sum = (k) => Object.values(cells).reduce((n, c) => n + c[k], 0);
  if (has('--report')) {
    log('畫面/類別\t全部\t有\t退回\t缺\t原廠無');
    for (const [k, c] of Object.entries(cells)) log(`${k}\t${c.total}\t${c.have}\t${c.fallback}\t${c.missing}\t${c.absent}`);
  }
  if (has('--write-baseline') || has('--init')) {
    if (has('--write-baseline') && !existsSync(baselinePath)) { err('基準檔不存在：第一次用 --init 建立'); return 1; }
    if (has('--write-baseline')) {
      const r = compareBaseline(cells, readJson(baselinePath));
      if (r.problems.length) { err(`基準只准減，拒絕寫入：\n${r.problems.map((p) => `  ${p}`).join('\n')}`); return 1; }
    }
    writeFileSync(baselinePath, `${JSON.stringify(baselineOf(cells, ctx.uni.sources), null, 1)}\n`);
    log(`ASSET_COVERAGE baseline written: 缺 ${sum('missing')}、原廠無 ${sum('absent')}`);
    return 0;
  }
  if (!existsSync(baselinePath)) { err('ASSET_COVERAGE FAIL: 缺基準檔 scripts/data/asset-coverage-baseline.json（第一次用 --init 建立）'); return 1; }
  const { problems: red, improved } = compareBaseline(cells, readJson(baselinePath));
  if (red.length) {
    err(`ASSET_COVERAGE FAIL: 缺件比基準多（${red.length} 項）。補素材，不要放寬基準：\n${red.slice(0, 40).map((p) => `  ${p}`).join('\n')}${red.length > 40 ? `\n  …另 ${red.length - 40} 項` : ''}`);
    return 1;
  }
  log(`ASSET_COVERAGE PASS: 缺 ${sum('missing')}、退回 ${sum('fallback')}、原廠無 ${sum('absent')}（${Object.keys(cells).length} 格，全部不超過基準）`
    + (improved.length ? `\n  已有 ${improved.length} 格缺件變少，請用 node scripts/check-asset-coverage.mjs --write-baseline 下修基準：\n${improved.slice(0, 12).map((p) => `    ${p}`).join('\n')}` : ''));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
