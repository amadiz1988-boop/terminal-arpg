// G8L-211 FPS-8 第二段（使用者手機細測 12/23：夜雨抬頭一格 249 筆，房子樹木 110 筆，一張貼圖一筆）：長寬一樣的模型貼圖疊成一疊，連著的房子樹木併成一筆，畫面逐點相同。
// 原廠對照：roBrowserLegacy 的角色就是這樣併的：小圖放進貼圖陣列（Renderer/SpriteAtlas.js ArrayAtlas 的 TEXTURE_2D_ARRAY），一次畫一大批（SpriteBatch.js）；模型還是一張貼圖一筆（Map/Models.js:136-157）。
//   這裡把同一招用在模型。貼圖原封不動一層層搬進去：不縮放、不拼圖（拼圖要改貼圖座標，邊緣會差一點點），取樣和分開的時候一樣。
// 每個頂點帶「第幾張貼圖」（和透明度放在同一個數字裡，不多佔記憶體），頂點著色器查一張小表：在第幾疊的第幾層；0＝沒疊，照舊自己綁一次。
export const STACK = Object.freeze({
  most: 10, // 最多幾疊（同時綁著）：手機一支著色器最多讀 16 張圖，模型自己用 3 張（貼圖、雲影、窗戶表），留 3 張給以後
  bytes: 8 * 1048576, // 一疊最大多少：搬的那一刻新舊並存，分開搬、一格一疊
  soft: 128, // 小表的「第幾疊」加這個＝真的半透明，不切（odin-map-textures.mjs STACK_CUT_FS）
  unit: 18, // 從第幾個貼圖格開始放（0～17 都有人用：odin-actor-shadow.mjs 的人影在 16、17；手機最多 32 格），綁一次就一直在；表放在最後一疊後面
});

// 背景執行緒（odin-map-chunks.mjs cutPosted）：頂點的透明度（k／255）改存「(第幾張貼圖＋1) × 256 ＋ k」；兩者都是整數，一個 float32 放得下、沒有誤差。順便記下哪幾批有半透明的（thin）
export function codeTexture(vertices, infos) {
  infos.forEach((info, b) => { for (let v = info.keptFrom, end = v + info.kept; v < end; v++) { const k = Math.round(vertices[v * 9 + 8] * 255); if (k < 255) info.thin = true; vertices[v * 9 + 8] = (b + 1) * 256 + k; } });
}

// 小東西（odin-map-chunks.mjs smallThings）的頂點：不透明的那個 255 換成「頂端中心離這一點多遠」——整數是左右、前後（各 16 級、一級 0.2 格），小數是往上幾格（一級 1/4 格；1/64～32/64，0＝不是小東西）。
// 第幾張貼圖不超過 1023 時 float32 放得下、沒有誤差。合併頂點之後才換，合併的結果（光影包照它查）不變；半透明的不換，照原廠一點一點淡
export function codeSmall(vertices, index, small) {
  const q = d => Math.min(15, Math.max(0, Math.round(d * 5 + 7.5)));
  for (const [from, to, x, y, z] of small) for (let v = from; v < to; v++) { const o = index[v] * 9; if (vertices[o + 8] % 256 === 255) vertices[o + 8] += q(x - vertices[o]) * 16 + q(z - vertices[o + 2]) - 255 + (1 + Math.min(31, Math.round((vertices[o + 1] - y) * 4))) / 64; }
}
// 整個小東西淡幾成（0.02～0.47，加在「第幾層」後面傳；一個東西的每個角都一樣）：頂端在畫面上蓋到主角身上幾格高——蓋不到 1.1 格（腰以下）就不淡，1.5 格以上照原廠淡；偏旁邊多遠、是不是在主角前面照原廠（Renderer/Effects/Shaders/GLSL/OccluderFade.glsl）。0.8＝頂端的後緣比中心再多蓋一點
export const WHOLE_VS = 'uniform vec3 uOccluderFadeEye; uniform vec3 uOccluderFadeFocus; uniform float uOccluderFadeRadius; float g8lWhole(vec3 top) { vec3 axis = uOccluderFadeFocus - uOccluderFadeEye, rel = top - uOccluderFadeFocus; float len = length(axis), r = max(uOccluderFadeRadius, 3.5); if (len < 0.01) return 0.02; axis /= len; vec3 up = vec3(0.0, -1.0, 0.0) + axis * axis.y, level = vec3(axis.x, 0.0, axis.z); float tall = max(length(up), 0.1), high = dot(rel, up) / (tall * tall), side = length(rel - axis * dot(rel, axis) - up * high), along = dot(rel, normalize(mix(axis, level / max(length(level), 0.01), smoothstep(0.3, 0.6, length(level))))); return 0.02 + 0.45 * smoothstep(1.1, 1.5, high + 0.8 * abs(axis.y) / tall) * (1.0 - smoothstep(r * 0.5, r, side)) * (1.0 - smoothstep(-0.5, 0.0, along)); }';
export const WHOLE_FS = 'float g8lOwn = -1.0; void g8lSmall(float y) { y -= floor(y + 0.5); g8lOwn = y > 0.01 ? clamp((y - 0.02) / 0.45, 0.0, 1.0) : -1.0; }';

// 著色器（gen-odin-rbl-bundle.mjs 換進 Models.vs／Models.fs）。vG8lTex：第幾疊、第幾層（小數＝小東西淡幾成，不到 0.5）
export const STACK_VS = 'vG8lTex = vec2(0.0); vAlpha = aAlpha; if (aAlpha >= 256.0) { float g8lBatch = floor(aAlpha / 256.0), g8lA = aAlpha - g8lBatch * 256.0, g8lF = fract(g8lA); vAlpha = g8lF > 0.0 || g8lA > 254.5 ? 1.0 : g8lA / 255.0; vG8lTex = texelFetch(uG8lTable, ivec2(int(g8lBatch) - 1, 0), 0).rg * 255.0; if (g8lF > 0.0) vG8lTex.y += g8lWhole(aPosition + vec3(floor(g8lA / 16.0) * 0.2 - 1.5, 0.25 - g8lF * 16.0, mod(floor(g8lA), 16.0) * 0.2 - 1.5)); }';
// 不用 flat 傳：iPhone 的顯示層碰到 flat 會把整份編號重排一次（WebKit bug 246335）。三個角的值一樣，內插完四捨五入就是原值
const branch = (a, b) => (b - a === 1 ? (a === 0 ? 'return texture(uDiffuse, uv);' : `return texture(uG8lStack[${a - 1}], p);`) : `if (s < ${(a + b) >> 1}) { ${branch(a, (a + b) >> 1)} } ${branch((a + b) >> 1, b)}`);
export const STACK_FS = `in vec2 vG8lTex; uniform lowp sampler2DArray uG8lStack[${STACK.most}]; vec4 g8lTexture(vec2 uv) { int s = int(vG8lTex.x + 0.5) % ${STACK.soft}; vec3 p = vec3(uv, floor(vG8lTex.y + 0.5)); ${branch(0, STACK.most + 1)} }`;

// 城鎮質感（odin-gfx-look.mjs depth）：遠處的房屋貼圖讀縮小的那幾層，疊的時候順便做（多三成記憶體）。換圖時說一次（odin-gfx.mjs enter），載圖前就要定
let levels = 1; export const setMips = n => { levels = n; };
// 主執行緒（接在 Map/Models.js）。count：幾張貼圖。著色器沒換過（測試、別的版本）就回 null，照舊一張一筆
export function createStacks(gl, program, count) {
  const at = program.uniform, table = new Uint8Array(count * 2); // 每張貼圖 [第幾疊（1 起，0＝沒疊）, 第幾層]
  if (!at.uG8lTable || !at['uG8lStack[0]'] || !(count > 0)) return null;
  const last = STACK.unit + STACK.most, map = gl.createTexture(), stacks = [], solid = new Set(); let plan = null, frame = null;
  const tell = p => { gl.useProgram(p); gl.uniform1i(p.uniform.uG8lTable, last); gl.uniform1iv(p.uniform['uG8lStack[0]'], Array.from({ length: STACK.most }, (_, i) => STACK.unit + i)); }; for (const p of [program, program.g8lPlain]) if (p) tell(p); program.g8lTell = tell; // g8lTell：不會丟點的那一份編好時也要說一次（odin-map-chunks.mjs plainOf）。那一份整頁留著，換了新的 WebGL 環境它的值全部歸零，所以每張圖都兩份一起說
  const send = () => { gl.activeTexture(gl.TEXTURE0 + last); gl.bindTexture(gl.TEXTURE_2D, map); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, count, 1, 0, gl.RG, gl.UNSIGNED_BYTE, table); };
  const plain = (target, filter) => { for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(target, k, v); }; // 同 Utils/WebGL.js:209-219
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); send(); plain(gl.TEXTURE_2D, gl.NEAREST); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.activeTexture(gl.TEXTURE0);
  // 分疊：一樣大的放一起，太大的切開；裝最多張的先，放不下的照舊自己一筆
  function arrange(objects) {
    const kinds = new Map(), sheets = [];
    objects.forEach((o, b) => { const s = o.texture?.g8lSize; if (s) { const k = s.join(); (kinds.get(k) ?? kinds.set(k, []).get(k)).push(b); } });
    for (const list of kinds.values()) { const [w, h] = objects[list[0]].texture.g8lSize, most = Math.min(255, Math.max(1, Math.floor(STACK.bytes / (w * h * 4)))); for (let i = 0; i < list.length; i += most) sheets.push(list.slice(i, i + most)); }
    return sheets.sort((a, b) => b.length - a.length).slice(0, STACK.most);
  }
  return {
    has: b => table[b * 2] % STACK.soft > 0,
    solid: b => solid.has(b), // 疊裡的這一張完全沒洞（只有壓縮包知道；搬進來的看貼圖自己的 g8lSolid）
    // 壓縮包（odin-map-textures.mjs）離線就疊好了，載圖時整疊直接上傳。at：每張貼圖 { g8lTex, sheet, layer }；sheets：第幾疊怎麼上傳（裝最多張的先，放不下的不收）；包裡沒有的幾張就一張一張畫，不再另外搬疊
    adopt(at, sheets) {
      plan = [];
      sheets.forEach((put, k) => { if (k >= STACK.most) return; gl.activeTexture(gl.TEXTURE0 + STACK.unit + k); stacks.push(put()); });
      at.forEach((a, b) => { if (!a?.g8lTex) return; const kind = a.g8lTex.sheets[a.sheet].solid[a.layer], own = a.sheet >= STACK.most; table[b * 2] = (own ? 0 : a.sheet + 1) + (kind === 2 ? STACK.soft : 0); if (own) return; table[b * 2 + 1] = a.layer; if (kind === 1) solid.add(b); });
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); send(); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.activeTexture(gl.TEXTURE0);
    },
    map, // 畫疊好的那幾筆時第 0 格也要有一張正常的圖（著色器裡還有原本那個讀法，不能剛好是正在畫的那張畫布）
    // 貼圖全載好之後，每格搬一疊，搬完就沒事；objects：Models.js 的 { texture, complete }
    step(objects) {
      plan ??= arrange(objects); const list = plan.shift(); if (!list) return;
      const [w, h] = objects[list[0]].texture.g8lSize, k = stacks.length, t = gl.createTexture(), was = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
      stacks.push(t); frame ??= gl.createFramebuffer();
      gl.activeTexture(gl.TEXTURE0 + STACK.unit + k); gl.bindTexture(gl.TEXTURE_2D_ARRAY, t); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.min(levels, 1 + Math.floor(Math.log2(Math.min(w, h)))), gl.RGBA8, w, h, list.length); plain(gl.TEXTURE_2D_ARRAY, gl.LINEAR);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, frame);
      list.forEach((b, i) => { gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, objects[b].texture, 0); gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, 0, 0, w, h); table[b * 2] = k + 1; table[b * 2 + 1] = i; });
      if (levels > 1) { gl.generateMipmap(gl.TEXTURE_2D_ARRAY); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); }
      gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, was);
      for (const b of list) { gl.deleteTexture(objects[b].texture); objects[b].texture = null; }
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); send(); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.activeTexture(gl.TEXTURE0);
    },
    free() { for (const t of [...stacks, map]) gl.deleteTexture(t); if (frame) gl.deleteFramebuffer(frame); },
  };
}
