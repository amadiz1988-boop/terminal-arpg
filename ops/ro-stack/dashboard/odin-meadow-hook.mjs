// 舞台開始前掛上：(1) 地面著色器多一段草原畫法 (2) 原本那 439 棵樹的三角形縮成一點（位置表、碰撞、影子都不動）
import { GROUND, UNIT, convert } from './odin-meadow.mjs';
const C = globalThis.WebGL2RenderingContext.prototype, { shaderSource, attachShader, bufferData } = C, marked = new WeakSet(); const seam = globalThis.g8lMeadow = { grounds: [], trees: null, models: null }; // grounds：地面的程式；models：這張圖的模型資料（舞台開好後由 watch 接上）
export function watch(Models) { const init = Models.init; Models.init = function (g, data) { seam.models = data; return init.apply(this, arguments); }; } // oxlint-disable-line prefer-rest-params
const extra = convert(GROUND, false).split('out vec4 fragColor;\n')[1];
C.shaderSource = function (s, t) {
  if (t.includes('uG211Blank') && t.includes('g211GradeW') && t.includes('uG211Near') && /void main\(void\)/.test(t)) { const a = 'fragColor.rgb = uG211World > 0.5 ? g211GradeW(fragColor.rgb) : g211Grade(fragColor.rgb);';
    if (t.split(a).length !== 2) console.error('地面著色器找不到接點'); marked.add(s);
    t = t.replace('void main(void)', `${extra}\nvoid main(void)`).replace(a, `${a} if (uSouth > 0.5) { vec2 g = vG211Pos.xz; vec3 slope = cross(dFdx(vG211Pos), dFdy(vG211Pos)); float sh = 1.0, up = abs(slope.y) / max(length(slope), 1e-6) * 0.82; if (uG211World > 0.5) { vec2 k = (g - uG211NearW.xy) * uG211NearW.zw, e = abs(k - 0.5); vec3 i = textureLod(uG211Bake, (g - uG211Rect.xy) / uG211Rect.zw, 0.0).rgb; sh = max(e.x, e.y) < 0.495 ? clamp(textureLod(uG211Near, k, 0.0).a / uFlat, 0.0, 1.0) : smoothstep(0.3, 0.8, g211Open(i * i * 4.0)); up = 1.0; } else if (uG211HasBake > 0.5) sh = smoothstep(0.12, 0.80, textureLod(uG211Bake, (g - uG211Rect.xy) / uG211Rect.zw, 0.0).r); sh *= 1.0 - 0.75 * smoothstep(0.30, 0.56, 1.0 - g211Cloud(g)); vec4 m = southLand(g, sh, up, distance(vG211Pos, uEye3), slope, vG211Pos.y); m.rgb = m.rgb * (1.0 - 0.26 * uG211Wet) * g211Keep + g211Sheen + textureSample.rgb * min(g211L, vec3(1.0)); fragColor.rgb = mix(fragColor.rgb, m.rgb, m.a); }`); }
  return shaderSource.call(this, s, t);
};
C.attachShader = function (p, s) { if (marked.has(s)) seam.grounds.push(p); return attachShader.call(this, p, s); };
const linkProgram = C.linkProgram; C.linkProgram = function (p) { linkProgram.call(this, p); if (!seam.grounds.includes(p)) return; const was = this.getParameter(this.CURRENT_PROGRAM); this.useProgram(p); for (const [n, u] of [['uPlace', UNIT.uPlace], ['uLand', UNIT.uLand]]) { const l = this.getUniformLocation(p, n); if (l) this.uniform1i(l, u); } this.useProgram(was); }; // 一開始就分好位置，兩種貼圖不能共用同一格
C.bufferData = function (kind, data, ...rest) { // 打包版上傳的是併過重複點的 vertices（每點 9 個數；一張貼圖的點在 keptFrom 起 kept 個）。只改送顯示卡的那份：原資料要拿去核對光影
  const m = seam.models; if (m && data && data === m.vertices) { const d = new Float32Array(data), was = data, gl = this, b = gl.getParameter(gl.ARRAY_BUFFER_BINDING); let n = 0; for (const i of m.infos) if (/(newtree_0[12]|leaf_10|treeside1)\.bmp$/.test(i.filename)) for (let v = i.keptFrom; v < i.keptFrom + i.kept; v++) { d[v * 9] = d[v * 9 + 1] = d[v * 9 + 2] = 0; n++; }
    seam.gone = n; seam.trees = fresh => { const h = gl.getParameter(gl.ARRAY_BUFFER_BINDING); gl.bindBuffer(gl.ARRAY_BUFFER, b); bufferData.call(gl, gl.ARRAY_BUFFER, fresh ? d : was, gl.STATIC_DRAW); gl.bindBuffer(gl.ARRAY_BUFFER, h); }; data = d; }
  return bufferData.call(this, kind, data, ...rest);
};
