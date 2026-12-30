// 唯讀取圖。依 appearance-paperdoll.mjs:116-119,175-186 取站姿圖層，不混入人物膚色。
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {brotliDecompressSync} from 'node:zlib';
import {getItemIconFiles, getRoAssetPublicSnapshot} from '../ops/ro-stack/ro-asset-resolver.mjs';
import {costumeIds, costumeSlots} from '../ops/ro-stack/dashboard/wardrobe-slots.generated.mjs';
import {costumeLook} from '../ops/ro-stack/dashboard/wardrobe-looks.generated.mjs';
import {parseAppearancePack} from '../ops/ro-stack/dashboard/appearance-pack.mjs';

const base = process.argv[2], client = join(base, 'public/ro/client');
const read = rel => brotliDecompressSync(readFileSync(join(client, 'appearance', rel + '.br')));
const json = rel => JSON.parse(read(rel));
const root = json(readFileSync(join(base, 'ops/ro-stack/dashboard/index.html'), 'utf8').match(/root\.[a-f0-9]{16}\.json/)[0]);
const heads = Object.assign({}, ...root.shards.head.map(([file]) => json(file).entries));
const robes = json(root.shards.jobsex['novice-female']).robe;
const {items, equipment} = getRoAssetPublicSnapshot().indexes;
const names = new Map([...items, ...equipment].map(row => [row.itemId, row.canonicalZhHant || row.zhHantName]));
const icons = getItemIconFiles().paths;
for (const id of costumeIds()) {
  const path = icons.get(id), look = costumeLook(id), slots = costumeSlots(id);
  const part = slots.includes(4) ? robes[look] : heads[look]?.female ?? heads[look]?.male;
  const layers = [];
  if (part?.obj) {
    const {sprite, meta} = parseAppearancePack(read(part.obj));
    for (const dir of [0, 4, 1, 3]) {
      for (const [i, type, ...transform] of meta.groups.stand.d[dir].f[0].l) {
        const frame = sprite.frames[i + (type ? sprite.indexedCount : 0)];
        if (i >= 0 && frame?.width && frame.height) layers.push([frame.width, frame.height, Buffer.from(frame.rgba).toString('base64'), ...transform]);
      }
      if (layers.length) break;
    }
  }
  const sha = path?.match(/\/([a-f0-9]{64})\.png$/)?.[1];
  const icon = sha ? join(client, 'rbl/obj', sha + '.bin') : path && join(base, 'ops/ro-stack/gacha-private-assets', path.slice(18));
  const name = names.get(id)?.replace(/^[([（［【]\s*(服飾|時裝|時裝裝備)\s*[)\]）］】]\s*/u, '') || '';
  if (!process.stdout.write(JSON.stringify({id, name, icon, slots, layers}) + '\n')) await new Promise(resolve => process.stdout.once('drain', resolve));
}
