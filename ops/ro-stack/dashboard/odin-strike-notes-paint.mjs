// G8L-211 諸神黃昏斷界：節奏手勢的畫布層。把 odin-strike-notes.mjs 算好的頂點畫上去：一支著色器、一次 drawArrays。
// 接法：env.gesturePaint = notes.paint（四種手勢；接口見 g211-strike-gestures PAINT-API.md，多帶 look、mask、word）；收圈在 rings／pulse 的位置叫 notes.ring。
// 什麼時候準備：神力七成（和招式字圖一起）叫 prepare(gl, look)，著色器在背景編、圖在背景載，只備這次抽到的那一種外觀；沒備好就什麼都不畫（ready(look) 是假的，遊戲只出原本的收圈）。
// 演完放掉叫 free()；WebGL 環境重來叫 lost()；總開關關掉叫 destroy()。
// 混色 ONE, ONE_MINUS_SRC_ALPHA；用貼圖單元 0（共用圖集）、1（主角遮罩）、2（這種外觀自己的圖）；不動深度緩衝、不動 framebuffer，畫完由呼叫端還原 Legacy 的狀態（odin-strike.mjs restore）。
import { NOTE_CAP, NOTE_FLOATS, NOTE_LAYOUT, NOTE_SKINS, noteMesh } from './odin-strike-notes.mjs';
import { NOTE_VS, noteFS } from './odin-strike-notes-glsl.mjs';
import { pressAt } from './odin-strike-gesture.mjs';

const LEAD = 25; // 圈提早多少畫（＝odin-strike-ready.mjs RHYTHM.lead：螢幕要晚一兩格才真的亮起來）；收圈的 ring 自己已經提早過，不再加
const TRAIL = 280; // 引路的光拖多久的尾巴（毫秒）
const UNIFORMS = ['uRes', 'uArt', 'uHero', 'uMore', 'uBox', 'uSpan', 'uWord', 'uTime'];
const fetchBitmap = async url => { const r = await fetch(url); if (!r.ok) throw new Error(`${r.status} ${url}`); return createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); }; // 圖裡存的是數值，不是照片：一個位元都不要轉

// urls { notes 共用圖集, ink 墨斬的筆觸…（外觀的 extra 指名的那一張）}；load(url) → ImageBitmap 或 Image
export function createNotePaint({ urls, load = fetchBitmap }) {
  let gpu = null, data = null; // gpu { gl, par, buffer, programs { 外觀: { program, at, vao } }, art { 圖名: 貼圖 }, loading { 圖名: Promise } }
  const spin = { lay: null, sum: 0, t: 0, speed: 0, angle: 0 }, guide = { trail: [], down: false, since: -Infinity };
  const wants = look => ['notes', NOTE_SKINS[look]?.extra].filter(Boolean);

  function compile(gl, look) {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, NOTE_VS], [gl.FRAGMENT_SHADER, noteFS(look)]]) { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(program, s); }
    gl.linkProgram(program); return { program, at: null, vao: null };
  }
  function upload(gl, picture) {
    const art = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, art); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture); gl.generateMipmap(gl.TEXTURE_2D);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MAX_LOD, 2]]) gl.texParameteri(gl.TEXTURE_2D, k, v); // 最多縮到第 2 層：再小，上下兩條帶子會混在一起
    gl.bindTexture(gl.TEXTURE_2D, null); return art;
  }
  // 備好這種外觀的著色器與圖；可以重複叫。回傳的 Promise 完成＝圖載好（或載不到）
  function prepare(gl, look = 'forge') {
    if (gpu && gpu.gl !== gl) lost();
    gpu ??= { gl, par: gl.getExtension('KHR_parallel_shader_compile'), buffer: null, programs: {}, art: {}, bytes: {}, loading: {} };
    const mine = gpu; data ??= new Float32Array(NOTE_CAP * NOTE_FLOATS); mine.programs[look] ??= compile(gl, look);
    return Promise.all(wants(look).filter(name => !mine.art[name]).map(name => mine.loading[name] ??= load(urls[name]).then(picture => {
      if (gpu === mine && data && !mine.art[name]) { mine.art[name] = upload(gl, picture); mine.bytes[name] = Math.round((picture.width ?? 0) * (picture.height ?? 0) * 4 * 1.3125); } picture.close?.();
    }).catch(error => console.warn('[odin-strike] notes', name, error)).finally(() => { delete mine.loading[name]; })));
  }
  // 可不可以畫：data 沒有＝已經放掉了（圖晚到也不收）
  function ready(look = 'forge') {
    const p = gpu?.programs[look]; if (!p || !data || wants(look).some(name => !gpu.art[name])) return false;
    return Boolean(p.at || !gpu.par || gpu.gl.getProgramParameter(p.program, gpu.par.COMPLETION_STATUS_KHR));
  }
  function wire(gl, p) { // 第一次畫：頂點格式、uniform 的位置
    if (!gl.getProgramParameter(p.program, gl.LINK_STATUS)) throw new Error(`odin-strike notes: ${gl.getProgramInfoLog(p.program)} ${gl.getAttachedShaders(p.program).map(s => gl.getShaderInfoLog(s)).join(' ')}`);
    p.at = Object.fromEntries(UNIFORMS.map(k => [k, gl.getUniformLocation(p.program, k)])); p.vao = gl.createVertexArray(); gl.bindVertexArray(p.vao); gl.bindBuffer(gl.ARRAY_BUFFER, gpu.buffer ??= gl.createBuffer()); let offset = 0;
    for (const [name, size] of NOTE_LAYOUT) { const i = gl.getAttribLocation(p.program, name); if (i >= 0) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, NOTE_FLOATS * 4, offset * 4); } offset += size; }
  }
  // 畫一格。mask { tex, box, span }＝主角遮罩（沒有＝圈畫在主角上面）；word { x, y, w, h }＝等級字現在的框（中心與寬高，css px；沒有字＝null）：框裡的光淡到一成，字才讀得到
  function draw(gl, look, box, scene, mask, word) {
    if (!gpu || gpu.gl !== gl || !ready(look)) return 0; const n = noteMesh(data, { look, view: { w: box.w, h: box.h }, ...scene }); if (!n) return 0;
    const p = gpu.programs[look], extra = NOTE_SKINS[look].extra; if (!p.at) wire(gl, p);
    const u = p.at; gl.useProgram(p.program); gl.uniform2f(u.uRes, box.w, box.h); gl.uniform1f(u.uTime, scene.t / 1000 % 3600); gl.uniform4f(u.uWord, word?.x ?? 0, word?.y ?? 0, (word?.w ?? 0) * 0.46, (word?.h ?? 0) * 0.36); gl.uniform4fv(u.uBox, mask?.box ?? [0, 0, 0, 0]); gl.uniform2fv(u.uSpan, mask?.span ?? [1, 1]);
    [gpu.art.notes, mask?.tex ?? null, extra ? gpu.art[extra] : null].forEach((tex, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex); }); gl.uniform1i(u.uArt, 0); gl.uniform1i(u.uHero, 1); gl.uniform1i(u.uMore, 2);
    gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.bindVertexArray(p.vao); gl.bindBuffer(gl.ARRAY_BUFFER, gpu.buffer); gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, n * NOTE_FLOATS), gl.DYNAMIC_DRAW); gl.drawArrays(gl.TRIANGLES, 0, n); gl.bindVertexArray(null); return n;
  }

  // ---- 需要記得上一格的兩件事：轉盤的轉速、引路光的尾巴 ----
  function turning(s, t) { // 盤面跟著手指一比一轉；轉速平滑過（約 90 毫秒）
    if (spin.lay !== s.lay) Object.assign(spin, { lay: s.lay, sum: s.sum, t, speed: 0, angle: 0 });
    const ms = Math.min(100, Math.max(0, t - spin.t)), d = s.sum === 0 ? 0 : s.sum - spin.sum; if (ms > 0) spin.speed += (Math.abs(d) / (Math.PI * 2) / (ms / 1000) - spin.speed) * (1 - Math.exp(-ms / 90));
    spin.angle += d + ms * 0.00012; spin.sum = s.sum; spin.t = t; return spin;
  }
  function guiding(p, t) {
    if (!p) { guide.trail.length = 0; guide.down = false; return null; }
    if (p.down !== guide.down) { guide.down = p.down; guide.since = t; }
    guide.trail.push([p.x, p.y, t]); while (guide.trail.length > 40 || (guide.trail.length && t - guide.trail[0][2] > TRAIL)) guide.trail.shift();
    return { x: p.x, y: p.y, down: p.down, trail: guide.trail, since: t - guide.since };
  }
  // 四種手勢。scene＝odin-strike-gesture.mjs scene()（純資料）；look＝這次抽到的外觀；over＝近鏡頭主角把環擋住幾成（goalAt 的 over：路平常在主角腳下，擋太多就改畫在身上）；其餘見 draw。出招後定格的前 400 毫秒請照樣叫（那時 scene 只剩 hit）：命中的收尾在那裡
  function paint({ gl, scene, box, t, eco = false, over = 0, look = 'forge', mask = null, word = null }) {
    if (!scene) { guiding(null, t); return 0; }
    const { lay, hit } = scene, play = scene.live !== false, hoop = hit?.lay.kind === 'spin';
    return draw(gl, look, box, {
      t, eco, over, act: play ? { ...scene, u: scene.u === null ? null : scene.u + LEAD } : null, spin: play && lay.kind === 'spin' ? turning(scene, t) : null, guide: guiding(play ? scene.ghost : null, t),
      press: lay.c ? { x: pressAt(lay)[0], y: pressAt(lay)[1] } : null, // 轉盤、蓄力建議按的地方（同示範的手指）
      hit: hit && hit.grade !== 'miss' ? { ms: t - hit.t, grade: hit.grade, lay: hit.lay, line: hoop ? null : hit.line, hoop: hoop ? [...hit.lay.c, hit.lay.R] : null } : null,
    }, mask, word);
  }
  // 收圈。q＝heart.at().ring 或 heart.ring(t)；at { x, y, over }（goalAt）；kind＝style().kind；press 還在等玩家按＝指印放哪 { x, y }
  const ring = ({ gl, q, at, kind, press = null, box, t, eco = false, look = 'forge', mask = null, word = null, into = null }) => (q ? draw(gl, look, box, { t, eco, over: at.over, ring: { q, x: at.x, y: at.y, kind, into, press } }, mask, word) : 0);

  function free() { // 演完：圖、頂點、陣列都還回去；程式留著（很小），下次抽到同一種不用再編
    if (gpu) { const { gl } = gpu; for (const t of Object.values(gpu.art)) gl.deleteTexture(t); if (gpu.buffer) gl.deleteBuffer(gpu.buffer); for (const p of Object.values(gpu.programs)) { if (p.vao) gl.deleteVertexArray(p.vao); p.vao = p.at = null; } gpu.art = {}; gpu.bytes = {}; gpu.buffer = null; }
    data = null; guide.trail.length = 0; spin.lay = null;
  }
  function lost() { gpu = null; data = null; } // WebGL 環境重來：舊的都不算
  function destroy() { if (!gpu) return; const { gl, programs } = gpu; free(); for (const { program } of Object.values(programs)) { for (const s of gl.getAttachedShaders(program) ?? []) gl.deleteShader(s); gl.deleteProgram(program); } gpu = null; }
  return { prepare, ready, paint, ring, free, lost, destroy, bytes: () => Object.values(gpu?.bytes ?? {}).reduce((a, b) => a + b, 0) + (data?.byteLength ?? 0) };
}
