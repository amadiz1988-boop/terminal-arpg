// G8L-211 淡水測試用的假 WebGL：記得建了幾個、刪了幾個、每次畫的時候用哪支程式；素材包也用假的。做法同 test-g211-odin-sea.mjs（那支檔別人在改，先不動它）。
import assert from 'node:assert/strict';

const block = 4 * 4 * 2;
export const sheet = (name, n = 1) => ({ name, w: 4, h: 4, n, levels: 1, block: 0, ch: 2, repeat: 1, aniso: 1 });
export function packOf(data, sheets) { const h = Buffer.from(JSON.stringify({ v: 1, data, sheets })), from = Math.ceil((4 + h.length) / 16) * 16, b = Buffer.alloc(from + sheets.reduce((n, s) => n + block * s.n, 0), 1); b.writeUInt32LE(h.length); h.copy(b, 4); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); }
export const names = text => [...new Set([...text.matchAll(/uniform\s+(?:(?:highp|mediump|lowp)\s+)?\w+\s+([^;]+);/g)].flatMap(m => m[1].split(',').map(v => v.trim())))];
export function ledger() { // 建了幾個、刪了幾個；每次畫的時候用哪支程式
  const live = new Map(), calls = [], masks = [], on = new Set(['BLEND', 'DEPTH_TEST', 'CULL_FACE']), make = k => () => { const o = { k, text: '' }; live.set(o, k); return o; }, drop = o => { live.delete(o); }; let using = null, mask = true; // masks：每次畫的那一刻寫不寫深度
  const base = { canvas: { width: 390, height: 844 }, getExtension: () => null, getParameter: k => (k === 'VIEWPORT' ? [0, 0, 390, 844] : k === 'DEPTH_WRITEMASK' ? true : null), isEnabled: k => on.has(k), getAttribLocation: () => 0, getError: () => 0,
    shaderSource: (s, t) => { s.text = t; }, attachShader: (p, s) => { p.text += s.text; }, getProgramParameter: (p, k) => (k === 'ACTIVE_UNIFORMS' ? names(p.text).length : !p.text.includes('BROKEN')), getProgramInfoLog: () => 'broken', getActiveUniform: (p, i) => ({ name: names(p.text)[i].replace(/\[.*\]/, '[0]') }), getUniformLocation: (p, n) => (p.text.includes(n.replace('[0]', '')) ? { n: n.replace('[0]', ''), p } : null), deleteShader: drop };
  for (const k of ['Texture', 'Buffer', 'Framebuffer', 'Renderbuffer', 'VertexArray', 'Program', 'Shader']) { base[`create${k}`] = make(k); base[`delete${k}`] = drop; }
  const gl = new Proxy(base, { get: (o, k) => (k in o ? o[k] : typeof k !== 'string' ? undefined : /^[A-Z0-9_]+$/.test(k) ? k : (...a) => { if (k === 'useProgram') using = a[0]; if (k === 'depthMask') mask = a[0]; if (/^draw/.test(k)) masks.push(mask); if (k === 'enable') on.add(a[0]); if (k === 'disable') on.delete(a[0]); if (/^uniform/.test(k) && a[0] && a[0].p !== using) throw new Error(`${a[0].n} 送錯程式`); calls.push([k, ...a.map(v => (ArrayBuffer.isView(v) ? v.slice() : v)), using]); }), set: (o, k, v) => { o[k] = v; return true; } });
  return { gl, live, calls, masks, on, kinds: () => [...live.values()].filter(k => k !== 'Shader' && k !== 'Program').sort().join(), programs: () => [...live.values()].filter(k => k === 'Program').length };
}
export const until = async (ok, n = 4000) => { for (; n-- && !ok();) await new Promise(r => setTimeout(r, 1)); assert.ok(ok(), 'in time'); };
