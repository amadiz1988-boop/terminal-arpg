// G8L-291 NPC 錄音的下載（使用者 12/29：用到才下載，同一句只下載一次；規則見 docs/g211/npc-fixed-voice.md）。
// 自己用 fetch 整檔抓一次、從記憶體播（一句約 10 KB）：iPhone 的 <audio> 直接指向網址時，同一句會分好幾次 Range 要，換回同一句又重要一次。
export const CLIPS = Object.freeze({ most: 3, bytes: 100 * 1024, keep: 600, tries: 2, lanes: 2, town: 4 * 1024 * 1024, fresh: 1500, rest: 5000, slow: 20 }); // most、bytes：一段對話裡「提前載了還沒播」最多幾句、合計多大；keep：記憶體留幾句（一句約 10 KB）；tries：伺服器說沒有的，提前載最多試幾次（玩家點的每次都試）；lanes：整座城的第一句一次最多載幾句；town：合計多大；fresh：多久沒人催就先停（去掛機、切背景）；rest：斷線後隔多久再試；slow：每秒不到幾 KB 算很慢
const OURS = /^\/(?:ro\/audio\/npc-fixed|api\/story\/media)\/[a-f0-9]{64}\.ogg$/; // 固定語音、劇情過場的旁白

export function createClips({ win = window, rules = CLIPS, now = () => performance.now() } = {}) {
  const have = new Map(), blobs = new Map(), failed = new Map(), early = new Map(), jobs = new Map(); // have：網址 → 記憶體網址；blobs：記憶體網址 → 內容（iPhone 直接解碼播放，npc-voice-player.mjs）；jobs：正在下載的 網址 → { ctl, done, size, town }；early：這段對話提前載、還沒播的 → 大小
  let round = 0, wish = [], around = new Set(), hurry = 0, most = rules.town, busy = false, kicked = -Infinity, full = false, said = '', downAt = -Infinity, pace = 0, timed = 0; // wish：這座城每個人等一下會說的第一句，近的在前；hurry：前幾句是畫面上的，不讓路；pace：最近每秒幾 KB；said：正在播的，不丟
  function start(url, room = Infinity, priority = 'auto', town = false) {
    const ctl = new AbortController(), mine = { ctl, size: 0, town }, t = now(); jobs.set(url, mine);
    mine.done = (async () => {
      const response = await win.fetch(url, { signal: ctl.signal, priority }).catch(error => { if (!ctl.signal.aborted) downAt = now(); throw error; }); if (!response.ok) { failed.set(url, (failed.get(url) ?? 0) + 1); throw new Error(`clip ${response.status}`); }
      if (Number(response.headers.get('content-length')) > room) { full = town; ctl.abort(); throw new Error('clip too large'); }
      const bytes = await response.arrayBuffer(); mine.size = bytes.byteLength; const blob = new win.Blob([bytes], { type: 'audio/ogg' }), src = win.URL.createObjectURL(blob); have.set(url, src); blobs.set(src, blob); const rate = mine.size / 1024 / Math.max(0.001, (now() - t) / 1000); pace = timed++ ? pace * 0.8 + rate * 0.2 : rate;
      if (have.size > rules.keep) { const old = [...have.keys()].find(u => !around.has(u)); if (old) free(old); } return src;
    })().finally(() => { if (jobs.get(url) === mine) jobs.delete(url); if (!ctl.signal.aborted) pump(); });
    mine.done.catch(() => {}); return mine;
  }
  const usable = url => OURS.test(url ?? '') && (failed.get(url) ?? 0) < rules.tries;
  const free = url => { const src = have.get(url); if (!src) return; have.delete(url); blobs.delete(src); win.URL.revokeObjectURL(src); };
  const drop = url => { const job = jobs.get(url); jobs.delete(url); job?.ctl.abort(); };
  const cancel = () => { round++; for (const url of [...jobs.keys()]) drop(url); };
  function pump() { // 整座城的：有別的（玩家點的、聊天窗的）在下載就等它；畫面上的不看忙不忙
    if ([...jobs.values()].some(job => !job.town) || full || now() - downAt < rules.rest) return; let used = 0; for (const url of wish) used += blobs.get(have.get(url))?.size ?? 0;
    for (const [k, url] of wish.entries()) { if (jobs.size >= rules.lanes || used >= most || (k >= hurry && (busy || now() - kicked > rules.fresh))) return; if (!have.has(url) && !jobs.has(url) && usable(url)) start(url, most - used, 'low', true); }
  }
  return {
    begin() { early.clear(); }, // 新的一段對話
    blob: src => blobs.get(src) ?? null,
    slow: () => timed >= 4 && pace < rules.slow,
    load(url) { // 現在就要播的這一句：別的先停；正在載的剛好是它就接著等。之前沒載成也再試
      early.delete(url); said = url; const src = have.get(url); if (src) { have.delete(url); have.set(url, src); return Promise.resolve(src); }
      if (!OURS.test(url ?? '')) return Promise.reject(new Error('clip unavailable')); round++; for (const other of [...jobs.keys()]) if (other !== url) drop(other); const job = jobs.get(url) ?? start(url, Infinity, 'high'); job.town = false; return job.done; // 背景正在載的剛好是它：升成最優先，其他人等它
    },
    async ahead(urls) { // 很快會用到的：一句一句來；超過大小、失敗就停。靜音、背景、關窗由外面 cancel()
      const mine = ++round; for (const [url, job] of [...jobs]) if (job.town) drop(url);
      for (const url of urls) { if (have.has(url) || !usable(url)) continue; const room = rules.bytes - [...early.values()].reduce((a, b) => a + b, 0); if (round !== mine || jobs.size || early.size >= rules.most || room <= 0) return; early.set(url, 0); const at = start(url, room, 'low'); try { await at.done; } catch { return; } if (early.has(url)) early.set(url, at.size); }
    },
    async near(urls, { now: urgent = urls.length, bytes = rules.town, wait = false } = {}) { // 這座城的人等一下會說的第一句，每次給完整名單（近的在前）；不在名單上的不留。前 urgent 句是畫面上的
      const next = new Set(urls); for (const url of around) if (!next.has(url)) { if (jobs.get(url)?.town) drop(url); if (!early.has(url) && url !== said) free(url); }
      wish = [...next]; around = next; hurry = urgent; most = bytes; busy = wait; kicked = now(); full = false; pump(); while ([...jobs.values()].some(job => job.town)) await Promise.allSettled([...jobs.values()].map(job => job.done));
    },
    kick(wait = false) { busy = wait; kicked = now(); pump(); }, // 名單沒變，接著載
    cancel,
  };
}
let shared; // 打招呼和聊天窗用同一份：同一句不分兩次下載
export const npcClips = (win = window) => { if (shared?.win !== win) shared = { win, clips: createClips({ win }) }; return shared.clips; };
