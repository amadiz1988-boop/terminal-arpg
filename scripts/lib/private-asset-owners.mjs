// 素材共用（11/29 使用者：同一份位元組只放一份）。同一個 sha256 出現在多份私有素材紀錄時，只有「擁有者」那份帶 sha256 並實際放檔；
// 其他紀錄的該列改記 sharedFrom:{record,path}（不帶 sha256），讀取端用 ownerUrl 去擁有者的路徑讀。
// 擁有者優先序＝路徑最通用、被讀最多的在前：sfxpack（/ro/client/sfx/official 平放）> damage > fx。rbl 不當擁有者（它是內容定址樹，只引用）。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'docs/project-control';
export const OWNERS = Object.freeze([
  { record: 'odin-audio-sfxpack-v1', root: '/ro/client/sfx/official/' },
  { record: 'odin-damage-v1', root: '/ro/client/damage/' },
  { record: 'odin-fx-v1', root: '/ro/client/fx/' },
]);
const BY_RECORD = new Map(OWNERS.map((o) => [o.record, o]));

export const ownerUrl = ({ record, path }) => {
  const owner = BY_RECORD.get(record);
  if (!owner) throw new Error(`unknown owner record: ${record}`);
  return owner.root + path;
};

// sha -> { record, path, bytes }。只收帶 sha256 的列（已改成引用的不算）；較前面的擁有者先佔。
// skip：產生器重產自己這份時略過自己（不能自己擁有自己）。
export function loadOwners(repo, { skip = [] } = {}) {
  const owners = new Map();
  for (const { record } of OWNERS) {
    if (skip.includes(record)) continue;
    const recordFile = join(repo, DIR, `${record}-private-assets.json`);
    if (!existsSync(recordFile)) continue; // 沒有這份紀錄的 repo（例如測試用暫存 repo）就沒有它的擁有者
    const json = JSON.parse(readFileSync(recordFile, 'utf8'));
    for (const file of json.files) {
      if (typeof file.sha256 === 'string' && !owners.has(file.sha256)) owners.set(file.sha256, { record, path: file.path, bytes: file.bytes });
    }
  }
  return owners;
}

// 擁有者之間要有先後：只有排在自己前面的擁有者才算（fx 引用 sfx／damage，不引用自己後面的）。
export const ownersBefore = (repo, record) => loadOwners(repo, { skip: OWNERS.slice(OWNERS.findIndex((o) => o.record === record)).map((o) => o.record) });
export const ref = (owner) => ({ record: owner.record, path: owner.path });
