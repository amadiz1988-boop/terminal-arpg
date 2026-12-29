// G8L-211 點居民的第一句先載好（使用者 12/30：「logo loading 的時候本來就會畫螢幕上 NPC 的圖，那時候也先載它的語音」）。
// 先替畫面上的人挑好「被點到時會說的那一句」記在 planned，把聲音載好；點下去說的就是同一句（odin-town-greet.mjs）。
// 第一句怎麼挑：cold＝被拒絕過還在鬧脾氣幾級、late＝剛才忙、沒空理你。回 [從哪些句子挑, 記住的代號]
export function firstOf(id, words, line, cold = 0, late = false) {
  const [L, key] = cold ? [words?.[`cold${cold}`], `cold${cold}`] : late ? [words?.free, 'free'] : [words?.hi, 'hi']; return L?.length ? [L, id + key] : [line?.hi ?? [], `${id}line`];
}
// logo 階段：進場的地方看得到誰（走動的由劇本算、站著的看名單），由近到遠。還沒有人物、還沒有畫面，只有名單和角色在哪。
// walkers：[{ id, d }]（d：離畫面中間幾格，14 以內看得到）；stand：odin-stand-talk.mjs；words(編號) → Promise 台詞；voice：{ can, near, planned, close }
export async function primeFirstWords({ map, at, walkers = [], stand, words, voice, most = 12, roll = Math.random }) {
  if (!voice.can()) return 0; await stand?.ready(map);
  const here = [...walkers, ...(stand?.around(map, at) ?? [])].filter(p => p.d <= 14).toSorted((a, b) => a.d - b.d).slice(0, most), list = [];
  for (const { id } of here) { const own = stand?.get(id), [L, key] = firstOf(id, own?.tap ?? await words(id).catch(() => null), own); if (!L.length) continue; const text = L[Math.floor(roll() * L.length) % L.length]; voice.planned.set(key, text); voice.close.add(id); list.push([own?.npc ?? id, text]); }
  if (voice.can()) await voice.near(list); return list.length;
}
