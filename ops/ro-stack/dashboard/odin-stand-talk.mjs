// G8L-211 站著不動、可以點了聊天的 NPC（使用者 12/29）：名字、招呼、人像對照是私有資料，不放公開檔；走到那座城才跟伺服器要那座城的（POST /api/social/npc op: stand）。
// maps()：伺服器說哪幾座城有（關著＝空的，馬上就點不到）；ask(城)：{ 編號: { name, hi, bye, re, tap, face } }，還不能聊的是 { quiet, hi, emo }。失敗過一分鐘再試
// looks()：外觀編號 → 新人像（look-faces.json），第一次進有人的城才抓；抓不到就用他自己的小人
export function createStandTalk({ maps, ask, looks = async () => ({}), now = () => performance.now() }) {
  const towns = new Map(); let faces = null;
  function enter(map) {
    if (!maps().includes(map)) return null;
    let t = towns.get(map); if (t && !(t.failed && now() - t.at > 60000)) return t;
    if (!faces) { faces = {}; Promise.resolve().then(looks).then(v => { faces = v; }).catch(() => { faces = null; }); }
    towns.set(map, t = { at: now(), people: null, failed: false }); const mine = t;
    Promise.resolve().then(() => ask(map)).then(people => { mine.people = people; }).catch(() => { mine.failed = true; }); return t;
  }
  return { enter, look: key => (faces && Object.hasOwn(faces, key) ? faces[key] : null), get: id => { const t = enter(String(id).split(':')[0])?.people; return t && Object.hasOwn(t, id) ? t[id] : null; } };
}
