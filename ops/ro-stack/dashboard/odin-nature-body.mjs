// G8L-211 自然力打在人身上的樣子（各種天氣共用一份：大浪、震波、陣風、慢慢被拉走）：被推著滑、膝蓋一彎站不穩；沖倒、躺一下、坐起來、站好；身上濕了滴水。
// 姿勢的依據（逐格照片）：Van der Meer 等 2022 圖 16、17、表 3（doi 10.48438/jchs.2022.0015）：水碰到腳 0.10～0.12 秒就站不住；腳先被沖走，頭和身體留在推來的那一側；沖不倒的人膝蓋彎、身體頂著水。
// 誰被推、推到哪一格由遊戲伺服器決定（E:/codex-task-data/g211-nature-force/伺服器約定.md 第 3 節），這裡只管看起來的樣子：
//   slide 換到新的一格 → 滑過去，不是跳過去（自然力在作用的那張圖才這樣，打怪的擊退照原廠）；force 的 gust → 演站不穩或跌倒。兩筆誰先到都可以。
// 姿勢只在「畫的那一刻」換上、畫完還原：角色自己的動作、血量、能不能走都沒動，別的程式看到的還是站著；倒地用角色原本的倒地圖，不是死亡狀態，也不出聲。
// 原廠對照：roBrowserLegacy 的擊退是瞬間換位置（Engine/MapEngine/Entity.js:460 onEntityJump），沒有滑行、後仰、跌倒爬起。
const mix = (a, b, k) => a + (b - a) * k, smooth = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
// cell 滑一格幾毫秒（前快後慢；一開始和水一樣快，每秒 7.6 格，不會跑到水前面）、least 最少滑多久、lean 站不穩斜幾度、slip 幾毫秒後腳才滑開、down 幾毫秒後倒地（腰的高度落到地上約 0.43 秒）、wait 伺服器說可以動了以後最多再躺多久（等水退）、sit 坐起來多久、stand 站穩多久、wet 身上濕多久、drip 隔幾毫秒滴一次：剛離開水～快乾了、ahead 自己那一筆「停」比「滑」早幾毫秒到（rift-core.js：自己的走和停不等現場畫面那 0.2 秒）
export const BODY = Object.freeze({ cell: 290, least: 420, lean: 13, slip: 100, down: 520, wait: 1300, sit: 430, stand: 320, wet: 9000, skid: 90, drip: [120, 900], ahead: 200 });
export const glideMs = cells => Math.max(BODY.least, BODY.cell * cells), glideAt = q => 1 - (1 - Math.min(1, Math.max(0, q))) ** 2.2; // 滑到幾成
// 這一刻的姿勢。fall：跌倒；ms：滑多久；up：幾毫秒時開始爬起（還沒決定＝Infinity）→ act 用哪個動作、lean 頭往推來的那一側斜幾度（負＝往被推的方向）、tall 站多高（1＝沒變）、done 演完了
export function poseAt({ fall, ms, up = Infinity }, t) {
  if (!fall) { const k = smooth(40, 220, t) * (1 - smooth(ms * 0.75, ms + 260, t)); return { act: t < ms + 60 ? 'HURT' : null, lean: BODY.lean * k - 5 * smooth(ms * 0.8, ms + 200, t) * (1 - smooth(ms + 200, ms + 520, t)), tall: 1 - 0.09 * k, done: t > ms + 520 }; } // 頂著水、膝蓋彎；水一過，收不住往後晃一下
  if (t < BODY.down) { const k = Math.max(0, t - BODY.slip) / (BODY.down - BODY.slip); return { act: 'HURT', lean: 68 * k * k, tall: 1 - 0.12 * k, done: false }; } // 腳被沖走，越倒越快
  if (t < up) return { act: 'DIE', lean: 5 * Math.sin((t - BODY.down) * 0.009) * Math.exp(-(t - BODY.down) / 700), tall: 1, done: false }; // 躺著，水還在晃
  const r = t - up; return r < BODY.sit ? { act: 'SIT', lean: 0, tall: mix(0.90, 1, smooth(0, 160, r)), done: false } : { act: null, lean: 0, tall: mix(0.86, 1, smooth(BODY.sit, BODY.sit + BODY.stand, r)), done: r > BODY.sit + BODY.stand };
}
export const tintAt = (t, k) => 1 - 0.34 * k * smooth(0, 120, t) * (1 - smooth(BODY.wet * 0.45, BODY.wet, t)); // 濕了：暗一點、偏冷（三成四是看畫面調的），慢慢乾
const MID = -40; // 身體中間在腳底上面幾個像素
const BACK = 13; // 自己被捲起來時鏡頭最少離柱子幾格：再近柱子會因為貼著鏡頭而淡掉
const MUTE = Object.freeze({ play() {}, free() {}, freeOnAnimationEnd() {}, playEX() {}, setGID() {}, emit() {} }); // 倒地圖自己帶聲音（那是死掉的叫聲）：不出聲
// blowing()：這張圖現在有自然力在作用嗎；deep(x, y)：那一格的水現在多深（格；沒有水＝0）；fx(哪一種, 人, 往哪邊 [x, y], 多大)：這種天氣自己的水花、塵土（skid 滑的時候腳邊、fall 倒下、lie 躺著的每一格、drip 滴水）；tick：現在幾毫秒
export function installBodies({ EntityManager, SpriteRenderer, Camera, Altitude, tick = () => Date.now(), blowing = () => false, deep = () => 0, fx = () => {} }) {
  const bodies = new Map(), way = [0, 0]; let tilt = null, draw = null, swirl = null, taken = null; // 一個人一筆；tilt：正在畫的這個人怎麼斜
  const body = e => { let b = bodies.get(e); if (!b) bodies.set(e, b = { e, glide: null, pose: null, carry: null, wet: -Infinity, soak: 0, next: 0, drop: 0, dir: [0, 0] }); return b; };
  const place = (e, x, y) => { e.position[0] = x; e.position[1] = y; e.position[2] = Altitude.getCellHeight(x, y); };
  function slide(e, x, y, wait = 0) { // 從現在站的地方滑過去；wait：幾毫秒後才動
    const now = tick() + wait, [x0, y0] = e.position, far = Math.hypot(x - x0, y - y0), b = body(e); e.resetRoute(); if (e.action === e.ACTION.WALK) e.setAction({ action: e.ACTION.IDLE, frame: 0, repeat: true, play: true });
    if (!(far > 0.05 && far < 9)) { b.glide = null; place(e, x, y); return; } b.glide = { x0, y0, x1: x, y1: y, at: now, ms: glideMs(Math.max(Math.abs(x - x0), Math.abs(y - y0))) }; b.dir = [(x - x0) / far, (y - y0) / far]; b.next = now; if (b.pose && !b.pose.fall) b.pose.ms = b.glide.ms;
  }
  function force(event) {
    const e = EntityManager.get(event.id); if (!e?.position) return; const b = body(e), now = tick(), fall = Boolean(event.fall);
    if (Number.isInteger(event.x) && Number.isInteger(event.y) && !b.glide && (Math.abs(e.position[0] - event.x) > 0.5 || Math.abs(e.position[1] - event.y) > 0.5)) slide(e, event.x, event.y); // 滑動那一筆還沒到：照這一筆的位置先走。沒寫位置＝他已經自己走開了：只演站不穩，不移
    b.pose = { fall, at: now, ms: b.glide?.ms ?? BODY.least, lie: Math.max(event.ms || 0, BODY.down), up: Infinity, was: null, anim: null }; b.wet = now; b.soak = 1; b.drop = now + 900; fx(fall ? 'fall' : 'skid', e, b.dir, 1);
  }
  // 被龍捲風捲起來：繞著漩渦中心越轉越快、越來越高；ms 到了伺服器把人送走（換圖或離場＝這一筆自動收掉）。過了 3 秒人還在，就放回原地
  function carry(event) {
    const e = EntityManager.get(event.id); if (!e?.position || !swirl?.(0, [e.position[0] + 0.5, e.position[1] + 0.5])) return false; const b = body(e), [x, y, z] = e.position; e.resetRoute(); if (e.action === e.ACTION.WALK) e.setAction({ action: e.ACTION.IDLE, frame: 0, repeat: true, play: true });
    const m = Camera.modelView, far = Math.hypot(m[0] * m[12] + m[1] * m[13] + m[2] * m[14] + x + 0.5, m[8] * m[12] + m[9] * m[13] + m[10] * m[14] + y + 0.5); // 鏡頭現在離人幾格（水平）
    b.glide = null; b.carry = { at: tick(), ms: event.ms || 2000, x, y, z, turn: 0, off: null, back: Math.max(0, BACK - far) }; b.pose = { fall: false, at: b.carry.at, ms: b.carry.ms + 3000, was: null, anim: null }; taken?.(e, b.carry.ms); return true;
  }
  function rise(b, now) {
    const { e, carry: c } = b, t = (now - c.at) / 1000, p = t * 1000 < c.ms + 3000 && swirl?.(t, [c.x + 0.5, c.y + 0.5]); if (!p) { place(e, c.x, c.y); b.carry = b.pose = null; return; }
    place(e, p.x - 0.5, p.z - 0.5); e.position[2] = Math.max(e.position[2], c.z) + p.height; c.turn = p.roll * 180 / Math.PI; c.off = null; if (Camera.target !== e || !p.mid) return;
    // 鏡頭跟的是這個人：位置改放「鏡頭該看的地方」（滑到柱子前面、退開、跟著往上但慢一點），人畫在真的位置（dress）。所以看得到人繞著柱子轉、越高越遠
    const m = Camera.modelView, n = Math.hypot(m[2], m[10]) || 1, q = smooth(0, 1.2, t), [x, y, z] = e.position; e.position[0] = mix(c.x, p.mid[0] - 0.5 + m[2] / n * c.back, q); e.position[1] = mix(c.y, p.mid[1] - 0.5 + m[10] / n * c.back, q); e.position[2] = c.z + 0.72 * p.height; c.off = [x, y, z];
  }
  function step(b, now) { // 每格一次；回傳還要不要演
    const { e, glide: g, pose: p } = b; if (!e.position || EntityManager.get(e.GID) !== e) return false; // 離場、換圖（每次進圖人都是新的）：收掉
    if (b.carry) { rise(b, now); return true; }
    if (g) { const k = glideAt((now - g.at) / g.ms); place(e, mix(g.x0, g.x1, k), mix(g.y0, g.y1, k)); if (now >= b.next) { b.next = now + BODY.skid; if (k < 0.96) fx('skid', e, b.dir, 1 - k); } if (now - g.at >= g.ms) { place(e, g.x1, g.y1); b.glide = null; } }
    if (p) { const t = now - p.at; if (p.up === Infinity && p.fall && t >= p.lie && (deep(e.position[0], e.position[1]) < 0.12 || t >= p.lie + BODY.wait || e.action !== e.ACTION.IDLE)) p.up = t; if (t > BODY.down && !b.glide && e.action === e.ACTION.WALK) b.pose = null; else if (poseAt(p, t).done) b.pose = null; } // 自己走動了：不擋
    if (p?.fall && p.up === Infinity && now - p.at > BODY.down) fx('lie', e, b.dir, 1); const dry = (now - b.wet) / (BODY.wet * 0.7); if (dry < 1 && now >= b.drop) { b.drop = now + mix(BODY.drip[0], BODY.drip[1], dry); fx('drip', e, b.dir, b.soak * (1 - dry)); } return Boolean(b.glide || b.pose || now - b.wet < BODY.wet);
  }
  function lean(blend) { // 代替 SpriteRenderer.render：繞腳底轉、壓低、弄濕（this＝SpriteRenderer）。腳下的影子照舊
    if (this.shadowQueue || !tilt) return draw.call(this, blend); const { offset, size, color, angle } = this, [ox, oy] = offset, [, h] = size, [r, g, bl] = color, { turn, tall, dim, mid } = tilt, a = turn * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), y = oy * tall - mid; // mid：繞哪裡轉（0＝腳底；被捲起來繞身體中間）
    offset[0] = ox * c - y * s; offset[1] = ox * s + y * c + mid; size[1] = h * tall; this.angle = angle + turn; color[0] = r * dim; color[1] = g * mix(dim, 1, 0.25); color[2] = bl * mix(dim, 1, 0.4);
    try { return draw.call(this, blend); } finally { offset[0] = ox; offset[1] = oy; size[1] = h; this.angle = angle; color[0] = r; color[1] = g; color[2] = bl; }
  }
  function dress(b, now, own, args) { // 換上這一刻的姿勢畫一次，畫完還原。倒地：當成一分鐘前就倒了，原廠自己停在那個動作的最後一格（EntityRender.js calcAnimation）
    const { e, pose } = b, p = pose && poseAt(pose, now - pose.at), m = Camera.modelView, { action, animation, sound } = e, was = SpriteRenderer.render, side = m[0] * b.dir[0] + m[8] * b.dir[1], near = m[2] * b.dir[0] + m[10] * b.dir[1]; // 被推的方向在畫面上往右幾成、朝鏡頭幾成：往旁邊推看得到斜，朝鏡頭推看到的是變矮
    if (p?.act && e.ACTION[p.act] >= 0) { if (pose.was !== p.act) { pose.was = p.act; pose.anim = { tick: now - 6e4, frame: p.act === 'HURT' ? 1 : 0, repeat: false, play: p.act === 'DIE', next: false, delay: 0, save: false }; } e.action = e.ACTION[p.act]; e.animation = pose.anim; e.sound = MUTE; }
    const l = b.carry ? 0 : p?.lean ?? 0; tilt = { mid: b.carry ? MID : 0, turn: b.carry?.turn ?? -l * side, tall: (p?.tall ?? 1) * (1 - 0.008 * Math.abs(l) * Math.abs(near)), dim: tintAt(now - b.wet, b.soak) }; draw = was; SpriteRenderer.render = lean;
    const at = b.carry?.off, seat = at && [...e.position]; if (at) [e.position[0], e.position[1], e.position[2]] = at;
    try { return own.apply(e, args); } finally { if (at) [e.position[0], e.position[1], e.position[2]] = seat; SpriteRenderer.render = was; tilt = null; e.action = action; e.animation = animation; e.sound = sound; }
  }
  const people = EntityManager.render;
  EntityManager.render = function (...args) { // 要裝在人物影子、海面之前：它們包在外面，影子跟著斜、泡在水裡那一層也對
    if (!bodies.size || args[4]) return people.apply(this, args); const now = tick(), changed = [];
    for (const [e, b] of bodies) { if (!step(b, now)) { bodies.delete(e); continue; } const own = e.renderEntity; changed.push([e, own]); e.renderEntity = (...a) => dress(b, now, own, a); }
    try { return people.apply(this, args); } finally { for (const [e, own] of changed) e.renderEntity = own; }
  };
  return {
    // 現場推送進來先問這裡；回傳 true＝這一筆收走了，不用再交給原廠
    take(event) {
      if (event.e === 'force') { if (event.act === 'carry') return carry(event); if (event.act !== 'gust') return false; force(event); return true; }
      if (event.e !== 'slide' && event.e !== 'stop' && event.e !== 'mv' && event.e !== 'in') return false; const e = EntityManager.get(event.id), b = e && bodies.get(e); if (b?.carry) { if (event.e === 'slide' || event.e === 'stop') return true; b.carry = b.pose = null; } // 正在天上：地上的位置不理；又走動、重新進來＝沒被送走
      if (event.e === 'slide') { if (!e?.position || !blowing()) return false; slide(e, event.x, event.y); return true; }
      if (event.e === 'stop') { // 擊退後面跟著的那筆「停在這一格」：正在滑過去，不要跳。自己的比「滑」先到：差一格半以上就是被推走的（走路的停差不到），等「滑」來了一起走，沒來也會到
        if (b?.glide && b.glide.x1 === event.x && b.glide.y1 === event.y) return true; if (!e?.position || !blowing() || Math.hypot(event.x - e.position[0], event.y - e.position[1]) < 1.5) return false; slide(e, event.x, event.y, BODY.ahead); return true;
      }
      if (b) b.glide = null; return false; // 開始走路：從現在的位置走；重新進來：位置照新的
    },
    // 漩渦給的：(捲起來幾秒, 從哪裡 [x, z]) → { x, z, height, roll }；沒有漩渦＝null（odin-weather-stage.mjs 裝上）
    set swirl(f) { swirl = f; }, set taken(f) { taken = f; }, // taken(誰, 幾毫秒後被送走)：開始被捲
    wet(e, k = 0.5) { const b = body(e), now = tick(); if (now - b.wet > 2500 || k > b.soak) { b.wet = now; b.soak = k; b.drop = now + 700; } }, // 被潑到：不推，只濕
    way: e => { const b = bodies.get(e); way[0] = b?.dir[0] ?? 0; way[1] = b?.dir[1] ?? 0; return way; },
    clear() { bodies.clear(); }, get size() { return bodies.size; }, diagnostics: () => [...bodies.values()].map(b => ({ id: b.e.GID, glide: Boolean(b.glide), pose: b.pose && (b.pose.fall ? 'fall' : 'skid'), up: b.pose?.up })),
  };
}
