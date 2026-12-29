// G8L-291 NPC 錄音的下載（使用者 12/29：用到才下載，同一句只下載一次；規則見 docs/g211/npc-fixed-voice.md）。
// 自己用 fetch 整檔抓一次、從記憶體播（一句約 10 KB）：iPhone 的 <audio> 直接指向網址時，同一句會分好幾次 Range 要，換回同一句又重要一次。
export const CLIPS = Object.freeze({ most: 3, bytes: 100 * 1024, keep: 200, tries: 2, near: 12, nearBytes: 150 * 1024 }); // 一段對話裡「提前載了還沒播」最多幾句、合計多大、記憶體留幾句（約 2 MB）、同一句最多試幾次、畫面上的人的第一句最多先載幾位、合計多大
const OURS = /^\/ro\/audio\/npc-fixed\/[a-f0-9]{64}\.ogg$/;

export function createClips({ win = window, rules = CLIPS } = {}) {
  const have = new Map(), blobs = new Map(), failed = new Map(), early = new Map(), around = new Set(); let job = null, round = 0; // have：網址 → 記憶體網址；blobs：記憶體網址 → 內容（iPhone 直接解碼播放，npc-voice-player.mjs）；job：正在下載的（一次一個）；early：這段對話提前載、還沒播的 → 大小；around：畫面上的人的第一句，不丟
  function start(url, room = Infinity, priority = 'auto') {
    const ctl = new AbortController(), mine = job = { url, ctl, size: 0 };
    mine.done = (async () => {
      const response = await win.fetch(url, { signal: ctl.signal, priority }); if (!response.ok) throw new Error(`clip ${response.status}`);
      if (Number(response.headers.get('content-length')) > room) { ctl.abort(); throw new Error('clip too large'); }
      const bytes = await response.arrayBuffer(); mine.size = bytes.byteLength; const blob = new win.Blob([bytes], { type: 'audio/ogg' }), src = win.URL.createObjectURL(blob); have.set(url, src); blobs.set(src, blob);
      if (have.size > rules.keep) { const old = [...have.keys()].find(u => !around.has(u)); if (old) free(old); } return src;
    })().catch(error => { if (!ctl.signal.aborted) failed.set(url, (failed.get(url) ?? 0) + 1); throw error; }).finally(() => { if (job === mine) job = null; });
    mine.done.catch(() => {}); return mine;
  }
  const usable = url => OURS.test(url ?? '') && (failed.get(url) ?? 0) < rules.tries;
  const free = url => { const src = have.get(url); if (!src) return; have.delete(url); blobs.delete(src); win.URL.revokeObjectURL(src); };
  const cancel = () => { round++; job?.ctl.abort(); job = null; };
  return {
    begin() { early.clear(); }, // 新的一段對話
    blob: src => blobs.get(src) ?? null,
    load(url) { // 現在就要播的這一句：正在提前載的若是別句，讓它
      early.delete(url); const src = have.get(url); if (src) { have.delete(url); have.set(url, src); return Promise.resolve(src); }
      if (!usable(url)) return Promise.reject(new Error('clip unavailable')); round++; if (job?.url === url) return job.done; job?.ctl.abort(); return start(url).done;
    },
    async ahead(urls) { // 很快會用到的：一句一句來；超過大小、失敗就停。靜音、背景、關窗由外面 cancel()
      const mine = ++round;
      for (const url of urls) { if (have.has(url) || !usable(url)) continue; const room = rules.bytes - [...early.values()].reduce((a, b) => a + b, 0); if (round !== mine || job || early.size >= rules.most || room <= 0) return; early.set(url, 0); const at = start(url, room, 'low'); try { await at.done; } catch { return; } if (early.has(url)) early.set(url, at.size); }
    },
    async near(urls) { // 畫面上的人等一下會說的第一句（最近的在前）：一句一句來，換了一批就照新的；不在這一批的不留。名額和聊天窗的 early 分開算
      const list = urls.slice(0, rules.near), mine = ++round; for (const url of around) if (!list.includes(url)) { around.delete(url); if (job?.url === url) { job.ctl.abort(); job = null; } else free(url); }
      for (const url of list) around.add(url);
      for (const url of list) {
        while (job && round === mine && job.url !== url) await job.done.catch(() => {}); if (round !== mine) return; if (have.has(url) || !usable(url)) continue; // 正在下載別句：排它後面
        const room = rules.nearBytes - list.reduce((n, u) => n + (blobs.get(have.get(u))?.size ?? 0), 0); if (room <= 0) return; try { await (job ?? start(url, room, 'low')).done; } catch (error) { if (error.message === 'clip too large') return; }
      }
    },
    cancel,
  };
}
let shared; // 打招呼和聊天窗用同一份：同一句不分兩次下載
export const npcClips = (win = window) => { if (shared?.win !== win) shared = { win, clips: createClips({ win }) }; return shared.clips; };
