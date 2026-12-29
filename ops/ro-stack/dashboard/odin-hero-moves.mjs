// G8L-211 主角怪放招（使用者 12/25：從頭到尾一直放技能、用天翼之鍊自己的特效、不要普攻）。
// 伺服器（Native src/map/tw_hero.cpp）一招演完放下一招，三到五招照順序循環，用固定的技能編號說「這是第幾招」；這裡依（怪物編號, 第幾招）
// 換成那位主角自己的天翼招式：動作（精靈裡接在五個怪物動作後面，原長度）＋特效（一位一張圖集）。每位玩家收到同一筆推送，看到同一招；沒有自己的計時器。
// 原廠：Legacy 的特效類別（StrEffect 不看貼圖座標、2D／3D 一格一張圖）沒有「一張圖集逐格播」的，所以照它的介面寫一個小類別交給 EffectManager 畫；
//   擺法與速度照天翼客戶端 world_skill_effects.gd：4 目標腳下、7 施放者身上、8 地面、1 追著目標飛、5／6 往目標方向飛出去。
// 圖集：手機收 ASTC（512 KB 顯示卡記憶體、下載約 200～290 KB），收不了的電腦用 webp。主角進場才抓那一位的，最多留兩位。抓不到、還沒到：動作照演、沒有特效。
// 成本：同時最多兩三個特效，一個就是一次四個點的繪製；沒有主角在放招時什麼都不跑。不佔 odin-mob-swarm 的特效名額（最多就這兩三個）。
export const HEROES = [22280, 22293], FIRST_SKILL = 184, KEEP = 2; // 184 NPC_WATERATTACK … 188＝第 1～5 招（tw_hero.cpp HERO_MOVES）
const CELL_PX = 35, BODY = 40, FAST = 500, SHORTEST = 280, THROUGH = 4, WIDEST = 1.5; // 一格 35 像素；半身高；飛行每秒像素；最短飛多久；穿過去飛幾格；最大佔畫面多少（2＝滿版：沉浸的鏡頭很近，不縮會整面都是特效，手機也多畫好幾倍的點）
const isHero = cls => cls >= HEROES[0] && cls <= HEROES[1], FLIES = new Set([1, 5, 6]), PLAIN = Object.freeze([1, 1, 1, 1]);

const VS = `#version 300 es
precision highp float;
in vec2 aCorner; out vec2 vUv; uniform mat4 uModelView, uProjection; uniform vec3 uAt; uniform vec4 uBox, uUv; uniform vec2 uTurn;
void main() {
  vec2 p = uBox.xy + vec2(aCorner.x, -aCorner.y) * uBox.zw; p = vec2(p.x * uTurn.x - p.y * uTurn.y, p.x * uTurn.y + p.y * uTurn.x);
  vec4 v = uModelView * vec4(uAt.x + 0.5, -uAt.z, uAt.y + 0.5, 1.0); v.xy += p / ${CELL_PX}.0; gl_Position = uProjection * v;
  vUv = uUv.xy + (aCorner + 0.5) * uUv.zw;
}`, FS = `#version 300 es
precision mediump float;
in vec2 vUv; out vec4 color; uniform sampler2D uSheet; uniform vec4 uTint;
void main() { color = texture(uSheet, vUv) * uTint; if (color.a < 0.004) discard; }`; // 圖集已先乘好透明度

let program = null, corners = null, view = null, lens = null;
// Legacy 特效類別的介面（EffectManager.js add／render）：類別 init／beforeRender／afterRender／free，實例 init／render／free、ready、needCleanUp
export class HeroMove {
  // fx：招式資料；tex：圖集；box：圖集寬高；from、to：施放者、目標（Legacy entity）；start：幾時出現
  // tint(過了幾毫秒)：[紅, 綠, 藍, 幾成]（已乘好透明度），沒給＝原樣（odin-potion-fx.mjs 的淡入淡出與環境光）
  constructor({ fx, tex, box, from, to, start, tint = () => PLAIN }) {
    const here = [...from.position], there = to ? [...to.position] : here, dx = there[0] - here[0], dy = there[1] - here[1], far = Math.hypot(dx, dy) || 1;
    Object.assign(this, { fx, tex, box, start, tint, flies: FLIES.has(fx.mode), follow: fx.mode === 4 ? to : fx.mode === 7 ? from : null, at: fx.mode === 7 || FLIES.has(fx.mode) ? here : there, here, there });
    if (this.flies) {
      if (fx.mode !== 1) this.there = [here[0] + dx / far * THROUGH, here[1] + dy / far * THROUGH, there[2]]; // 穿過去，不是停在目標上
      this.ms = fx.mode === 1 ? Math.max(SHORTEST, far * CELL_PX / FAST * 1000) : Math.min(fx.ms, THROUGH * CELL_PX / FAST * 1000);
    } else this.ms = fx.ms;
    this.position = [...this.at]; this.wide = Math.max(1, ...fx.f.map(f => f[6] || 0)); this.tall = Math.max(1, ...fx.f.map(f => f[7] || 0));
  }
  init() { this.ready = true; }
  free() { this.ready = false; }
  render(gl, tick) {
    const t = (tick - this.start) / this.ms; if (t >= 1) { this.needCleanUp = true; return; }
    const f = this.fx.f[Math.floor(t * this.fx.f.length)], p = this.position; if (!f) return; // 還沒開始（t 是負的）也沒有格
    if (this.flies) for (let i = 0; i < 3; i++) p[i] = this.here[i] + (this.there[i] - this.here[i]) * t;
    else if (this.follow) for (let i = 0; i < 3; i++) p[i] = this.follow.position[i];
    const eye = r => view[r] * (p[0] + 0.5) - view[4 + r] * p[2] + view[8 + r] * (p[1] + 0.5) + view[12 + r], deep = -eye(2); if (deep <= 0) return; // 在鏡頭後面
    let turn = 0;
    if (this.flies) { // 畫面上往哪飛：近的一端看起來跑得快，所以連遠近一起算
      const d = this.there.map((v, i) => v - this.here[i]), go = r => view[r] * d[0] - view[4 + r] * d[2] + view[8 + r] * d[1], back = -go(2);
      turn = Math.atan2(go(1) * deep - eye(1) * back, go(0) * deep - eye(0) * back) + this.fx.dir * Math.PI / 180;
    }
    const k = Math.min(1, WIDEST * CELL_PX * deep / Math.max(this.wide * lens[0], this.tall * lens[5]));
    const { uniform } = program, up = this.flies || this.fx.mode === 7 || this.fx.y <= 10 ? BODY : 0; // y 10 以下的定點招：天翼俯視、以地面為圓心；這裡鏡頭低，抬到身上才像打中人
    gl.uniform3fv(uniform.uAt, p); gl.uniform2f(uniform.uTurn, Math.cos(turn), Math.sin(turn));
    // 飛的：圖轉向，抬高的那一段不跟著轉，所以先反轉回來
    const ox = this.fx.x * k, oy = this.fx.y * k + up, c = Math.cos(turn), s = Math.sin(turn);
    gl.uniform4f(uniform.uBox, ox * c + oy * s + f[4] * k, oy * c - ox * s - f[5] * k, f[6] * k, f[7] * k);
    gl.uniform4f(uniform.uUv, f[0] / this.box[0], f[1] / this.box[1], f[2] / this.box[0], f[3] / this.box[1]);
    gl.uniform4f(uniform.uTint, ...this.tint(tick - this.start));
    gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  // compile：WebGL.createShaderProgram（odin-rbl-effect-free.mjs 接上，並在 logo 期間先編好）
  static init(gl) {
    program = this.compile(gl, VS, FS); corners = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW); this.ready = true;
  }
  static free(gl) { if (program) gl.deleteProgram(program); if (corners) gl.deleteBuffer(corners); program = corners = null; this.ready = false; }
  static beforeRender(gl, modelView, projection) {
    const { uniform, attribute } = program; view = modelView; lens = projection;
    gl.useProgram(program); gl.bindBuffer(gl.ARRAY_BUFFER, corners); gl.enableVertexAttribArray(attribute.aCorner); gl.vertexAttribPointer(attribute.aCorner, 2, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(uniform.uModelView, false, modelView); gl.uniformMatrix4fv(uniform.uProjection, false, projection); gl.uniform1i(uniform.uSheet, 0); gl.activeTexture(gl.TEXTURE0);
    gl.depthMask(false); gl.disable(gl.DEPTH_TEST); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); // 正對鏡頭的大圖下半會插進地面：和 Legacy 朝目標的特效一樣不比深度（StrEffect.js renderAnimation aimed）
  }
  static afterRender(gl) { gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disableVertexAttribArray(program.attribute.aCorner); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); }
}

const ok = r => { if (!r.ok) throw new Error(`${r.url} ${r.status}`); return r; };
// 一位的圖集：{ astc: 位元組 } 或 { picture: ImageBitmap }，解壓、解碼都不在主執行緒
export async function loadSheet(hero, astc, fetch = (...a) => globalThis.fetch(...a)) {
  const url = ext => `/ro/client/moves/${hero.sheet}.${ext}?v=${ext === 'webp' ? hero.webp : hero.astc}`;
  if (astc) return { astc: new Uint8Array(await new Response(ok(await fetch(url('astc.gz'))).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()) };
  return { picture: await createImageBitmap(await ok(await fetch(url('webp'))).blob(), { premultiplyAlpha: 'premultiply' }) };
}
export function uploadSheet(gl, { astc, picture }, w, h) {
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  if (astc) { gl.getExtension('WEBGL_compressed_texture_astc'); gl.compressedTexImage2D(gl.TEXTURE_2D, 0, 0x93b7, w, h, 0, astc); } // 8x8，同 odin-map-textures.mjs TEX
  else { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture); picture.close?.(); }
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  return tex;
}

// 舞台裝一次。before(event)：交給 Legacy（和橫幅）之前換掉施放事件；after(event)：Legacy 畫完那筆之後補上動作和特效
export function createHeroMoves({ EntityManager, EffectManager, gl, tick, takesAstc,
  table = () => fetch('/odin-hero-moves.json').then(r => ok(r).json()), sheet = loadSheet, upload = uploadSheet, warn = (...a) => globalThis.console?.warn?.(...a) }) {
  const sheets = new Map(); let data = null, asked = null; // sheets：怪物編號 → { tex }（tex 還沒有＝在抓）；最近用的在後面
  const drop = cls => { const s = sheets.get(cls); sheets.delete(cls); if (s?.tex) gl().deleteTexture(s.tex); };
  async function prepare(cls) {
    try { data = await (asked ??= table()); } catch (error) { asked = null; warn('Hero moves unavailable', error); return; }
    const hero = data.heroes[cls], had = sheets.get(cls); if (!hero || (had && (!had.tex || gl().isTexture(had.tex)))) return; // 顯示卡環境換過：舊貼圖不算數，重抓
    const own = {}; sheets.delete(cls); sheets.set(cls, own);
    try { const got = await sheet(hero, takesAstc()); if (sheets.get(cls) === own) own.tex = upload(gl(), got, data.w, data.h); else got.picture?.close?.(); }
    catch (error) { if (sheets.get(cls) === own) sheets.delete(cls); warn('Hero moves unavailable', error); }
    for (const old of [...sheets.keys()].slice(0, -KEEP)) drop(old);
  }
  // 演招的時候不被「被打」打斷（EntityEngine 打中就換被打的姿勢，連斬會停在一半）；走路、倒下照樣換
  function firm(entity, until) {
    if (!entity.heroUntil) { const change = entity.setAction; entity.setAction = function (o) { if (o.own || tick() >= this.heroUntil || o.action === this.ACTION.WALK || o.action === this.ACTION.DIE) change.call(this, o); }; }
    entity.heroUntil = until;
  }
  const moveOf = event => { // 這筆是主角的第幾招 → { hero, move }
    if (event.e !== 'skl' || !(event.sk >= FIRST_SKILL)) return null;
    const entity = EntityManager.get(event.s), cls = entity?._job, hero = data?.heroes[cls], move = hero?.moves[event.sk - FIRST_SKILL];
    return move ? { entity, cls, hero, move } : null;
  };
  return {
    before(event) {
      if (event.e === 'in' && isHero(event.cls)) void prepare(event.cls);
      const m = moveOf(event); return m ? { ...event, amo: m.move[3], hero: event.sk, sk: 0 } : event; // sk 0：Legacy 沒有它的特效；amo：天翼這招打中的那一刻（傷害數字、玩家被打、橫幅的重擊都跟著它）
    },
    after(event) {
      const m = event.hero && moveOf({ ...event, sk: event.hero }); if (!m || m.entity.action === m.entity.ACTION.DIE) return;
      const { entity, hero, move: [fx, act, starts] } = m, now = tick(), target = EntityManager.get(event.t), idle = { action: entity.ACTION.IDLE, frame: 0, repeat: true, play: true, next: false, own: true };
      firm(entity, now + hero.acts[act][1]); entity.setAction({ own: true, action: hero.acts[act][0], frame: 0, repeat: false, play: true, next: { ...idle, delay: now + hero.acts[act][1] } });
      const tex = sheets.get(m.cls)?.tex; if (!tex || (!target && hero.fx[fx].mode !== 7)) { if (!sheets.has(m.cls)) void prepare(m.cls); return; }
      for (const start of starts) { // 連擊：同一招的特效跟著刀接連出現；傷害只有伺服器算的那一下
        const effect = new HeroMove({ fx: hero.fx[fx], tex, box: [data.w, data.h], from: entity, to: target, start: now + start });
        EffectManager.add(effect, { Init: {}, Inst: { position: effect.position, renderBeforeEntities: hero.fx[fx].layer === 0 } }); // Init：任何人離開、死掉、施法中斷時，Legacy 會問每個特效「你是不是牠的」（EffectManager.js:340）；沒有這一格就丟錯，那筆事件整個被跳過
      }
    },
    state: () => ({ sheets: [...sheets].map(([cls, s]) => [cls, Boolean(s.tex)]) }),
  };
}
