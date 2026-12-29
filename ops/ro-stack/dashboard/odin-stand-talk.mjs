// G8L-211 站著不動、可以點了聊天的 NPC（使用者 12/29）：名字、招呼、人像對照是私有資料，不放公開檔；走到那座城才跟伺服器要那座城的（POST /api/social/npc op: stand）。
// maps()：伺服器說哪幾座城有（關著＝空的，馬上就點不到）；ask(城)：{ 編號: { name, hi, bye, re, tap, face } }，還不能聊的是 { quiet, hi, emo }。失敗過一分鐘再試
// looks()：外觀編號 → 新人像（look-faces.json），第一次有人要看才抓（進城就先要，odin-greet-bar.mjs），走動的居民也用；抓不到就用他自己的小人
// turns()：現在輪到誰的代號（世界樹服務人員，service-rotation.mjs）：同一個位子有好幾個人輪班，編號多一段「:代號」；npc 是跟伺服器說的那個編號
export function createStandTalk({ maps, ask, looks = async () => ({}), turns = () => [], now = () => performance.now() }) {
  const towns = new Map(); let faces = null;
  const load = () => { if (!faces) { faces = {}; Promise.resolve().then(looks).then(v => { faces = v; }).catch(() => { faces = null; }); } };
  function enter(map) {
    if (!maps().includes(map)) return null;
    let t = towns.get(map); if (t && !(t.failed && now() - t.at > 60000)) return t;
    load(); towns.set(map, t = { at: now(), people: null, failed: false }); const mine = t;
    mine.done = Promise.resolve().then(() => ask(map)).then(people => { mine.shift = new Set(Object.keys(people).filter(k => k.split(':').length > 3).map(k => k.slice(0, k.lastIndexOf(':')))); mine.people = people; }).catch(() => { mine.failed = true; }); return t;
  }
  return { enter, ready: map => enter(map)?.done, // 那座城的名單到了
    around: (map, [x, y]) => [...new Set(Object.entries(towns.get(map)?.people ?? {}).filter(([, p]) => !p.quiet).map(([id]) => id.split(':').slice(0, 3).join(':')))].map(id => { const [X, Y] = id.split(':')[2].split(',').map(Number); return { id, d: Math.max(Math.abs(X - x) * 1.6, Math.abs(Y - y)) }; }), // 誰站在這附近：直拿手機，左右看得比前後少
    look: key => { load(); return Object.hasOwn(faces, key) ? faces[key] : null; }, get: id => {
    const t = enter(String(id).split(':')[0]), P = t?.people; if (!P) return null; if (Object.hasOwn(P, id)) return P[id]; if (!t.shift.has(id)) return null;
    const npc = turns().map(who => [id, who].join(':')).find(k => Object.hasOwn(P, k)); return npc ? { ...P[npc], npc } : null;
  } };
}
