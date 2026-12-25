// G8L-211 手機一鍵實測：網址帶 ?fxprobe=1 才載（app.js loadOdinRblStage），平常不下載、不建任何東西。
// 使用者 12/23：「如果查出來是玻璃特效吃太多，有沒有辦法大幅優化，不降特效、不降畫質」：先在他的手機上量出誰在吃。第二版照幀數計畫（g211-fps-hunt/PLAN.md FPS-0），兩個鈕各約一分鐘：
//   快測＝三個場景（夜雨抬頭、30 隻怪、晴天抬頭）：每格隔多久的分布、主程式忙多久、最慢那格當時在做什麼，再連畫 3／2／1.5（73 萬點）／1 倍與空畫面，看是顯示晶片還是主程式先到頂；夜雨抬頭另外把每張固定成 33.3 毫秒（螢幕有 120 格的再加 25 毫秒）跑一段，比間隔穩不穩。
//   細測＝夜雨抬頭，一項一項關掉連畫，兩輪平均；連畫量不到的三項（遮擋詢問要等下一輪才有答案、毛玻璃是瀏覽器自己疊的、受擊亮要有怪在挨打）真的跑幾秒來比。耐熱（選做）＝夜雨抬頭掛十分鐘，每分鐘量一次。
// 連畫：同一格一口氣畫十幾次、最後讀回 1 點逼它畫完，除以次數。不受 60 格上限、一項不到一秒；但晶片會升頻、也量不到瀏覽器的毛玻璃，所以只看比例，不當真實毫秒。
//   每畫完一次就送出（flush）：理由同 phone-lab.mjs burst。結果開頭的 q2、d2、h2 就是這種量法；沒有 2 的是 12/24 之前量的，連畫偏高，兩種不能互相比。
// 使用者 12/23 真機第一版量了兩次：沉浸那次量到一半，畫面和主程式同時慢一倍，分不出是空拍換景還是手機降速。所以量的時候鏡頭釘住（空拍、沉浸先收，量完還原），每段記畫幾筆、幾個三角形：
//   前後兩次全開筆數不一樣＝畫面有變，那一段不算；一樣但突然慢兩成五以上＝手機忽然變慢，也不算；開頭和結尾在同一個鏡頭各量一次全開，一樣多卻變慢＝手機降速（發熱或省電）。
// 關掉一項的辦法：平衡器鎖住再照給（amount）、玻璃設定、畫布密度、遮擋設定；產品沒有開關的（房子、地面、天空、水滴…）認出那支繪圖程式，量的時候攔下它的繪圖指令。量完或中途離開，全部還原。
import { band, causeOf, deviceOf, noteDiary } from './odin-hunt-diary.mjs';

export const PROBE = Object.freeze({ liveMs: 8000, fixMs: 6000, sceneMs: 3000, restMs: 180, burstMs: 340, draws: Object.freeze([4, 20]), rounds: 2, blurMs: 1700, dropMs: 400, heatMin: 10, heatMs: 5000, lift: 0.27, herd: 30, fx: 49, same: 0.02, move: 0.04, crowd: 0.12, jump: 1.25, tired: 1.15 }); // lift：手指往上拖畫面高的幾成（抬頭看天）；fx：量技能光時主角身上放的小火花；same：差不到百分之二算沒差（連畫本身的誤差）；move、crowd：前後兩次全開的三角形、筆數差超過這個＝畫面有變（筆數放寬：路人走進走出、小火花本來就會差幾筆）；jump：一樣多卻差這麼多倍＝手機忽然變速；tired：頭尾差這麼多倍才說手機變慢
// hour 是台灣時刻，遊戲一天＝2 小時（odin-gfx-sky.mjs GAME_DAY）：遊戲幾點＝除以 2 的餘數 × 12。12/25 前夜雨寫 21.5＝遊戲 18 點，之前的夜雨數字不能直接比
export const SCENES = Object.freeze({ rain: Object.freeze({ name: '遊戲 22 點夜雨抬頭', weather: 'rain', hour: 20 + 22 / 12, look: true }), mobs: Object.freeze({ name: '遊戲 12 點 30 隻怪', weather: 'clear', hour: 15, look: false, herd: true }), sun: Object.freeze({ name: '遊戲 12 點晴天抬頭', weather: 'clear', hour: 11, look: true }) });
export const ITEMS = Object.freeze([
  { id: 'glass', name: '玻璃整塊', glass: 'off' }, { id: 'comp', name: '玻璃・合成', skip: 'comp' }, { id: 'drops', name: '玻璃・水滴', skip: 'drops' }, { id: 'air', name: '玻璃・霧與光暈', amt: { glassAir: 0 } },
  { id: 'glow', name: '技能光', amt: { glow: 0 } }, { id: 'shadow', name: '人物影子', amt: { shadow: 0 } }, { id: 'model', name: '房子樹木', skip: 'model' }, { id: 'ground', name: '地面', skip: 'ground' }, { id: 'sky', name: '天空', skip: 'sky' },
  { id: 'flat', name: '地面天空不混色', flat: true }, { id: 'sprite', name: '人物怪物', skip: 'sprite' }, { id: 'rain', name: '雨絲', amt: { rain: 0 } },
  { id: 'lamp3', name: '夜燈剩 3 盞', amt: { lamps: 0.25 } }, { id: 'lamp0', name: '夜燈全關', amt: { lamps: 0 } }, { id: 'feet', name: '星雲只留腳下', skip: 'cloud' }, { id: 'aura', name: '身上星雲', skip: 'aura' },
  { id: 'r2', name: '解析度 2 倍', dpr: 2 }, { id: 'r73', name: '只畫 73 萬點', dots: 730000 }, { id: 'r1', name: '解析度 1 倍', dpr: 1 }, { id: 'empty', name: '空畫面', skip: 'all', glass: 'off', amt: { glow: 0, shadow: 0, dof: 0 } },
]);
const FULL = Object.freeze({ id: 'full', name: '全開' }), EMPTY = ITEMS.at(-1), LADDER = [FULL, ...ITEMS.filter(x => x.dpr || x.dots), EMPTY]; // LADDER：快測連畫的幾檔
export const ORDER = Object.freeze([FULL, ...ITEMS.flatMap((x, i) => (i % 2 || i === ITEMS.length - 1 ? [x, FULL] : [x]))]); // 每兩項夾一次全開
const MARKS = [['comp', 'uTrailOn'], ['drops', 'uBead'], ['drops', 'uGrow'], ['model', 'uG211VtxW'], ['model', 'uMatrixTexture'], ['ground', 'uG211Pud'], ['sky', 'uPhotoA'], ['aura', 'uOrbit'], ['sprite', 'uDisableDepthCorrection']]; // 哪一支繪圖程式：看它有沒有這個參數（odin-glass、odin-glass-water-gl、odin-gfx-glsl、AnimatedModels、odin-sky、odin-strike-aura、SpriteBatch／SpriteRenderer）

const SKIPS = new Set(ITEMS.filter(x => x.skip).map(x => x.id));
const round = (v, k = 10) => Math.round(v * k) / k, mean = list => (list.length ? list.reduce((a, x) => a + x, 0) / list.length : 0);
export function stat(gaps, busy) { // avg：去掉最慢一成再平均（偶爾頓一下不拉歪，頓的看 worst）；d：16.7、33.3、50 毫秒、更久各幾成（%）；sway：和平均平均差幾毫秒（越小越均勻）
  const s = [...gaps].sort((a, b) => a - b), at = p => s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0, d = [0, 0, 0, 0]; for (const g of s) d[band(g)]++;
  const all = mean(s); return { n: s.length, sway: round(mean(s.map(g => Math.abs(g - all)))), avg: round(mean(s.slice(0, Math.max(1, Math.ceil(s.length * 0.9))))), p90: round(at(0.9)), d: d.map(x => Math.round(x * 100 / Math.max(1, s.length))), main: round(mean(busy)) };
}
// 最慢那格當時在做什麼（odin-hunt-diary.mjs causeOf）
export const causeText = code => { const n = k => Number(new RegExp(`${k}([\\d.]+)`).exec(code ?? '')?.[1] ?? 0), out = []; if (n('p')) out.push(`當場編譯 ${n('p')} 支程式`); if (n('t')) out.push(`新建 ${n('t')} 張貼圖`); if (n('m')) out.push(`多傳 ${n('m')} MB`); if (code?.endsWith('L')) out.push('還在載圖'); return out.join('、') || '沒看到特別的事'; };
// 每一項省幾毫秒：和前後兩次全開照位置內插的值比（扣掉越畫越熱），幾輪平均；cut：每格少畫幾筆（攔繪圖指令的直接數攔下幾筆，0＝這時本來就沒在畫；其他的和全開比）
// 兩次全開之間：畫面有變（m）、手機忽然變速（s）、都沒有（空字串）
const less = (a, b) => Math.abs(a - b) / Math.max(1, a, b);
export const between = (a, z) => less(a.drawn, z.drawn) > PROBE.crowd || less(a.tris, z.tris) > PROBE.move ? 'm' : Math.max(a.ms, z.ms) / Math.max(0.01, Math.min(a.ms, z.ms)) > PROBE.jump ? 's' : '';
export function judge(rounds) {
  const out = new Map();
  for (const rows of rounds) for (const [i, r] of rows.entries()) {
    if (r.id === 'full') continue; const a = rows.findLastIndex((x, k) => k < i && x.id === 'full'), z = rows.findIndex((x, k) => k > i && x.id === 'full'), base = rows[a].ms + (rows[z].ms - rows[a].ms) * (i - a) / (z - a);
    const o = out.get(r.id) ?? out.set(r.id, { id: r.id, save: [], ms: [], js: [], cut: [], base: [], bad: '' }).get(r.id), bad = between(rows[a], rows[z]); if (bad) { o.bad ||= bad; continue; } o.save.push(base - r.ms); o.ms.push(r.ms); o.js.push(r.js); o.base.push(base); o.cut.push(SKIPS.has(r.id) ? r.hidden : Math.max(0, mean([rows[a].drawn, rows[z].drawn]) - r.drawn));
  }
  return [...out.values()].map(o => ({ id: o.id, save: round(mean(o.save)), share: round(mean(o.save) / Math.max(0.01, mean(o.base)), 100), ms: round(mean(o.ms)), js: round(mean(o.js)), cut: Math.round(mean(o.cut)), wide: o.save.length ? round(Math.max(...o.save) - Math.min(...o.save)) : 0, bad: o.save.length ? '' : o.bad })); // 兩輪裡有一輪是好的就用那一輪
}
const nameOf = id => ITEMS.find(x => x.id === id)?.name ?? id;
export const verdict = r => (r.bad === 'm' ? '畫面有變，不算' : r.bad === 's' ? '手機忽然變速，不算' : SKIPS.has(r.id) && r.cut === 0 ? '這時沒在畫' : r.share < PROBE.same ? '沒差' : `${r.save.toFixed(1)}（${Math.round(r.share * 100)}%）`);
export const endsText = e => { const flag = between(e[0], e[1]), up = e[1].ms / Math.max(0.01, e[0].ms), say = `開頭 ${e[0].ms} → 結尾 ${e[1].ms}`; return flag === 'm' ? `頭尾畫面不一樣，不能比快慢（${say}）` : up > PROBE.tired ? `手機變慢了（發熱或省電）：同一個畫面連畫 ${say}` : up < 1 / PROBE.tired ? `手機變快了：同一個畫面連畫 ${say}` : `頭尾一樣快（${say}）`; };
export function limitOf(b, d = [0, 0, 0, 0]) { // b：LADDER 各檔（3、2、1.5、1 倍、空畫面）。3 倍畫到 1 倍少掉幾成：多＝顯示晶片先到頂；幾乎沒變＝主程式。很整齊的 30 格、可是畫一格遠不到 33 毫秒＝手機自己鎖的（低電量模式）
  const gone = (b[0] - b[3]) / Math.max(0.01, b[0]); return `${gone >= 0.4 ? '顯示晶片先到頂' : gone <= 0.15 ? '主程式先到頂' : '兩邊差不多'}${d[1] >= 85 && b[0] < 22 ? '；很整齊的 30 格，可能開著低電量模式' : ''}`;
}
// 日記那一筆（odin-hunt-diary.mjs fx，≤700 字）與報表（scripts/player-crash-report.mjs --fxprobe）
const ends = e => `ends:${e.map(x => `${x.ms}/${Math.round(x.drawn)}/${Math.round(x.tris / 1000)}`).join('/')}`;
export const encode = r => [`${r.mode}2`, r.cond, r.px, ends(r.ends), ...(r.mode === 'q' ? r.scenes.map(s => `${s.id}:${[s.avg, s.p90, ...s.d, s.main, s.worst, s.why, ...s.b, s.js, s.sway].join('/')}`).concat(r.fixed.map(f => `f${f.want}:${f.avg}/${f.sway}/${f.main}`)) : r.mode === 'd' ? [`full:${r.full.ms}/${r.full.js}/${r.full.drawn}/${r.blur ?? 'x'}/${r.ask ?? 'x'}/${r.hit ?? 'x'}`, ...r.items.map(x => `${x.id}:${x.bad || `${x.save}/${x.share}/${x.cut}/${x.wide}`}`)] : r.mins.map(m => `${m.at}:${m.avg}/${m.d[0]}/${m.ms}`))].join('|');
export function decode(text) {
  const [kind, cond = '0000', px = '', ...more] = String(text ?? '').split('|'), mode = kind[0], rest = more.filter(x => !x.startsWith('ends:')), e = (more.find(x => x.startsWith('ends:')) ?? 'ends:0/0/0/0/0/0').slice(5).split('/').map(Number), top = { mode, ...(kind.endsWith('2') ? {} : { old: true }), cond, px, ends: [0, 3].map(i => ({ ms: e[i], drawn: e[i + 1], tris: e[i + 2] * 1000 })) }, rows = rest.map(x => { const [id, v = ''] = x.split(':'); return [id, v.split('/')]; }), num = list => list.map(Number), maybe = v => (v === 'x' || v === undefined ? null : +v);
  if (mode === 'q') return { ...top, scenes: rows.filter(([id]) => SCENES[id]).map(([id, v]) => ({ id, avg: +v[0], p90: +v[1], d: num(v.slice(2, 6)), main: +v[6], worst: +v[7], why: v[8], b: num(v.slice(9, 14)), js: +v[14], sway: +v[15] })), fixed: rows.filter(([id]) => /^f\d+$/.test(id)).map(([id, v]) => ({ want: +id.slice(1), avg: +v[0], sway: +v[1], main: +v[2] })) };
  if (mode === 'd') { const [, f] = rows.find(([id]) => id === 'full') ?? [null, []]; return { ...top, full: { ms: +f[0], js: +f[1], drawn: +f[2] }, blur: maybe(f[3]), ask: maybe(f[4]), hit: maybe(f[5]), items: rows.filter(([id]) => id !== 'full').map(([id, v]) => (/^[ms]$/.test(v[0]) ? { id, save: 0, share: 0, cut: 0, wide: 0, bad: v[0] } : { id, save: +v[0], share: +v[1], cut: +v[2], wide: +v[3], bad: '' })) }; }
  return { ...top, mode: 'h', mins: rows.map(([at, v]) => ({ at: +at, avg: +v[0], d: [+v[1]], ms: +v[2] })) };
}
const condText = ({ cond: c, px, old }) => [`${c[3] === '1' ? '全螢幕' : '視窗版'} ${px.replace('x', '×')}`, c[0] === '1' ? '充電中' : '沒充電', c[1] === '1' ? '亮度開滿' : '亮度一般', c[2] === '1' ? '手機已經熱' : '手機不熱', ...(old ? ['舊量法：連畫偏高'] : [])].join('、');
export function explain(r) { // 幾行中文
  if (r.mode === 'q') return [`快測（${condText(r)}）`, ...r.scenes.flatMap(s => [`${SCENES[s.id].name}：平均每格 ${s.avg} 毫秒，主程式 ${s.main}；60 格 ${s.d[0]}%、30 格 ${s.d[1]}%、20 格 ${s.d[2]}%、更慢 ${s.d[3]}%；最慢 ${s.worst} 毫秒（${causeText(s.why)}）`, `　連畫 3 倍 ${s.b[0]}、2 倍 ${s.b[1]}、73 萬點 ${s.b[2]}、1 倍 ${s.b[3]}、空畫面 ${s.b[4]}（其中送指令 ${s.js}）→ ${limitOf(s.b, s.d)}`]),
    `間隔穩不穩（${SCENES.rain.name}，和平均平均差幾毫秒）：不限制 ${r.scenes[0]?.sway}${r.fixed.map(f => `、每張固定 ${f.want === 30 ? '33.3' : '25'} 毫秒 ${f.sway}（實際平均 ${f.avg}）`).join('')}${r.fixed.some(f => f.want === 40) ? '' : '；這支手機的網頁最快 60 格，25 毫秒那段做不到'}`, endsText(r.ends)];
  if (r.mode === 'd') return [`細測（${SCENES.rain.name}；${condText(r)}）：全開連畫 ${r.full.ms}，其中送指令 ${r.full.js}，每格 ${r.full.drawn} 筆`, ...[...r.items].sort((a, b) => b.save - a.save).map(x => `${nameOf(x.id)}：${verdict(x)}${x.cut ? `，少畫 ${x.cut} 筆` : ''}`), `真的跑來比：${[['遮擋詢問', r.ask], ['瀏覽器毛玻璃', r.blur], ['受擊亮（打 11 隻）', r.hit]].map(([n, v]) => `${n} ${v === null ? '量不出（全開就到 60 格上限）' : Math.abs(v) < 0.8 ? '沒差' : `每格 ${v} 毫秒`}`).join('、')}`, endsText(r.ends)];
  return [`耐熱（${SCENES.rain.name}；${condText(r)}）`, ...r.mins.map(m => `第 ${m.at} 分鐘：平均每格 ${m.avg} 毫秒、60 格 ${m.d[0]}%、連畫 ${m.ms}`), endsText(r.ends)];
}

// 攔繪圖指令。want()＝{ skip, flat, drawn、hidden、dots（這段畫了、攔下幾筆，送了幾個點） }；回傳還原
function muffle(gl, want) {
  const kinds = new WeakMap(), own = Object.fromEntries(['useProgram', 'drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'].map(k => [k, gl[k]])); let program = null, plain = null;
  const kindOf = p => { let k = p ? kinds.get(p) : ''; if (k === undefined) { const names = new Set(Array.from({ length: gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) ?? 0 }, (_, i) => gl.getActiveUniform(p, i).name)); k = MARKS.find(([, n]) => names.has(n))?.[0] ?? ''; kinds.set(p, k); } return k; };
  function copy() { // 合成那一趟換成原樣搬一次：場景綁在第 0 格、四邊形是它剛設好的（odin-glass.mjs pass）
    if (!plain) {
      plain = gl.createProgram();
      for (const [type, text] of [[gl.VERTEX_SHADER, '#version 300 es\nin vec2 aPosition; out vec2 v; void main() { v = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }'], [gl.FRAGMENT_SHADER, '#version 300 es\nprecision mediump float; in vec2 v; uniform sampler2D uTex; out vec4 o; void main() { o = texture(uTex, v); }']]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(plain, s); }
      gl.bindAttribLocation(plain, gl.getAttribLocation(program, 'aPosition'), 'aPosition'); gl.linkProgram(plain); own.useProgram.call(gl, plain); gl.uniform1i(gl.getUniformLocation(plain, 'uTex'), 0);
    }
    own.useProgram.call(gl, plain); own.drawArrays.call(gl, gl.TRIANGLES, 0, 6); own.useProgram.call(gl, program);
  }
  gl.useProgram = function (p) { program = p; return own.useProgram.call(this, p); };
  for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) gl[name] = function (...a) {
    const w = want(), k = kindOf(program), s = w.skip;
    if (s && (s === 'all' || s === k || (s === 'cloud' && k === 'aura' && name === 'drawArraysInstanced'))) { w.hidden++; if (k === 'comp') copy(); return undefined; }
    w.drawn++; w.dots += name === 'drawArrays' ? a[2] : name === 'drawElements' ? a[1] : name === 'drawArraysInstanced' ? a[2] * a[3] : a[1] * a[4]; if (!w.flat || (k !== 'ground' && k !== 'sky')) return own[name].apply(this, a);
    const on = gl.isEnabled(gl.BLEND); gl.disable(gl.BLEND); own[name].apply(this, a); if (on) gl.enable(gl.BLEND); return undefined;
  };
  return () => { Object.assign(gl, own); if (plain) gl.deleteProgram(plain); };
}

class Gone extends Error {}
// 舞台給的（odin-rbl-stage.mjs probe）：stage、balance、parts()＝{ gfx, glass, gl, renderer, settings, camera, ask（遮擋詢問，odin-occluder-ask.mjs） }、strength(fn)＝換掉玻璃設定並回傳原來那個、local(事件)＝只動畫面的事件、hero()＝{ id, x, y }、counts()＝{ prog, tex, bytes, load }。view：瀏覽器（測試換假的）
export function installFxProbe({ stage, balance, parts, strength, local, hero, counts }, view = globalThis) {
  const doc = view.document, bus = new view.MessageChannel(), clock = () => view.performance.now(); let run = null, args = null; const cond = [false, false, false];
  const size = stage.size; stage.size = function (w, h, d, ...rest) { args = [w, h, d, ...rest]; return size.call(this, w, h, run?.dpr ? Math.min(d, run.dpr) : d, ...rest); }; // 眼睛每次給的尺寸照收，只換密度
  const el = (tag, text, style, parent) => { const e = doc.createElement(tag); if (text) e.textContent = text; Object.assign(e.style, style); parent?.append(e); return e; };
  const root = el('div', '', { position: 'fixed', left: '0', right: '0', bottom: 'calc(env(safe-area-inset-bottom, 0px) + 84px)', zIndex: '2147483647', display: 'flex', justifyContent: 'center', pointerEvents: 'none', font: '13px/1.5 system-ui, sans-serif' }), shade = el('div', '', { position: 'fixed', inset: '0', zIndex: '2147483646', touchAction: 'none' });
  const box = el('div', '', { pointerEvents: 'auto', boxSizing: 'border-box', maxWidth: '98vw', maxHeight: '78vh', overflow: 'auto', background: 'rgba(18, 20, 26, .94)', color: '#f4f1e8', borderRadius: '12px', padding: '10px 8px', textAlign: 'center' }, root);
  const button = (text, fn, small = false) => { const b = el('button', text, { margin: '6px 4px 0', padding: small ? '4px 9px' : '8px 14px', borderRadius: '9px', border: '0', background: small ? 'rgba(255,255,255,.16)' : '#e8c66a', color: small ? '#f4f1e8' : '#221b08', font: 'inherit', fontWeight: small ? '400' : '700' }, box); b.type = 'button'; b.addEventListener('click', fn); return b; };
  const clear = () => { box.textContent = ''; }, show = () => (doc.fullscreenElement ?? doc.body).append(...(run ? [shade, root] : [root])), tell = text => { if (run) run.text.textContent = `${text}　手先不要碰`; };
  function home(note = '站在世界樹、不要掛機、先開全螢幕。點現在的狀況，再按一個鈕，手就不要碰畫面') {
    clear(); el('div', note, { maxWidth: '330px', margin: '0 auto' }, box);
    for (const [text, i] of [['充電中', 0], ['亮度開滿', 1], ['手機已經熱', 2]]) { const b = button('', () => { cond[i] = !cond[i]; mark(); }, true), mark = () => { b.textContent = `${cond[i] ? '☑' : '☐'} ${text}`; }; mark(); }
    el('br', '', {}, box); button('快測（約 1 分鐘）', () => void start('q')); button('細測（約 1 分鐘）', () => void start('d')); el('br', '', {}, box); button('耐熱 10 分鐘（選做）', () => void start('h'), true); show();
  }
  function table(r, sent) {
    clear(); const lines = explain(r); el('div', lines[0], { fontWeight: '700' }, box);
    if (r.mode === 'd') { // 一項一列，省最多的在上面
      const t = el('table', '', { borderCollapse: 'collapse', margin: '4px auto', fontSize: '11px' }, box), row = (cells, bold) => { const tr = el('tr', '', {}, t); cells.forEach((c, i) => el('td', String(c), { padding: '1px 6px', borderBottom: '1px solid rgba(255,255,255,.14)', textAlign: i ? 'right' : 'left', fontWeight: bold ? '700' : '400', whiteSpace: 'nowrap' }, tr)); };
      row(['只關這一項', '每格省（佔幾成）', '少畫幾筆'], true); for (const x of [...r.items].sort((a, b) => b.save - a.save)) row([nameOf(x.id), verdict(x), x.cut || '']); for (const line of lines.slice(-2)) el('div', line, { fontSize: '11px', whiteSpace: 'normal', maxWidth: '350px', margin: '2px auto 0' }, box);
    } else for (const line of lines.slice(1)) el('div', line, { fontSize: '11px', textAlign: 'left', whiteSpace: 'normal', maxWidth: '350px', margin: '3px auto 0' }, box);
    el('div', `「連畫」只能互相比，不是真的每格毫秒。${sent ? '結果已經送出，也請截圖。' : '這次沒送出去：請截圖，重新整理這一頁會再送一次。'}`, { fontSize: '11px', opacity: '.8', whiteSpace: 'normal', maxWidth: '340px', margin: '5px auto 0' }, box); button('回去再測', () => home()); button('關閉', () => root.remove());
  }

  // ---- 量
  const beat = () => new Promise((ok, no) => { view.requestAnimationFrame(ts => { if (!run) no(new Gone('')); else if (doc.hidden) no(new Gone('中途切走了，請再按一次')); else if (!stage.active()) no(new Gone('奧丁之眼關掉了，打開後再按一次')); else { if (run.at) run.least = Math.min(run.least, ts - run.at); run.at = ts; ok(ts); } }); }); // least：兩格最近隔多久（不到 10 毫秒＝這個螢幕的網頁跑得到 120 格）
  const rest = async ms => { const from = await beat(); while ((await beat()) - from < ms); };
  bus.port2.onmessage = () => { if (run?.due) { run.took = clock() - run.due; run.due = 0; } }; // 這一格裡別的東西排前排後都一樣：主程式忙多久＝從這一格開始，到訊息輪得到為止
  async function live(ms, each) { // 真的跑一段。只數真的有畫的格（限速時中間那幾次沒畫）
    const gaps = [], R = run.parts.renderer; let ts = await beat(), last = ts, was = counts(), worst = 0, why = 'x', tick = R.tick; run.busy = [];
    for (const from = ts; ts - from < ms;) {
      run.due = ts; bus.port1.postMessage(0); each?.(gaps.length); ts = await beat(); if (R.tick === tick) continue; tick = R.tick; run.busy.push(run.took);
      const c = counts(), gap = ts - last; if (gap > worst) { worst = gap; why = causeOf(was, c, c.load); } gaps.push(gap); last = ts; was = c;
    }
    return { ...stat(gaps, run.busy), worst: Math.round(worst), why };
  }
  function burst(n) { // 連畫 n 次。先空畫兩次（剛換設定的那一次會多做事），讀回 1 點＝等顯示晶片真的畫完
    const { gl, renderer } = run.parts, px = new Uint8Array(4), once = k => { for (let i = 0; i < k; i++) { for (const f of renderer.renderCallbacks) f(renderer.tick, gl); gl.flush(); } }, done = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    once(2); done(); run.want.drawn = run.want.hidden = run.want.dots = 0; const a = clock(); once(n); const b = clock(); done(); const c = clock(); return { ms: round((c - a) / n, 100), js: round((b - a) / n, 100), drawn: run.want.drawn / n, hidden: run.want.hidden / n, tris: run.want.dots / 3 / n };
  }
  function set(x) { // 換成只關這一項
    balance.pin({ ...x.amt }); Object.assign(run.want, { skip: x.skip ?? null, flat: x.flat === true }); run.off = x.glass === 'off'; run.parts.settings.occluderFade = x.ask === false ? 'off' : run.fade; if (run.parts.gfx.actor) run.parts.gfx.actor.flash = x.hit === false ? 0 : run.flash;
    const dpr = x.dots && args ? Math.sqrt(x.dots / (args[0] * args[1])) : x.dpr ?? null; if (run.dpr !== dpr) { run.dpr = dpr; if (args) stage.size(...args); }
  }
  async function shoot(x) { // 換上、等它穩、連畫。遮擋的答案先凍住：問的那一格要把房子樹木多畫一遍，問到沒問到差一百多筆，會算到別項頭上（使用者 12/23：只關玻璃卻少 105 筆）。次數照上一次全開的快慢給（偶數：技能光隔一格才更新），一次不超過半秒
    run.parts.ask?.hold(true); set(x); await rest(PROBE.restMs); if (x.id !== 'empty') local({ e: 'fx', id: hero().id, ef: PROBE.fx }); await beat(); const [least, most] = PROBE.draws, n = Math.min(most, Math.max(least, 2 * Math.round(PROBE.burstMs / (run.pace ?? 999) / 2))), r = burst(n); run.parts.ask?.hold(false); if (x === FULL) run.pace = r.ms; return { id: x.id, ...r };
  }
  function hold(on) { // 鏡頭釘住：原廠每格更新完，換回釘住那一刻的樣子（包括空拍、抬頭、鏡頭寬窄寫的）
    const C = run.parts.camera; if (run.camera) { C.update = run.camera; run.camera = null; } if (!on) return;
    const still = ['modelView', 'projection', 'normalMat', 'focus'].map(k => [C[k], [...C[k]]]), update = run.camera = C.update;
    C.update = function (...a) { update.apply(this, a); for (const [m, v] of still) for (let i = 0; i < v.length; i++) m[i] = v[i]; };
  }
  function herd(n) { // 假怪：只動畫面（不經過伺服器），量完拿掉
    const me = hero(); while (run.herd > n) local({ e: 'out', id: 1900000000 + --run.herd, why: 0 });
    for (; run.herd < n; run.herd++) { const k = run.herd, r = 2.5 + (k % 5) * 1.1, q = k * 2.399; local({ e: 'in', id: 1900000000 + k, kd: 'mob', cls: [1002, 1063, 1113, 1031, 1049][k % 5], x: Math.round(me.x + r * Math.cos(q)), y: Math.round(me.y + r * Math.sin(q)), dir: k % 8, st: 0, spd: 200, opt: 0, lv: 10, hp: 50, mhp: 50, nm: '' }); }
  }
  const swing = i => { if (i % 9 === 0) for (let k = 0; k < 3; k++) local({ e: 'act', s: hero().id, t: 1900000000 + (i / 9 * 3 + k) % run.herd, ty: 0, at: Date.now(), amo: 400, dmo: 300, dmg: 317 + (i * 37 + k * 211) % 1900, div: 1, dmg2: 0 }); };
  async function scene(id) { // 固定天氣、時刻、鏡頭；抬頭＝照手指往上拖
    const s = SCENES[id], { gfx, glass } = run.parts, day = 86400000, ms = Math.floor((Date.now() + 8 * 3600000) / day) * day + (s.hour - 8) * 3600000, [w, h] = args ?? [390, 844]; // 台北今天的那個時刻
    hold(false); set(FULL); stage.cameraReset(); gfx.forceTime(ms); gfx.forceWeather(s.weather); glass.force({ ms, weather: s.weather, wet: s.weather === 'rain' ? 1 : 0 }); herd(s.herd ? PROBE.herd : 0); await rest(600); // 原廠：半秒內再按一次鏡頭會回正，所以隔一下才拖
    if (s.look) { stage.cameraLook(w / 2, h * 0.8); for (let i = 1; i <= 20; i++) { await beat(); stage.cameraLook(w / 2, h * (0.8 - PROBE.lift * i / 20)); } stage.cameraLook(null); }
    await rest(PROBE.sceneMs - 600); hold(true); await shoot(FULL); // 暖身：小火花的圖第一次要載
  }
  const RUNS = {
    async q() {
      const scenes = [], fixed = [], R = run.parts.renderer; let first = null; tell('快測：看螢幕一秒幾格'); R.frameLimit = 5; await rest(250); R.frameLimit = run.limit; // 先幾乎不畫：兩格之間隔多久就是螢幕自己的節奏
      for (const id of Object.keys(SCENES)) {
        const say = t => tell(`快測 ${scenes.length + 1}／3：${SCENES[id].name}，${t}`); say('準備'); await scene(id); say('看平常怎麼跑'); const r = await live(PROBE.liveMs, SCENES[id].herd ? swing : null), b = []; let js = 0;
        if (!scenes.length) for (const want of run.least < 10 ? [30, 40] : [30]) { say(`每張固定 ${want === 30 ? '33.3' : '25'} 毫秒`); R.frameLimit = want; await rest(PROBE.dropMs); const f = await live(PROBE.fixMs); fixed.push({ want, avg: f.avg, sway: f.sway, main: f.main }); R.frameLimit = run.limit; } // 原廠自己的限速（Renderer.js frameLimit，照螢幕節奏整數倍）
        say('連畫'); for (const x of LADDER) { const s = await shoot(x); b.push(round(s.ms)); if (x === FULL) { js = round(s.js); first ??= s; } } scenes.push({ id, ...r, b, js });
      }
      tell('快測：回到第一個畫面再量一次'); await scene('rain'); return { scenes, fixed, ends: [first, await shoot(FULL)] };
    },
    async d() {
      tell('細測：準備'); await scene('rain'); const rounds = [];
      for (let k = 0; k < PROBE.rounds; k++) { const rows = []; for (const x of ORDER) { if (x !== FULL) tell(`細測 ${k * ORDER.length + rows.length + 1}／${PROBE.rounds * ORDER.length}：只關${x.name}`); rows.push(await shoot(x)); } rounds.push(rows); }
      const fulls = rounds.flat().filter(r => r.id === 'full'), gaps = []; tell('細測：遮擋詢問、毛玻璃、受擊亮');
      herd(11); for (const off of ['', 'ask', '', 'blur', '', 'hit', '']) { // 真的跑：全開、關一項、全開…；旁邊 11 隻怪在挨打（12 隻起算怪群，受擊本來就不亮）
        set(off === 'ask' ? { ask: false } : off === 'hit' ? { hit: false } : FULL); const had = doc.adoptedStyleSheets; if (off === 'blur' && had && view.CSSStyleSheet) { const css = new view.CSSStyleSheet(); css.replaceSync('* { -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }'); run.css = had; doc.adoptedStyleSheets = [...had, css]; }
        await rest(PROBE.dropMs); gaps.push((await live(PROBE.blurMs, swing)).avg); if (run.css) { doc.adoptedStyleSheets = run.css; run.css = null; }
      }
      const saved = i => { const base = (gaps[i - 1] + gaps[i + 1]) / 2; return base > 17.6 ? round(base - gaps[i]) : null; }; // 全開就跑滿 60 格：量不出
      return { full: { ms: round(mean(fulls.map(r => r.ms))), js: round(mean(fulls.map(r => r.js))), drawn: Math.round(mean(fulls.map(r => r.drawn))) }, ask: saved(1), blur: saved(3), hit: saved(5), items: judge(rounds), ends: [rounds[0][0], (herd(0), await shoot(FULL))] };
    },
    async h() { // 中間照常畫（全開），每分鐘看 5 秒＋連畫一次
      tell('耐熱：準備'); await scene('rain'); const mins = [], ends = [], from = clock();
      for (let at = 0; at <= PROBE.heatMin; at++) { tell(`耐熱 第 ${at}／${PROBE.heatMin} 分鐘`); while (clock() - from < at * 60000) await beat(); const r = await live(PROBE.heatMs); const s = await shoot(FULL); ends[ends.length && 1] = s; mins.push({ at, ...r, ms: round(s.ms) }); }
      return { mins, ends };
    },
  };
  function undo() { // 全部還原
    const r = run; hold(false); herd(0); run = null; r.parts.ask?.hold(false); r.unmuffle(); r.parts.settings.occluderFade = r.fade; if (r.parts.gfx.actor) r.parts.gfx.actor.flash = r.flash; r.parts.renderer.frameLimit = r.limit; if (r.css) doc.adoptedStyleSheets = r.css; r.parts.gfx.forceTime(null); r.parts.gfx.forceWeather(null); r.parts.glass.force(); strength(r.was); if (args) stage.size(...args);
    balance.pin(null); balance.hold(3000, clock()); stage.cameraReset(); shade.remove(); if (r.flying) stage.immersive(true); // 按之前開著空拍或沉浸：還給他
  }
  let warned = false; const whole = () => doc.documentElement?.classList.contains('odin-fs') === true, post = async fx => { try { return await view.postHuntDiag?.({ actionId: 'immersive_hunt_diag', timestamp: Date.now(), unclean: false, rows: [{ kind: 'fxprobe', t: Date.now(), fx }], dev: deviceOf(view.navigator, view) }) === true; } catch { return false; } }; // 當場送：同開頁送日記那一條路（player-telemetry.js）
  async function start(mode) {
    if (run) return; if (!(stage.active() && stage.ready())) { home('先打開奧丁之眼，等地圖出現再按'); return; } if (!whole() && !warned) { warned = true; home('現在是視窗版，畫面小、太輕，量不太出來：請先開全螢幕再按。真的要量視窗版，就再按一次'); return; }
    const p = parts(), seen = stage.diagnostics(), mine = run = { flying: Boolean(seen.immersive?.on || seen.drone?.on), camera: null, parts: p, want: { skip: null, flat: false, drawn: 0, hidden: 0, dots: 0 }, at: 0, least: Infinity, limit: p.renderer.frameLimit, off: false, dpr: null, herd: 0, busy: [], due: 0, took: 0, pace: null, css: null, fade: p.settings.occluderFade, flash: p.gfx.actor?.flash ?? 1, was: null, unmuffle: null, text: null };
    mine.unmuffle = muffle(p.gl, () => mine.want); mine.was = strength(() => (mine.off ? 'off' : 'std')); clear(); mine.text = el('div', '', {}, box); show(); button('停止', () => { if (run) { undo(); home('停下來了'); } }, true);
    let out = null, note = ''; try { out = { mode, cond: [...cond, whole()].map(Number).join(''), px: `${p.gl.canvas.width}x${p.gl.canvas.height}`, ...(await RUNS[mode]()) }; out.ends = out.ends.map(x => ({ ms: round(x.ms), drawn: x.drawn, tris: x.tris })); } catch (e) { note = e instanceof Gone ? e.message : `量到一半出錯：${String(e?.message ?? e).slice(0, 80)}`; }
    if (run !== mine) return; undo(); if (!out) { home(note); return; } const fx = encode(out), sent = await post(fx); if (!sent) noteDiary('fxprobe', { fx }); table(out, sent); // 沒送到的留在日記，下次開頁再送
  }
  home(); return { start, state: () => run && { text: run.text.textContent, want: { ...run.want }, dpr: run.dpr, off: run.off } };
}
