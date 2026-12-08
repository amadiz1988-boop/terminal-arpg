// G8L-211 奧丁之眼音效：原廠音檔打包。
// 用法：RO_CLIENT_FULL=<ro-client-full（含 MANIFEST.csv 與 extract/raw）> node scripts/generate-odin-audio-sfxpack.mjs --write [--stage <dir>]|--check
// 清單由資料算出（lib/odin-sfxpack.mjs）：W2 combat-sound-tables.mjs ∪ W3 mob-act-sounds／body-act-atk／layer-act-sounds。
// --write：把 wav 從 GRF 拆包複製到 public/ro/client/sfx/official/（.gitignore 擋，不進 Git），並寫追蹤用紀錄 RECORD_PATH（bytes／sha256）。
// --stage <dir>：另把「不在既有 combat-manifest 的新檔」依 public/ro/client/sfx/official/ 相對路徑放進 <dir>，交私有素材包的 release 擁有者（同 build-gacha-private-asset-record --stage）；不進 Git。
// --check：重算並與已提交紀錄逐字比較；本機已有的產物 wav 也逐檔比 sha。CI 沒有客戶端，CI 跑的是 test-g211-odin-audio-sfxpack.mjs（離線）。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as tables from '../ops/ro-stack/dashboard/combat-sound-tables.mjs';
import { RECORD_PATH, RUNTIME_DIR, buildRecord, collectRequestedNames, verifyRecord } from './lib/odin-sfxpack.mjs';
import { CHATROOM_SOUNDS } from '../ops/ro-stack/dashboard/chat-room-contract.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const readJson = (path) => JSON.parse(readFileSync(join(repo, path), 'utf8').replace(/^﻿/, '')) // combat-manifest.json 帶 BOM（PowerShell 寫的）;

export const loadRequested = () => collectRequestedNames({
  tables,
  mob: readJson('docs/ro-asset-index/mob-act-sounds.json'),
  body: readJson('docs/ro-asset-index/body-act-atk.json'),
  layer: readJson('docs/ro-asset-index/layer-act-sounds.json'),
  // The room's leave sound is new to the pack; its enter sound is the existing ui_button_original.wav (same bytes as 버튼소리.wav).
  ui: [CHATROOM_SOUNDS.leave],
});

function main(mode) {
  if (!['--write', '--check'].includes(mode)) throw new Error('用法：--write 或 --check');
  const clientRoot = process.env.RO_CLIENT_FULL;
  if (!clientRoot) throw new Error('RO_CLIENT_FULL is required（ro-client-full 資料夾）');
  const manifestBytes = readFileSync(join(clientRoot, 'MANIFEST.csv'));
  const byPath = new Map();
  for (const line of manifestBytes.toString('utf8').split(/\r?\n/).slice(1).filter(Boolean)) {
    const c = line.split(',');
    const row = { path: c[1], safe: c[2], source: c[3], size: Number(c[4]), sha: c[5], assumedWinner: c[9] === '1' };
    const key = row.path.toLowerCase();
    if (!byPath.has(key)) byPath.set(key, []);
    byPath.get(key).push(row);
  }
  const existingManifest = readJson(`${RUNTIME_DIR}/combat-manifest.json`);
  const existing = new Map(existingManifest.files.map((file) => [file.output.split('/').pop().toLowerCase(), file]));
  const found = loadRequested();
  const record = buildRecord({
    found, existing, sha256,
    lookup: (key) => byPath.get(`data\\wav\\${key.split('/').join('\\')}`),
    readBytes: (row) => readFileSync(join(clientRoot, 'extract', 'raw', row.source.replace(/\.grf$/, ''), ...row.safe.split('\\'))),
    source: { manifestSha256: sha256(manifestBytes), manifestRows: manifestBytes.toString('utf8').split(/\r?\n/).length - 2,
      existingArchiveSha256: existingManifest.archiveSha256 },
  });
  const problems = verifyRecord(record, found);
  if (problems.length) throw new Error(`紀錄自檢失敗：\n${problems.join('\n')}`);
  const text = `${JSON.stringify(record, null, 1)}\n`;
  const recordFile = join(repo, RECORD_PATH);
  const outDir = join(repo, RUNTIME_DIR);
  const stageIndex = process.argv.indexOf('--stage');
  const stageDir = stageIndex > 0 ? join(process.argv[stageIndex + 1], RUNTIME_DIR) : null;
  let bad = 0;
  if (mode === '--write') {
    writeFileSync(recordFile, text);
    mkdirSync(outDir, { recursive: true });
    for (const file of record.files) {
      const target = join(stageDir && !file.inCombatManifest ? stageDir : outDir, file.path);
      if (stageDir && file.inCombatManifest) continue;
      if (existsSync(target) && sha256(readFileSync(target)) === file.sha256) continue;
      const rows = byPath.get(`data\\wav\\${file.path}`);
      const winner = rows.find((row) => row.assumedWinner) ?? rows[0];
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, readFileSync(join(clientRoot, 'extract', 'raw', winner.source.replace(/\.grf$/, ''), ...winner.safe.split('\\'))));
    }
  } else {
    const committed = existsSync(recordFile) ? readFileSync(recordFile, 'utf8') : null;
    if (committed !== text) { console.log(`DRIFT ${RECORD_PATH}`); bad += 1; }
    for (const file of record.files) {
      const target = join(outDir, file.path);
      if (existsSync(target) && sha256(readFileSync(target)) !== file.sha256) { console.log(`DRIFT ${RUNTIME_DIR}/${file.path}`); bad += 1; }
    }
  }
  console.log(`${bad ? 'FAIL' : 'ok'} requested=${record.requestedCount} files=${record.fileCount} totalBytes=${record.totalBytes} new=${record.newFileCount}/${record.newBytes}B grfMissing=${record.grfMissingCount}`);
  process.exitCode = bad ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv[2]);
