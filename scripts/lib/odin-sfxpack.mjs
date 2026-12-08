// G8L-211 奧丁之眼音效打包：純函式（不碰檔案系統、不需要客戶端）。
// 清單＝W2 打擊／揮擊表（combat-sound-tables.mjs）∪ W3 ACT 聲音表（mob／body／layer）引用的 wav 檔名，由資料算出，不手抄。
// "atk" 是 ACT 的揮擊音佔位（EntitySound 換成武器音表），不是檔案，不列入。
export const RECORD_PATH = 'docs/project-control/odin-audio-sfxpack-v1-private-assets.json';
export const RUNTIME_DIR = 'public/ro/client/sfx/official';
export const SOURCE_KINDS = Object.freeze(['body', 'layer', 'mob', 'table', 'ui']);
const PLACEHOLDER = 'atk';

// 客戶端路徑不分大小寫（W3 `_HIT_FIST2.wav` 對 GRF `_hit_fist2.wav`）；產物檔名一律小寫，原寫法記在 requestedAs。
export const outputName = (name) => name.toLowerCase();

// ui: interface sounds the page plays by name (G8L-211 chat room P1: chat-room-contract.mjs CHATROOM_SOUNDS).
export function collectRequestedNames({ tables, mob, body, layer, ui = [] }) {
  const found = new Map();
  const add = (kind, name) => {
    if (typeof name !== 'string' || !name || name.toLowerCase() === PLACEHOLDER) return;
    const key = outputName(name);
    if (!found.has(key)) found.set(key, { names: new Set(), kinds: new Set() });
    const entry = found.get(key);
    entry.names.add(name);
    entry.kinds.add(kind);
  };
  for (const table of [tables.WEAPON_SWING_SOUNDS, tables.WEAPON_HIT_SOUNDS, tables.JOB_HIT_SOUNDS]) {
    for (const files of Object.values(table)) for (const name of files) add('table', name);
  }
  const addEvents = (kind, motion) => {
    for (const event of motion?.events ?? []) add(kind, event.file);
    for (const dir of Object.values(motion?.dirDiff ?? {})) for (const event of dir.events ?? []) add(kind, event.file);
  };
  for (const entry of Object.values(mob.monsters)) for (const key of ['attack', 'hurt', 'die']) addEvents('mob', entry[key]);
  for (const entry of Object.values(body.bodies)) for (const key of ['attack1', 'attack2', 'attack3']) addEvents('body', entry[key]);
  for (const groups of Object.values(layer.sigs)) for (const group of groups) for (const [, name] of group.events) add('layer', name);
  for (const name of ui) add('ui', name);
  return found;
}

// 依小寫檔名排序，產物與 --check 比對才穩定。
export const sortedKeys = (found) => [...found.keys()].sort();

// rows：MANIFEST 同一路徑的所有列。多 GRF 同檔：取假設優先序最高那列（assumedWinner），其餘記 variants。
export function pickRow(rows) {
  const winner = rows.find((row) => row.assumedWinner) ?? rows[0];
  const others = rows.filter((row) => row !== winner && row.sha !== winner.sha);
  return { winner, variants: others.map((row) => ({ source: row.source, size: row.size, sha256: row.sha })) };
}

export function buildRecord({ found, lookup, readBytes, sha256, existing, source }) {
  const files = [];
  const grfMissing = [];
  for (const key of sortedKeys(found)) {
    const { names, kinds } = found.get(key);
    const requestedAs = [...names].filter((name) => name !== key).sort();
    const rows = lookup(key);
    const refs = SOURCE_KINDS.filter((kind) => kinds.has(kind));
    if (!rows?.length) { grfMissing.push({ path: key, requestedAs, refs }); continue; }
    const { winner, variants } = pickRow(rows);
    const bytes = readBytes(winner);
    if (bytes.length < 12 || bytes.toString('ascii', 0, 4) !== 'RIFF') throw new Error(`官方音效格式驗證失敗（非 RIFF）：${key}`);
    if (sha256(bytes) !== winner.sha) throw new Error(`官方音效與 MANIFEST sha 不符：${key}`);
    const old = existing.get(key);
    if (old && old.sha256 !== winner.sha) throw new Error(`與既有 combat-manifest 的 sha 不同：${key}`);
    files.push({ path: key, bytes: bytes.length, sha256: winner.sha, grf: winner.source, refs, ...(requestedAs.length ? { requestedAs } : {}),
      ...(old ? { inCombatManifest: true } : {}), ...(variants.length ? { variants } : {}) });
  }
  const sum = (list) => list.reduce((n, file) => n + file.bytes, 0);
  const fresh = files.filter((file) => !file.inCombatManifest);
  return {
    schema: 'odin-audio-sfxpack-private-assets/1',
    source: `台版客戶端 GRF 拆包音檔（${RUNTIME_DIR}）。授權素材，不進 Git（.gitignore 擋 public/ro/client/**/*.wav）；本檔只記 bytes／sha256。`,
    client: source,
    requestedCount: found.size,
    fileCount: files.length,
    totalBytes: sum(files),
    newFileCount: fresh.length,
    newBytes: sum(fresh),
    grfMissingCount: grfMissing.length,
    grfMissing,
    files,
  };
}

// 離線檢查（CI 可跑）：紀錄必須涵蓋 found 的每個檔名，不是在 files 就是在 grfMissing。回傳問題清單。
export function verifyRecord(record, found) {
  const problems = [];
  const have = new Map();
  for (const file of record.files) {
    if (have.has(file.path)) problems.push(`重複：${file.path}`);
    have.set(file.path, 'file');
    if (!/^[0-9a-f]{64}$/.test(file.sha256)) problems.push(`sha256 格式：${file.path}`);
    if (!(file.bytes > 0)) problems.push(`bytes：${file.path}`);
  }
  for (const miss of record.grfMissing) {
    if (have.has(miss.path)) problems.push(`同時在 files 與 grfMissing：${miss.path}`);
    have.set(miss.path, 'missing');
  }
  for (const key of found.keys()) if (!have.has(key)) problems.push(`表中檔名沒有產物也不在 GRF 缺清單：${key}`);
  for (const key of have.keys()) if (!found.has(key)) problems.push(`紀錄有但表中沒有：${key}`);
  const fileBytes = record.files.reduce((n, file) => n + file.bytes, 0);
  if (record.fileCount !== record.files.length) problems.push('fileCount 與 files 長度不符');
  if (record.totalBytes !== fileBytes) problems.push('totalBytes 與 files 合計不符');
  if (record.grfMissingCount !== record.grfMissing.length) problems.push('grfMissingCount 不符');
  if (record.requestedCount !== found.size) problems.push('requestedCount 不符');
  const fresh = record.files.filter((file) => !file.inCombatManifest);
  if (record.newFileCount !== fresh.length || record.newBytes !== fresh.reduce((n, file) => n + file.bytes, 0)) problems.push('newFileCount／newBytes 不符');
  for (const list of [record.files.map((f) => f.path), record.grfMissing.map((f) => f.path)]) {
    if (list.join('\n') !== [...list].sort().join('\n')) problems.push('清單未排序');
  }
  return problems;
}
