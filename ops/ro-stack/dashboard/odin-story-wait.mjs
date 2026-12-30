// G8L-211 手札裡「按了要等」的東西：播放鍵外圈的墨線照真的下載進度畫滿，中間寫百分比；載完接著放，不用按第二下。
// 影片和旁白自己用 fetch 抓、從記憶體放：才知道抓了多少，放到一半也不會再停下來等。
import { npcClips } from './npc-clips.mjs';
import { soundOff } from './audio-prefs.mjs';

export const WAIT = Object.freeze({ still: 15000, number: 1000, dwell: 1000, said: 6000, lost: '載不到，再按一次' }); // 毫秒：多久沒動靜就算載不到；多久以後才寫數字（很快就好的不閃）；停在那一頁多久先抓；那行字留多久
const RING = '<svg viewBox="0 0 48 48" aria-hidden="true"><circle class="story-wait-paper" cx="24" cy="24" r="20"/><circle class="story-wait-rail" cx="24" cy="24" r="17"/><circle class="story-wait-ink" cx="24" cy="24" r="17" pathLength="100" transform="rotate(-90 24 24)"/><path d="M19.2 15.6 34 24.2 19.6 32.8Z"/></svg><b></b>';

/** 按鈕換成載入中的樣子。set(0～1)：抓了多少；set(null)：不知道總共多大，只轉圈、不寫數字 */
export function waiting(button, { win, after = 0, rules = WAIT }) {
  const doc = button.ownerDocument, box = doc.createElement('span'), label = button.getAttribute('aria-label'); let part = null, numbered = false, open = true; box.className = 'story-wait'; box.innerHTML = RING; const text = box.lastElementChild;
  const draw = () => { box.dataset.part = part === null ? '' : '1'; box.style.setProperty('--part', part === null ? '25' : (part * 100).toFixed(1)); text.textContent = numbered && part !== null ? `${Math.min(99, Math.floor(part * 100))}%` : ''; };
  const show = () => { button.querySelector('.story-wait-said')?.remove(); button.dataset.busy = '1'; button.setAttribute('aria-label', '載入中，再按一次取消'); button.append(box); draw(); }, late = after ? win.setTimeout(show, after) : show(), number = win.setTimeout(() => { numbered = true; draw(); }, rules.number);
  return {
    set(v) { part = v; if (open) draw(); },
    end() { if (!open) return; open = false; win.clearTimeout(late); win.clearTimeout(number); if (!box.isConnected) return; box.remove(); delete button.dataset.busy; button.setAttribute('aria-label', label); },
    lost() { const p = doc.createElement('span'); p.className = 'story-wait-said'; p.setAttribute('role', 'status'); p.textContent = rules.lost; button.append(p); win.setTimeout(() => p.remove(), rules.said); },
  };
}

/** ms 內沒有回音就算失敗 */
export const within = (win, ms, job) => { let t = 0; return Promise.race([job, new Promise((_, no) => { t = win.setTimeout(no, ms, new Error('still')); })]).finally(() => win.clearTimeout(t)); };

/** 把一支過場要用的檔抓齊。seen(0～1 或 null)；done 完成後用 src(網址)、clips 放。伺服器說沒有的檔照原本的退路（放圖、只出字），斷線或太久沒動靜才算失敗 */
export function loadFilm(film, { win, seen = () => {}, rules = WAIT }) {
  const own = url => typeof url === 'string' && /^\/(?![/\\])/.test(url), list = [...new Set([film.video, ...(soundOff() ? [] : (film.lines ?? []).map(l => l?.audioUrl))].filter(own))], ctl = new AbortController(), kept = new Map(), blobs = new Map(), shared = npcClips(win); let got = 0, total = 0, heads = 0, timer = 0, fail = () => {};
  const beat = () => { win.clearTimeout(timer); timer = win.setTimeout(() => { fail(new Error('still')); ctl.abort(); }, rules.still); }, tell = () => { if (ctl.signal.aborted) return; beat(); seen(heads === list.length && total > 0 ? Math.min(1, got / total) : null); };
  async function one(url) {
    const r = await win.fetch(url, { signal: ctl.signal }); heads++; if (r.status >= 500) throw new Error(`film ${r.status}`); if (!r.ok) { await r.body?.cancel(); tell(); return; }
    const size = r.headers.get('content-encoding') ? NaN : Number(r.headers.get('content-length') || NaN), parts = [], from = r.body.getReader(); let mine = 0, bit = null; total += size; tell();
    while (!(bit = await from.read()).done) { parts.push(bit.value); mine += bit.value.length; got += bit.value.length; tell(); }
    if (size && mine !== size) throw new Error('film cut short'); if (ctl.signal.aborted) return; const blob = new win.Blob(parts, { type: r.headers.get('content-type') ?? '' }), src = win.URL.createObjectURL(blob); kept.set(url, src); blobs.set(src, blob);
  }
  beat(); const done = Promise.race([Promise.all(list.map(one)), new Promise((_, no) => { fail = no; })]).then(() => {}).catch(error => { ctl.abort(); throw error; }).finally(() => win.clearTimeout(timer)); done.catch(() => {});
  return { done, src: url => kept.get(url) ?? url, clips: { begin: () => shared.begin(), cancel: () => shared.cancel(), blob: src => blobs.get(src) ?? shared.blob(src), load: url => (kept.has(url) ? Promise.resolve(kept.get(url)) : shared.load(url)) }, free() { fail(new win.DOMException('stopped', 'AbortError')); ctl.abort(); for (const src of kept.values()) win.URL.revokeObjectURL(src); kept.clear(); blobs.clear(); } };
}
