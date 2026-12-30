// G8L-211 「去找〇〇」：手札線索與方向結果旁的一行字（蝴蝶翅膀小圖示＋去找〇〇），按了直接到那位居民身邊。
// 座標一律伺服器算：這裡只送「主線／支線」問下一位在哪（story op go），外地就送彩虹橋 storyGo，同圖就分段 explore_move 走過去。
// 不輪詢：位置和地圖都看既有的狀態推送（ui 在 native:state 時叫 tick），計時器只管「幾秒沒前進」和等眼睛開。
export const GO = Object.freeze({ leg: 48, stillMs: 4000, eyeMs: 3000, arriveMs: 45000 }); // 一段最多走幾格（explore_move 一次大約找 60 格的路）；幾秒沒前進算走不過去
// 佔位圖示：自己畫的單色蝴蝶翅膀，正式圖由中控換。樣式在 odin-story.css，不用行內樣式
export const WING = '<svg class="story-go-wing" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M11.2 11.4C8.6 7.2 5.4 4.6 2.8 4.9c-1 .1-1.5 1-1.2 2.2.5 2 2.4 3.6 4.7 4.3-1.9.5-3.3 1.6-3.6 3-.2 1.2.6 2.1 1.9 2.1 2.3 0 4.9-1.9 6.6-4.6Zm1.6 0c2.6-4.2 5.8-6.8 8.4-6.5 1 .1 1.5 1 1.2 2.2-.5 2-2.4 3.6-4.7 4.3 1.9.5 3.3 1.6 3.6 3 .2 1.2-.6 2.1-1.9 2.1-2.3 0-4.9-1.9-6.6-4.6Z"/><rect x="11.3" y="8.6" width="1.4" height="8.2" rx="0.7" fill="currentColor"/></svg>';
const BLOCKED = [
  ['dead', '現在倒下了，起身之後再去'],
  ['trade', '交易中，先把交易結束'],
  ['room', '聊天室中，先離開聊天室'],
  ['mapChanging', '正在換地圖，等一下再按'],
  ['ferry', '搭船中，下船之後再去'],
  ['cutscene', '演出中，演完再去'],
];
export const blockedText = state => BLOCKED.find(([key]) => state?.[key])?.[1] ?? null;
export const segmentTo = (from, to, leg = GO.leg) => { // 一段的終點：往目標走，橫直都最多 leg 格
  const clamp = v => Math.max(-leg, Math.min(leg, v));
  return { x: from.x + clamp(to.x - from.x), y: from.y + clamp(to.y - from.y) };
};

// deps：send(op, body) 問伺服器（story）；teleport(kind) 送彩虹橋 storyGo；walk(x, y) 送 explore_move（回 false＝沒送出）；
// eye() 確認奧丁之眼開著（沒開就打開），回 { ok, why }；state() 現在的 { map, x, y, hunting, dead, trade, mapChanging, ferry, cutscene, cooldownLeft }；
// confirm(text) 掛機先問；say(text) 一行提示；arrived() 到了（收起手札，不自動對話）；now／after 計時（測試可換）
export function createStoryGo({ send, teleport, walk, eye, state, confirm = () => true, say = () => {}, arrived = () => {}, now = Date.now, after = (fn, ms) => setTimeout(fn, ms), stopTimer = clearTimeout }) {
  let trip = null; // { kind, name, map, x, y, legTo, lastAt, lastPos, timer, mode: 'walk'|'teleport' }
  const end = text => { if (trip?.timer) stopTimer(trip.timer); trip = null; if (text) say(text); };
  function arm() { // 幾秒沒有前進就停下
    if (trip?.timer) stopTimer(trip.timer);
    trip.timer = after(() => { if (trip && now() - trip.lastAt >= GO.stillMs) end('走不過去，停在這裡'); else if (trip) arm(); }, GO.stillMs);
  }
  function leg() { // 同圖分段走：走到一段再接下一段
    const at = state(); if (!at || !Number.isFinite(at.x)) { end('走不過去，停在這裡'); return; }
    if (Math.max(Math.abs(at.x - trip.x), Math.abs(at.y - trip.y)) <= 1) { end(); arrived(); return; }
    trip.legTo = segmentTo(at, trip); trip.lastPos = { x: at.x, y: at.y }; trip.lastAt = now();
    if (!walk(trip.legTo.x, trip.legTo.y)) { end('走不過去，停在這裡'); return; }
    arm();
  }
  async function press(info) { // info：伺服器給的 { name, kind, here }；沒名字就不該有這一行
    if (!info?.name || trip) return false;
    const blocked = blockedText(state()); if (blocked) { say(blocked); return false; }
    if (!info.here && state()?.cooldownLeft > 0) { say(`彩虹橋冷卻中，還要等 ${Math.ceil(state().cooldownLeft)} 秒`); return false; }
    if (state()?.hunting && !confirm(`會先停下狩獵，去找${info.name}`)) return false;
    let target;
    try { target = await send('go', { kind: info.kind }); } catch (error) {
      say(error?.code === 'story_go_none' ? '現在沒有新的方向' : error?.code === 'story_go_nowhere' ? '那邊現在去不了' : '現在去不了，等一下再試'); return false;
    }
    if (!target?.name) { say('現在沒有新的方向'); return false; }
    trip = { kind: info.kind, name: target.name, map: target.map, x: target.x, y: target.y, mode: target.here ? 'walk' : 'teleport', lastAt: now(), lastPos: null, timer: null };
    if (target.here) {
      const opened = await eye().catch(() => ({ ok: false, why: '奧丁之眼打不開' }));
      if (!trip) return false;
      if (!opened?.ok) { end(opened?.why ?? '奧丁之眼打不開，先打開奧丁之眼再去'); return false; }
      leg(); return true;
    }
    if (state()?.cooldownLeft > 0) { const left = Math.ceil(state().cooldownLeft); end(`彩虹橋冷卻中，還要等 ${left} 秒`); return false; }
    try { await teleport(info.kind); } catch { end('現在去不了，等一下再試'); return false; }
    if (!trip) return false;
    trip.timer = after(() => { if (trip?.mode === 'teleport') end('還沒到，等一下再看看'); }, GO.arriveMs);
    return true;
  }
  function tick() { // 狀態推送來了：看走到哪了
    if (!trip) return;
    const at = state(); if (!at) return;
    if (trip.mode === 'teleport') { if (at.map === trip.map) { end(); arrived(); } return; }
    if (at.map !== trip.map) { end(); return; } // 換圖了：這趟不算
    if (!Number.isFinite(at.x)) return;
    if (!trip.lastPos || at.x !== trip.lastPos.x || at.y !== trip.lastPos.y) { trip.lastPos = { x: at.x, y: at.y }; trip.lastAt = now(); }
    if (Math.max(Math.abs(at.x - trip.x), Math.abs(at.y - trip.y)) <= 1) { end(); arrived(); return; }
    if (trip.legTo && Math.max(Math.abs(at.x - trip.legTo.x), Math.abs(at.y - trip.legTo.y)) <= 1) leg();
  }
  // 那一行字：像印在紙上的一行，沒有色塊、沒有膠囊外框。不能按的時候停用並寫出原因
  function line(doc, info) {
    if (!info?.name) return null;
    const row = doc.createElement('p'); row.className = 'story-go';
    const key = doc.createElement('button'); key.type = 'button'; key.className = 'story-go-key';
    key.innerHTML = WING; const label = doc.createElement('span'); label.textContent = `去找${info.name}`; key.append(label);
    const why = doc.createElement('span'); why.className = 'story-go-why';
    const at = state(), blocked = blockedText(at), cooling = !info.here && at?.cooldownLeft > 0;
    if (blocked || cooling) { key.disabled = true; why.textContent = blocked ?? `彩虹橋冷卻中，還要等 ${Math.ceil(at.cooldownLeft)} 秒`; }
    key.addEventListener('click', event => { event.stopPropagation(); void press(info); });
    row.append(key); if (why.textContent) row.append(why);
    return row;
  }
  return {
    press, tick, line,
    cancel() { if (trip?.mode === 'walk') end(); }, // 玩家自己動搖桿或點地板：取消這趟走路
    active: () => trip !== null,
    diagnostics: () => ({ trip: trip && { kind: trip.kind, mode: trip.mode, map: trip.map } }),
  };
}
