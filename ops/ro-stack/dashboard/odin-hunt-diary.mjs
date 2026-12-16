// G8L-211 immersive-hunt-crash（任務條件 R2 第 2 點，FINDINGS #6）：狩獵沉浸的真機紀錄。桌機量不到 iPhone 卡死，所以手機自己留證據：
// 沉浸中每 10 秒一筆水位（幀率、最長一幀、分格中最長一幀、景深與子畫面等級、主畫布像素、JS heap），加上進出沉浸、分格開始／結束、分格保護收回、
// context lost。只存在 localStorage、只留最近 20 筆；下次開頁時由 app.js 走既有 /api/web-experience/telemetry 送一次就清掉。
// 最後一筆不是「離開沉浸」＝上次沒有正常離開（卡死、被系統關掉、或直接關掉頁面）。不記帳號、金鑰、聊天內容；只有數字與固定的種類字。
// 借鏡：lobby-rotate-diag.mjs normalizeRotateDiag（同一個滾動紀錄檔的白名單正規化，伺服器用同一個函式）。
export const DIARY = Object.freeze({ key: 'odin.hunt.diary', keep: 20, everyMs: 10000 });
const ACTION = 'immersive_hunt_diag';
const KINDS = new Set(['enter', 'exit', 'tick', 'comicStart', 'comicEnd', 'fold', 'lost']);
const NUMBERS = ['t', 'fps', 'worstMs', 'comicMaxMs', 'dofLevel', 'pipLevel', 'canvasM', 'heapMB', 'comics'];
const finite = v => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const row = input => {
  if (!KINDS.has(input?.kind)) return null;
  const out = { kind: input.kind };
  for (const k of NUMBERS) if (finite(input[k]) !== null) out[k] = finite(input[k]);
  if (typeof input.shot === 'string' && /^[A-Za-z0-9:_-]{1,24}$/.test(input.shot)) out.shot = input.shot;
  return out;
};
// 伺服器與頁面共用：只留白名單欄位；不合格的整筆不收（null）。
export function normalizeHuntDiag(input) {
  if (input?.actionId !== ACTION || !Array.isArray(input.rows) || !input.rows.length || finite(input.timestamp) === null) return null;
  const rows = input.rows.slice(-DIARY.keep).map(row).filter(Boolean);
  return rows.length ? { actionId: ACTION, timestamp: input.timestamp, unclean: input.unclean === true, rows } : null;
}
const read = storage => { try { const list = JSON.parse(storage?.getItem(DIARY.key) ?? '[]'); return Array.isArray(list) ? list : []; } catch { return []; } };
// 下次開頁：取出（並清掉）上次留下的紀錄，沒有就是 null。
export function takeHuntDiary(storage, now = Date.now()) {
  const rows = read(storage);
  try { storage?.removeItem(DIARY.key); } catch { /* storage refused */ }
  return normalizeHuntDiag({ actionId: ACTION, timestamp: now, unclean: rows.length > 0 && rows.at(-1)?.kind !== 'exit', rows });
}
// storage：localStorage（不能用就什麼都不做）。snap()：每 10 秒那一筆的水位（舞台給）。
export function createHuntDiary({ storage, snap = () => ({}) }) {
  let from = 0, frames = 0, worst = 0, comicMax = 0;
  const note = (kind, extra = {}) => {
    try {
      const list = read(storage); list.push(row({ ...extra, kind, t: Date.now() }));
      storage?.setItem(DIARY.key, JSON.stringify(list.slice(-DIARY.keep)));
    } catch { /* full or refused: the diary is best effort, the game goes on */ }
  };
  return {
    note,
    enter(tick) { from = tick; frames = 0; worst = 0; comicMax = 0; note('enter'); },
    // 沉浸中的每一幀（tick：Legacy 的 Renderer.tick；ms：上一幀的間隔；comic：上一幀是分格）。
    frame(tick, ms, comic) {
      frames++; if (ms > worst) worst = ms; if (comic && ms > comicMax) comicMax = ms;
      if (tick - from < DIARY.everyMs) return;
      note('tick', { ...snap(), fps: (frames * 1000) / (tick - from), worstMs: worst, comicMaxMs: comicMax });
      from = tick; frames = 0; worst = 0; comicMax = 0;
    },
  };
}
