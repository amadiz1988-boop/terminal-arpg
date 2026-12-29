// G8L-211 氣象互動共用：誰站得住（坐下、背風、三人擠一起）。沙塵暴、塵捲風、暴風雪同一套，玩家學一次就會。被推時身體怎麼演在 odin-nature-body.mjs、身上積沙積雪在 odin-gfx-bodysnow.mjs。
// 只有算式，不碰 WebGL、不連線、沒有計時器。「誰被推、推幾格」由遊戲伺服器決定；這裡的判斷只拿來畫，不拿來改位置。
export const RESIST = Object.freeze({ lee: 4, near: 2, crowd: 3 }); // 背風看幾格、幾格內算擠在一起、幾個人（含自己）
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
