// G8L-211 會生活的城鎮：上線後跑一次（不登入、只讀公開檔）。node scripts/check-town-life-live.mjs [https://play.g8land.com]
// 1) 劇本檔拿得到、內容和這一版程式認的同一份　2) 每一位的走路圖都放上去了　3) 照正式機現在的時刻，站在抵達點，往後一整個遊戲天平均四成以上的時間看得到居民（片刻沒人是正常的）
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { VERSION, lifeUrl } from '../ops/ro-stack/dashboard/odin-town-life.mjs';
import { createTown } from '../ops/ro-stack/dashboard/odin-town-plan.mjs';
import { presence } from './lib/town-script.mjs';

const origin = (process.argv[2] ?? 'https://play.g8land.com').replace(/\/$/, '');
let bad = 0; const say = (ok, text) => { if (!ok) bad++; console.log(`${ok ? '過' : '★不過'}　${text}`); };
for (const [map, version] of Object.entries(VERSION)) {
  const r = await fetch(origin + lifeUrl(map)), text = r.ok ? await r.text() : '', same = createHash('sha256').update(text.replaceAll('\r', '')).digest('hex').startsWith(version); say(same, `${map} 劇本檔 ${r.status}、${(text.length / 1024).toFixed(0)} KB、版本 ${version}`); if (!same) continue; // 還沒上線、或上了別的版本
  const town = createTown(JSON.parse(text)), miss = []; for (const { look } of town.data.cast) for (const ext of ['spr', 'act']) { const q = await fetch(`${origin}/ro/client/rbl/data/sprite/npc/${look}.${ext}`, { method: 'HEAD' }); if (!q.ok) miss.push(`${look}.${ext} ${q.status}`); }
  say(miss.length === 0, `${map} 走路圖 ${town.data.cast.length} 位，缺 ${miss.length} 檔 ${miss.slice(0, 4).join('、')}`);
  const now = Date.parse(r.headers.get('date')), [x, y] = JSON.parse(readFileSync(join(import.meta.dirname, `town-life/${map}.json`), 'utf8')).arrival, seen = presence(town, x, y, now), mean = seen.reduce((a, b) => a + b, 0) / seen.length, pct = v => `${(v * 100).toFixed(0)}%`;
  say(mean >= 0.4, `${map} 抵達點看得到居民：往後一整個遊戲天平均 ${pct(mean)}（要 40% 以上）、現在這十分鐘 ${pct(seen[0])}、最少的十分鐘 ${pct(Math.min(...seen))}`);
}
process.exitCode = bad ? 1 : 0;
