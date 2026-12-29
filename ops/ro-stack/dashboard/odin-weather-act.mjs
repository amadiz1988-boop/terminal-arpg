// G8L-211 氣象互動共用：誰站得住（坐下、背風、三人擠一起）、被推時身體怎麼演、身上積多少沙。沙塵暴、塵捲風、暴風雪同一套，玩家學一次就會。
// 只有算式與有上限的小表，不碰 WebGL、不連線、沒有計時器。「誰被推、推幾格」由遊戲伺服器決定；這裡的判斷只拿來畫，不拿來改位置。
// 原廠對照：rAthena 擊退＝skill_blown→clif_blown（只送新位置，客戶端直接移過去）。這裡在同一個新位置上補「滑過去、身體斜」，不播受擊動作（使用者：不要一抖一抖）。
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const RESIST = Object.freeze({ lee: 4, near: 1.5, crowd: 3 }); // 背風看幾格、幾格內算擠在一起、幾個人（含自己）
export const PEOPLE = 24; // 最多算幾個人（同雨雪碰人的名單）

// 背風：風吹來的方向 4 格內有擋得住風的格子。solid(x, z)：這一格不能走、又不是水。dir＝風往哪裡吹
export function leeOf(solid, [x, z], dir) {
  if (!solid) return false;
  for (let i = 1; i <= RESIST.lee; i++) if (solid(Math.floor(x - dir[0] * i), Math.floor(z - dir[1] * i))) return true;
  return false;
}
// 站得住的理由：'sit'、'lee'、'crowd'；null＝會被推。people 只看位置
export function shelterOf(me, people, dir, solid = null) {
  if (me.sitting) return 'sit';
  if (leeOf(solid, [me.x, me.z], dir)) return 'lee';
  let n = 1; for (const p of people) if (p.id !== me.id && Math.hypot(p.x - me.x, p.z - me.z) <= RESIST.near) n++;
  return n >= RESIST.crowd ? 'crowd' : null;
}

// 伺服器說「這個人被推了」才演。msg：{ id 角色, key 這一次的編號, kind: 'push'｜'knock'｜'spin', at 伺服器毫秒, from: [x, z], to: [x, z] }
//   push 陣風推一格、knock 沙牆撞退、spin 捲進塵捲風轉一圈甩出來。
// 規則：同一個 key 只演一次；晚到太久（3 秒）的不演；同一個人只留最新一個；最多 24 筆，滿了丟最舊並記在 lost；自己一走（moved）馬上停，永遠不鎖操作。
export const MOVES = Object.freeze({ push: 520, knock: 760, spin: 1250 });
const LATE = 3000, KEYS = 128;
export function createReactions({ calm = false } = {}) {
  const live = new Map(), seen = new Set(); let lost = 0;
  return {
    push(msg, now) {
      if (!MOVES[msg?.kind] || !Array.isArray(msg.from) || !Array.isArray(msg.to) || !Number.isFinite(msg.at) || seen.has(msg.key)) return false;
      seen.add(msg.key); if (seen.size > KEYS) seen.delete(seen.values().next().value);
      if (now - msg.at > LATE || (live.get(msg.id)?.at ?? -Infinity) > msg.at) return false;
      live.delete(msg.id); live.set(msg.id, msg); if (live.size > PEOPLE) { live.delete(live.keys().next().value); lost++; }
      return true;
    },
    moved(id) { return live.delete(id); }, // 玩家推搖桿、點地：動作讓給走路
    clear() { live.clear(); seen.clear(); },
    active(now) { for (const [id, m] of live) if (now - m.at >= MOVES[m.kind]) live.delete(id); return [...live.values()].filter(m => now >= m.at); },
    // 畫這個人時加上去的：slide 離新位置還差幾格、lean 身體往哪邊斜（弧度，[x, z]）、turn 轉幾圈、lift 離地幾格。沒有＝null
    pose(id, now) {
      const m = live.get(id), t = m ? (now - m.at) / MOVES[m.kind] : -1; if (!(t >= 0 && t < 1)) return null;
      const d = [m.from[0] - m.to[0], m.from[1] - m.to[1]], n = Math.hypot(...d), k = calm ? 0.5 : 1, spin = m.kind === 'spin';
      const left = spin ? 1 - smooth(0.62, 1, t) : (1 - t) ** 2.2, tilt = (spin ? 0.16 : m.kind === 'knock' ? 0.62 : 0.34) * k * smooth(0, 0.16, t) * (1 - smooth(0.42, 1, t)); // 一次斜過去、一次站回來，中間不抖
      return { kind: m.kind, t, slide: [d[0] * left, d[1] * left], lean: n ? [-d[0] / n * tilt, -d[1] / n * tilt] : [0, 0], turn: spin ? k * smooth(0, 0.8, t) : 0, lift: spin ? 0.3 * k * Math.sin(Math.PI * clamp(t / 0.8)) : 0 };
    },
    diagnostics: () => ({ live: live.size, lost }),
  };
}

// 身上積的沙：照「站在哪、停多久」自己算，不用傳。走十格或搖頭抖掉；抖掉那一刻回一筆（畫一團沙落下來）。
export const COAT = Object.freeze({ fullS: 40, steps: 10, shed: 0.25, forgetMs: 15000 });
export function createCoat() {
  const m = new Map();
  return {
    // rate(p) 0～1：這個人現在沾得多快。回 [{ id, x, z, ground, at, amount }]：這一刻抖掉的人
    step(people, now, rate) {
      const off = [];
      for (const p of people.slice(0, PEOPLE)) {
        let c = m.get(p.id); if (!c) m.set(p.id, c = { amount: 0, x: p.x, z: p.z, gone: 0, at: now, seen: now });
        const dt = clamp((now - c.at) / 1000, 0, 1), far = Math.hypot(p.x - c.x, p.z - c.z), r = clamp(rate(p) || 0); // 切到背景再回來：最多補一秒
        c.at = c.seen = now; c.x = p.x; c.z = p.z; c.amount = clamp(c.amount + r * dt / COAT.fullS);
        if (r > 0.5 || far > 4) c.gone = 0; else c.gone += far; // 還在沙裡抖不掉；一次跳太遠是瞬移
        if (p.shake || c.gone >= COAT.steps) { if (c.amount > COAT.shed) off.push({ id: p.id, x: p.x, z: p.z, ground: p.ground ?? 0, at: now, amount: c.amount }); c.amount = 0; c.gone = 0; }
      }
      for (const [id, c] of m) if (now - c.seen > COAT.forgetMs || m.size > PEOPLE * 4) m.delete(id);
      return off;
    },
    amount: id => m.get(id)?.amount ?? 0,
    size: () => m.size, clear: () => m.clear(),
  };
}
