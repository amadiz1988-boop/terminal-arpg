// One "next character" cell per rotating World Tree service (user, 12/24: the picture on the World Tree home is the character inside).
// The home shows peek(); entering takes that same one and draws the one after it at once, never the same one twice in a row.
// Values are per browser. Storage that refuses a write (private mode, full) falls back to this page's memory.
const memory = new Map();
export function readCell(key) {
  if (memory.has(key)) return memory.get(key);
  try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; }
}
export function saveCell(key, value) {
  try { globalThis.localStorage.setItem(key, value); memory.delete(key); } catch { memory.set(key, value); }
}
// list: [{id, ...}]. A stored id that is no longer in the list (retired, or another version of the page wrote it) is drawn again.
export function rotation(name, list) {
  const LAST = name + '-last', NEXT = name + '-next';
  const draw = (last, random) => {
    const pool = list.filter(entry => entry.id !== last), from = pool.length ? pool : list;
    return from[Math.floor(random() * from.length) % from.length];
  };
  function peek(random = Math.random) {
    const last = readCell(LAST), next = readCell(NEXT), planned = list.find(entry => entry.id === next);
    if (planned && (next !== last || list.length === 1)) return planned;
    const pick = draw(last, random);
    saveCell(NEXT, pick.id);
    return pick;
  }
  function take(random = Math.random) {
    const pick = peek(random);
    saveCell(LAST, pick.id); saveCell(NEXT, draw(pick.id, random).id);
    return pick;
  }
  return {peek, take, keys: [LAST, NEXT]};
}

// The gods of the gacha machines on sale in page order (machine 1, refine materials, was retired by the user 2026-12-24; the others keep their numbers) (poc/gacha-v1/app.js opens ?machine=N; machineName there says the same words). Pictures are private: /api/gacha/assets/ answers a signed-in player only.
const PRIVATE = '/api/gacha/assets/hub/';
export const gachaDuty = rotation('gacha-god', ['頭上(A)時裝', '頭上(B)時裝', '頭中時裝', '頭下時裝', '多部位時裝', '披風時裝'].map((label, i) =>
  Object.freeze({id: 'god-' + (i + 2), machine: i + 2, label, thumb: PRIVATE + 'god-' + (i + 2) + '.webp'})));
export const taipeiWeekday = (now = new Date()) =>
  ({Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7})[new Intl.DateTimeFormat('en-US', {timeZone: 'Asia/Taipei', weekday: 'short'}).format(now)];
let shownDay = null; // the day whose sin the home shows: a page left open over midnight still opens the one it showed
export function auctionQuery(now) { return shownDay && shownDay !== taipeiWeekday(now) ? '&day=' + shownDay : ''; }
export function auctionDuty(now) {
  shownDay = taipeiWeekday(now);
  return {id: 'sin-' + shownDay, thumb: PRIVATE + 'sin-' + shownDay + '.webp'};
}
