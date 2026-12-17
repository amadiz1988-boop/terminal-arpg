// G8L-211 leak-guard：資源存活數攔截（共用一份）。從 g211-mem-growth tools/mem15.mjs 的 init script（攔 WebGL create*/delete*、記建立呼叫點）與
// test-g211-odin-rbl-effect-free.mjs 的計數抽出；守門測試（test-g211-leak-guard.mjs）、特效釋放測試、上線班現場檢查（g211-leak-field-check.mjs）都用這支。
// leakProbe 在頁面裡跑（page.addInitScript(leakProbe)），不 import 任何東西。window.__leak：
//   live[kind]＝建了還沒還的（WebGL 物件、object URL、setInterval、待觸發的 setTimeout／rAF、window／document 上的監聽器、Worker、觀察器、
//               AudioContext、EventSource；2D 畫布、Image、Blob 用 FinalizationRegistry，取樣前先 GC）
//   made[kind]＝累計建立數（短命但大量建立：畫布、Image、Blob、AudioBufferSource、ImageBitmap、貼圖…，給「每次播放建立數上限」用）
//   site['kind 檔:行<檔:行']＝依建立呼叫點的存活數（紅燈時印哪裡建的）
export function leakProbe() {
  if (globalThis.__leak) return;
  const L = globalThis.__leak = { live: {}, made: {}, site: {} }, info = new WeakMap();
  const add = (o, k, v) => { o[k] = (o[k] || 0) + v; };
  const siteOf = () => {
    const out = [];
    for (const line of String(new Error().stack).split('\n').slice(3)) {
      const m = /\/([\w.-]+\.m?js)(?:\?[^:]*)?:(\d+)/.exec(line);
      if (m && m[1] !== 'leak-probe.mjs') out.push(m[1] + ':' + m[2]);
      if (out.length === 3) break;
    }
    return out.join('<') || '?';
  };
  const born = (kind, obj) => { const s = siteOf(); add(L.live, kind, 1); add(L.made, kind, 1); add(L.site, kind + ' ' + s, 1); if (obj && typeof obj === 'object') info.set(obj, { kind, s }); return s; };
  const died = obj => { const i = obj && typeof obj === 'object' && info.get(obj); if (!i || i.dead) return; i.dead = 1; add(L.live, i.kind, -1); add(L.site, i.kind + ' ' + i.s, -1); };
  const madeOnly = kind => add(L.made, kind, 1);
  // 會被 GC 收走的（畫布、Image、Blob）：活著＝還沒被回收
  const gone = new FinalizationRegistry(([kind, s]) => { add(L.live, kind, -1); add(L.site, kind + ' ' + s, -1); });
  const gcTracked = (kind, obj) => gone.register(obj, [kind, born(kind)]);

  // WebGL：貼圖、緩衝、framebuffer、renderbuffer、program、shader、VAO
  const GL = { Texture: 'tex', Buffer: 'buf', Framebuffer: 'fb', Renderbuffer: 'rb', Program: 'prog', Shader: 'sh', VertexArray: 'vao' };
  for (const C of [globalThis.WebGL2RenderingContext, globalThis.WebGLRenderingContext]) {
    if (!C) continue;
    for (const [name, kind] of Object.entries(GL)) {
      const P = C.prototype, cf = P['create' + name], df = P['delete' + name];
      if (!cf) continue;
      P['create' + name] = function () { const o = cf.apply(this, arguments); if (o) born(kind, o); return o; };
      P['delete' + name] = function (o) { died(o); return df.apply(this, arguments); };
    }
  }
  // 畫布（2D／WebGL 都算，建立時計）、Image、Blob
  const ce = Document.prototype.createElement;
  Document.prototype.createElement = function (tag) {
    const el = ce.apply(this, arguments), t = String(tag).toLowerCase();
    if (t === 'canvas') gcTracked('canvas', el); else if (t === 'img') gcTracked('image', el);
    return el;
  };
  const sub = (name, kind, closeName) => {
    const Base = globalThis[name];
    if (!Base) return;
    const Wrapped = class extends Base { constructor(...a) { super(...a); if (kind === 'canvas' || kind === 'image' || kind === 'blob') gcTracked(kind, this); else born(kind, this); } };
    if (closeName) for (const n of [].concat(closeName)) { const f = Base.prototype[n]; Wrapped.prototype[n] = function () { died(this); return f.apply(this, arguments); }; }
    Object.defineProperty(Wrapped, 'name', { value: name });
    globalThis[name] = Wrapped;
  };
  sub('OffscreenCanvas', 'canvas'); sub('Image', 'image'); sub('Blob', 'blob');
  sub('Worker', 'worker', 'terminate'); sub('EventSource', 'eventsource', 'close');
  sub('AudioContext', 'audioctx', 'close'); sub('webkitAudioContext', 'audioctx', 'close');
  for (const n of ['ResizeObserver', 'IntersectionObserver', 'MutationObserver', 'PerformanceObserver']) sub(n, 'observer', 'disconnect');
  // 聲音來源節點：短命（播完就丟），只計建立數
  for (const C of [globalThis.BaseAudioContext, globalThis.AudioContext]) {
    const f = C?.prototype?.createBufferSource;
    if (f && !f.leak) { C.prototype.createBufferSource = Object.assign(function () { madeOnly('audiosrc'); return f.apply(this, arguments); }, { leak: 1 }); }
  }
  // ImageBitmap：createImageBitmap 建、close 還
  if (globalThis.createImageBitmap) {
    const cib = globalThis.createImageBitmap, cl = ImageBitmap.prototype.close;
    globalThis.createImageBitmap = function () { const s = siteOf(); return cib.apply(this, arguments).then(b => { add(L.live, 'bitmap', 1); add(L.made, 'bitmap', 1); add(L.site, 'bitmap ' + s, 1); info.set(b, { kind: 'bitmap', s }); return b; }); };
    ImageBitmap.prototype.close = function () { died(this); return cl.call(this); };
  }
  // object URL
  const urls = new Map(), cu = URL.createObjectURL, ru = URL.revokeObjectURL;
  URL.createObjectURL = function () { const u = cu.apply(this, arguments); urls.set(u, born('objurl')); return u; };
  URL.revokeObjectURL = function (u) { const s = urls.get(u); if (s) { urls.delete(u); add(L.live, 'objurl', -1); add(L.site, 'objurl ' + s, -1); } return ru.apply(this, arguments); };
  // 計時器：setInterval 存活到 clear；setTimeout／rAF 存活到觸發或取消（迴圈每輪多一條＝累積）
  const timer = (setName, clearName, kind, once) => {
    const set = globalThis[setName], clear = globalThis[clearName], ids = new Map();
    globalThis[setName] = function (fn, ...rest) {
      const s = siteOf();
      let id = null;
      const cb = once && typeof fn === 'function' ? function () { if (ids.delete(id)) { add(L.live, kind, -1); add(L.site, kind + ' ' + s, -1); } return fn.apply(this, arguments); } : fn;
      id = set.call(this, cb, ...rest);
      ids.set(id, s); add(L.live, kind, 1); add(L.made, kind, 1); add(L.site, kind + ' ' + s, 1);
      return id;
    };
    globalThis[clearName] = function (id) { const s = ids.get(id); if (s !== undefined) { ids.delete(id); add(L.live, kind, -1); add(L.site, kind + ' ' + s, -1); } return clear.call(this, id); };
  };
  timer('setInterval', 'clearInterval', 'interval', false);
  timer('setTimeout', 'clearTimeout', 'timeout', true);
  timer('requestAnimationFrame', 'cancelAnimationFrame', 'raf', true);
  // 監聽器：只算 window、document（常駐目標；掛在會被換掉的元素上的跟著元素回收，不算漏）
  const keyOf = (type, fn, opt) => type + '|' + (typeof opt === 'boolean' ? opt : Boolean(opt?.capture));
  const held = new WeakMap(); // target → Map(key → Map(fn → { s, native }))
  const ael = EventTarget.prototype.addEventListener, rel = EventTarget.prototype.removeEventListener;
  const tracked = t => t === globalThis || t === globalThis.document;
  EventTarget.prototype.addEventListener = function (type, fn, opt) {
    if (!fn || !tracked(this)) return ael.apply(this, arguments);
    let byKey = held.get(this); if (!byKey) held.set(this, byKey = new Map());
    const k = keyOf(type, fn, opt); let byFn = byKey.get(k); if (!byFn) byKey.set(k, byFn = new Map());
    if (byFn.has(fn)) return ael.apply(this, arguments); // 同一個再加一次瀏覽器也不會加
    const target = this, row = { s: born('listener') };
    const drop = () => { if (byFn.get(fn) === row) { byFn.delete(fn); add(L.live, 'listener', -1); add(L.site, 'listener ' + row.s, -1); } };
    row.native = opt?.once ? function () { drop(); return (typeof fn === 'function' ? fn : fn.handleEvent).apply(typeof fn === 'function' ? this : fn, arguments); } : fn;
    byFn.set(fn, row);
    opt?.signal?.addEventListener?.('abort', drop, { once: true });
    return ael.call(target, type, row.native, opt);
  };
  EventTarget.prototype.removeEventListener = function (type, fn, opt) {
    const row = tracked(this) && held.get(this)?.get(keyOf(type, fn, opt))?.get(fn);
    if (!row) return rel.apply(this, arguments);
    held.get(this).get(keyOf(type, fn, opt)).delete(fn); add(L.live, 'listener', -1); add(L.site, 'listener ' + row.s, -1);
    return rel.call(this, type, row.native, opt);
  };
  L.snapshot = () => JSON.parse(JSON.stringify({ live: L.live, made: L.made, site: L.site }));
}

// 給別包（當機回報等）用的一個函式：頁面裡目前的存活數（沒裝攔截時回 null）。
export function leakCounts(win = globalThis) { return win.__leak ? { ...win.__leak.live } : null; }

// 判定（第 3 輪後仍逐輪增加＝紅）：series 是每輪結束的存活數（第 1 輪在 [0]），從第 from 輪之後每一輪都比前一輪多才算漏。
export function growing(series, from = 3) {
  if (series.length <= from) return false;
  for (let r = from; r < series.length; r++) if (!(series[r] > series[r - 1])) return false;
  return true;
}

// rounds：每輪結束的 snapshot。回傳逐輪增加的種類，各附第 from 輪到最後一輪增加最多的建立點（檔:行）。
export function leaks(rounds, from = 3) {
  const kinds = new Set(rounds.flatMap(r => Object.keys(r.live)));
  const out = [];
  for (const kind of kinds) {
    const series = rounds.map(r => r.live[kind] || 0);
    if (!growing(series, from)) continue;
    const a = rounds[from - 1].site, b = rounds.at(-1).site;
    const sites = Object.keys(b).filter(k => k.startsWith(kind + ' ')).map(k => [k.slice(kind.length + 1), (b[k] || 0) - (a[k] || 0)]).filter(([, d]) => d > 0).sort((x, y) => y[1] - x[1]).slice(0, 5);
    out.push({ kind, series, sites });
  }
  return out;
}
export const describeLeaks = list => list.map(({ kind, series, sites }) => `${kind} ${series.join('→')}；建立點 ${sites.map(([s, d]) => `${s} +${d}`).join('、') || '?'}`).join('\n');
