#!/usr/bin/env node
// G8L-211 奧丁之眼 plan B（12/02 中控 C）：Legacy 舞台（odin-rbl-stage.mjs＋vendor/rbl 約 340 個 ES 模組）打成單一 ES 檔，Worker 另一檔，
// 放 ops/ro-stack/dashboard/odin-rbl-bundle/。頁面閒置時先載這兩檔＋建 WebGL（app.js loadOdinRblStage／odinRblWarm），開眼時不再拉 340 個散檔。
// 借鏡原廠：roBrowserLegacy 的發行建置 applications/tools/builder-web.mjs:102-160 compile()：vite build，每個 App 一個 ES 檔（codeSplitting:false），
//   Worker（Core/Thread.js:109 new Worker(new URL('./ThreadEventHandler.js', import.meta.url))）由 vite 另打成同目錄的 ThreadEventHandler.js（:120-125 worker
//   entryFileNames '[name].js'），所以同一行 new URL 在打包後仍指到旁邊那檔。本檔照抄這組設定；專案本來就有 vite（package.json devDependencies）。
// 原始檔不動、只讀；輸出是產生物，--check 逐位元組比對（同 gen-rbl-vendor.mjs 慣例）。
//   node scripts/gen-odin-rbl-bundle.mjs [--check]   打到暫存目錄後和 repo 內的產生物逐位元組比對（預設，唯讀）
//   node scripts/gen-odin-rbl-bundle.mjs --write     重產 ops/ro-stack/dashboard/odin-rbl-bundle/
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, existsSync, mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { STACK_FS, STACK_VS, WHOLE_FS, WHOLE_VS } from '../ops/ro-stack/dashboard/odin-map-stacks.mjs';
import { CUT_FS, STACK_CUT_FS } from '../ops/ro-stack/dashboard/odin-map-textures.mjs';

const repo = resolve(import.meta.dirname, '..');
export const DASH = join(repo, 'ops/ro-stack/dashboard');
export const OUT = join(DASH, 'odin-rbl-bundle');
export const ENTRY = join(DASH, 'odin-rbl-stage.mjs');
// G8L-211 H2: granny-ro.wasm.esm.js, the .gr2 decoder (npm granny-ro-js 1.5.0 as published), is not bundled: its shell imports it at run time from beside
// the bundle (odin-rbl-env/granny-ro-js-wasm.js), the first time a 3D monster is drawn. Legacy's release build has it inside Online.js
// (GR2ModelRenderer.js:51); kept apart here so a map without a 3D monster does not load it.
export const GRANNY_FILE = 'granny-ro.wasm.esm.js';
// G8L-211 城鎮空拍機：odin-hunt-stage.mjs 的 new Worker(new URL('./odin-drone-worker.mjs', import.meta.url)) 同 Legacy Thread.js:109 的寫法，vite 另打成旁邊的 odin-drone-worker.js。
export const FILES = Object.freeze(['ThreadEventHandler.js', GRANNY_FILE, 'odin-drone-worker.js', 'odin-rbl-stage.js']);
const isGranny = id => id.replaceAll('\\', '/').endsWith(`/${GRANNY_FILE}`);

// G8L-211 R41 R2e A：Worker 入口最前面接上 odin-rbl-worker-loads.mjs（新的一次地圖載入關掉上一次的檔案佇列）；vendor 檔不動。
// G8L-211 M09：Ground.js compile 的網格與水面先數再直接填 Float32Array（odin-rbl-worker-loads.mjs groundFloats）。
export const GROUND_SWAPS = Object.freeze([
  [/const water = \[\],\s*mesh = \[\];/, 'const { water, mesh } = g8lGroundFloats(this, WATER_LEVEL, WATER_HEIGHT);'],
  [/mesh: new Float32Array\(mesh\),/, '...g8lPackGround(g8lClientCut(mesh.done()), this), kinds: g8lGroundKinds(this), seams: g8lGroundSeams(this),'], // phone-std A2；clientCut：對角線照官方切；kinds：每塊地是不是沙、雪（12/24，踩上去的反應照它）
  [/waterMesh: new Float32Array\(water\),/, 'waterMesh: water.done(),'],
  // phone-std 8d：圖集與光照圖用剛好的長寬（odin-rbl-worker-loads.mjs lightmapImage 的說明；上傳那一半在 groundUpload）
  [/const ATLAS_WIDTH = Math\.pow\(2, .*\);/, 'const ATLAS_WIDTH = ATLAS_COLS * 258;'],
  [/const ATLAS_HEIGHT = Math\.pow\(2, .*\);/, 'const ATLAS_HEIGHT = ATLAS_ROWS * 258;'],
  [/const lightmap = this\.createLightmapImage\(\);/, 'const lightmap = g8lLightmapImage(this);'],
  [/const l_width = Math\.pow\(2, .*\);/, 'const l_width = l_count_w * 8;'],
  [/const l_height = Math\.pow\(2, .*\);/, 'const l_height = l_count_h * 8;'],
]);
// 換 vendor 原文的共用寫法：每個錨點剛好出現一次才換，移動就讓打包失敗。
const swapped = (file, swaps, code) => {
  for (const [anchor] of swaps) if (code.match(new RegExp(anchor.source, 'g'))?.length !== 1) throw new Error(`${file}: anchor moved ${anchor}`);
  return swaps.reduce((c, [a, b]) => c.replace(a, () => b), code);
};
const swapPlugin = (name, file, fill) => ({ name, transform: (code, id) => (id.replaceAll('\\', '/').endsWith(`/vendor/rbl/${file}`) ? fill(code) : null) });
export const groundFill = code => `import { clientCut as g8lClientCut, groundFloats as g8lGroundFloats, lightmapImage as g8lLightmapImage, packGround as g8lPackGround } from '../../../odin-rbl-worker-loads.mjs';\nimport { groundKinds as g8lGroundKinds } from '../../../odin-ground-kinds.mjs';\nimport { groundSeams as g8lGroundSeams } from '../../../odin-ground-seams.mjs';\n${swapped('Loaders/Ground.js', GROUND_SWAPS, code)}`;
// 頂點怎麼排只說一次：第一格照原廠那幾行設好、留在 VAO 裡，之後每格一個指令。原廠每格重送一遍（地面 15 個、模型 12 個指令），同一批的 Map/AnimatedModels.js:530-553 本來就是這樣做。離圖時還
const VAO_OPEN = '\tconst g8lFresh = !_g8lVao;\n\tgl.bindVertexArray((_g8lVao ??= gl.createVertexArray()));\n\tif (g8lFresh) {\n\t// Enable all attributes\n', VAO_DONE = /\t\/\/ Is it needed \?\n(?:\tgl\.disableVertexAttribArray\(attribute\.\w+\);\n)+/;
// phone-std 8d：主執行緒上傳的長寬與格式（和上面背景載入那一半同一組規則；沒有顏色的光照圖一格一個位元組＝gl.ALPHA）。
export const GROUND_UPLOAD_SWAPS = Object.freeze([
  [/const width = WebGL\.toPowerOfTwo\(Math\.round\(Math\.sqrt\(size\)\) \* 8\);/, 'const width = Math.round(Math.sqrt(size)) * 8;'],
  [/const height = WebGL\.toPowerOfTwo\(Math\.ceil\(Math\.sqrt\(size\)\) \* 8\);/, 'const height = Math.ceil(Math.sqrt(size)) * 8, g8lFormat = lightmap.length === width * height ? gl.ALPHA : gl.RGBA;'],
  [/gl\.texImage2D\(gl\.TEXTURE_2D, 0, gl\.RGBA, width, height, 0, gl\.RGBA, gl\.UNSIGNED_BYTE, lightmap\);/, 'gl.texImage2D(gl.TEXTURE_2D, 0, g8lFormat, width, height, 0, g8lFormat, gl.UNSIGNED_BYTE, lightmap);'],
  [/const atlasWidth = WebGL\.toPowerOfTwo\(textureCols \* 258\);/, 'const atlasWidth = textureCols * 258;'],
  [/const atlasHeight = WebGL\.toPowerOfTwo\(Math\.ceil\(Math\.sqrt\(count\)\) \* 258\);/, 'const atlasHeight = Math.ceil(Math.sqrt(count)) * 258;'],
  // phone-std A2：一個面 4 點、每點 36 位元組＋編號（odin-rbl-worker-loads.mjs packGround）
  [/let _buffer = null;/, 'let _buffer = null, _g8lIndex = null, _g8lUv = null, _g8lChunks = null, _g8lVao = null, _g8lWhole = false, _g8lUse = null, _g8lAtlas = null;'],
  // C8：地面貼圖全都沒洞（_g8lWhole，去背時順便看過，odin-rbl-textures.mjs）、沉浸時，換成不會丟點的那一份程式畫（odin-map-chunks.mjs plainOf）；用哪一份由 odin-gfx.mjs 每格說（g8lUse）
  [/if \(!_program\) \{/, 'if (!_program || _program.g8lStale?.()) { // 光影包那幾張圖和別的圖各一份（odin-gfx.mjs）'],
  [/_program = WebGL\.createShaderProgram\(gl, _vertexShader, _fragmentShader\);/, '_g8lUse = null;\n\t\t_program = WebGL.createShaderProgram(gl, _vertexShader, _fragmentShader);\n\t\t_program.g8lMake = () => WebGL.createShaderProgram(gl, _vertexShader, _fragmentShader, true);'],
  [/const uniform = _program\.uniform;\n\tconst attribute = _program\.attribute;\n\n\tgl\.useProgram\(_program\);/, 'const { uniform, attribute } = (_g8lUse ??= _program);\n\n\tgl.useProgram(_g8lUse);'],
  [/let loaded = 0;\n/, 'let loaded = 0, g8lWhole = true;\n\t_g8lWhole = false;\n'],
  [/if \(\+\+loaded === count\) \{\n/, 'g8lWhole &&= success && this.g8lWhole === true;\n\t\tif (++loaded === count) {\n\t\t\t_g8lWhole = g8lWhole;\n'],
  [/\t\/\/ Enable all attributes\n/, VAO_OPEN], [VAO_DONE, '\tgl.bindVertexArray(null);\n'],
  // FPS-8：背景切好塊的（odin-map-chunks.mjs）每格照鏡頭挑、只送看得到的；沒有切塊資料才整份編號傳一次、每格整張畫
  [/gl\.bufferData\(gl\.ARRAY_BUFFER, data\.mesh, gl\.STATIC_DRAW\);/, 'gl.bufferData(gl.ARRAY_BUFFER, data.quads, gl.STATIC_DRAW);\n\t_g8lChunks = g8lCreateChunks(data.chunks);\n\tif (!_g8lChunks) {\n\t\tgl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, _g8lIndex = gl.createBuffer());\n\t\tgl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.index, gl.STATIC_DRAW);\n\t\tgl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);\n\t}\n\t_g8lUv = data.uv;\n\tdata.quads = data.index = data.chunks = null;'],
  [/gl\.vertexAttribPointer\(attribute\.aPosition, 3, gl\.FLOAT, false, 12 \* 4, 0\);/, 'gl.vertexAttribPointer(attribute.aPosition, 3, gl.FLOAT, false, 36, 0);'],
  [/gl\.vertexAttribPointer\(attribute\.aVertexNormal, 3, gl\.FLOAT, false, 12 \* 4, 3 \* 4\);/, 'gl.vertexAttribPointer(attribute.aVertexNormal, 3, gl.FLOAT, false, 36, 12);'],
  [/gl\.vertexAttribPointer\(attribute\.aTextureCoord, 2, gl\.FLOAT, false, 12 \* 4, 6 \* 4\);/, 'gl.vertexAttribPointer(attribute.aTextureCoord, 2, gl.UNSIGNED_SHORT, true, 36, 24);'],
  [/gl\.vertexAttribPointer\(attribute\.aLightmapCoord, 2, gl\.FLOAT, false, 12 \* 4, 8 \* 4\);/, 'gl.vertexAttribPointer(attribute.aLightmapCoord, 2, gl.UNSIGNED_SHORT, true, 36, 28);'],
  [/gl\.vertexAttribPointer\(attribute\.aTileColorCoord, 2, gl\.FLOAT, false, 12 \* 4, 10 \* 4\);/, 'gl.vertexAttribPointer(attribute.aTileColorCoord, 2, gl.UNSIGNED_SHORT, true, 36, 32);\n\t}\n\tgl.uniform4f(uniform.uG8lUv, _g8lUv[0], _g8lUv[1], _g8lUv[2], _g8lUv[3]);\n\tgl.uniform2f(uniform.uG8lTile, _g8lUv[4], _g8lUv[5]);'],
  [/gl\.drawArrays\(gl\.TRIANGLES, 0, _vertCount\);/, 'if (_g8lChunks) {\n\t\t_g8lChunks.draw(gl, _g8lChunks.pick(gl, modelView, projection));\n\t} else {\n\t\tgl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, _g8lIndex);\n\t\tgl.drawElements(gl.TRIANGLES, _vertCount, gl.UNSIGNED_INT, 0);\n\t\tgl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);\n\t}'],
  [/gl\.deleteBuffer\(_buffer\);\n\t\t_buffer = null;/, 'gl.deleteBuffer(_buffer);\n\t\tgl.deleteBuffer(_g8lIndex);\n\t\tgl.deleteVertexArray(_g8lVao);\n\t\t_g8lChunks?.free(gl);\n\t\t_buffer = _g8lIndex = _g8lChunks = _g8lVao = null;'],
  [/gl\.bindTexture\(gl\.TEXTURE_2D, _textureAtlas\);\n\tgl\.texImage2D\(/, 'gl.bindTexture(gl.TEXTURE_2D, _textureAtlas);\n\t_g8lAtlas = { tex: _textureAtlas, w: atlas.width, h: atlas.height, cell: 258 }; // 每次上傳都是新的物件：城鎮質感拿它算地面凹凸（odin-gfx-look.mjs）\n\tgl.texImage2D('],
  [/getShadowFactor: getShadowFactor\n\};/, 'getShadowFactor: getShadowFactor,\n\tg8lLight: initLightmap, // 光照圖換一張（odin-ground-light.mjs）\n\tget g8lAtlas() {\n\t\treturn _g8lAtlas;\n\t},\n\tg8lUse: (gl, plain) => (_g8lUse = (plain && _g8lWhole && g8lPlainOf(gl, _program)) || _program),\n\tg8lClear: (gl, modelView, projection) => _g8lWhole && _g8lChunks?.pick(gl, modelView, projection).clear === true, // 俯視：鏡頭裡的地面全都不透明（貼圖沒洞、格色也不透明）\n\t// 這張圖的地面切塊與頂點（介面見 odin-map-chunks.mjs 檔頭）：別的著色器要畫地面用\n\tget g8lMesh() {\n\t\treturn _g8lChunks && { chunks: _g8lChunks, vertices: _buffer, stride: 36 };\n\t}\n};'],
]);
// 場景貼圖包：地面整張圖集離線拼好（格子排法同原廠），直接上傳
const ATLAS = [/\tinitTextures\(gl, data\.textures\);/, '\tif (data.g8lAtlas) {\n\t\tgl.deleteTexture(_textureAtlas);\n\t\t_textureAtlas = g8lPutSheet(gl, data.g8lAtlas, 0, 0);\n\t\t_g8lWhole = data.g8lAtlas.sheets[0].solid[0] === 1;\n\t\t_g8lAtlas = { tex: _textureAtlas, w: data.g8lAtlas.sheets[0].w, h: data.g8lAtlas.sheets[0].h, cell: 516 }; // 包裡一格放大一倍\n\t\tdata.g8lAtlas = null;\n\t} else {\n\t\tinitTextures(gl, data.textures);\n\t}'];
const chunksImport = `import { createChunks as g8lCreateChunks, plainOf as g8lPlainOf } from '../../../../odin-map-chunks.mjs';\n`;
// 頂點著色器把整數換回 0～1 的貼圖座標。原本那行留著：畫面增強的注入（odin-gfx-glsl.mjs injectGround）拿它當錨點。
export const GROUND_VS_SWAPS = Object.freeze([
  [/uniform vec3 uLightDirection;/, 'uniform vec3 uLightDirection; uniform vec4 uG8lUv; uniform vec2 uG8lTile;'],
  [/vTileColorCoord = aTileColorCoord;/, 'vTileColorCoord = aTileColorCoord * uG8lTile; vTextureCoord *= uG8lUv.xy; vLightmapCoord *= uG8lUv.zw;'],
]);
export const groundVsFill = code => swapped('Renderer/Map/Ground.vs.raw.js', GROUND_VS_SWAPS, code);
export const groundShader = swapPlugin('g8l-ground-vs', 'Renderer/Map/Ground.vs.raw.js', groundVsFill);
export const groundUploadFill = code => `${chunksImport}import { putSheet as g8lPutSheet } from '../../../../odin-map-textures.mjs';\n${swapped('Renderer/Map/Ground.js', [...GROUND_UPLOAD_SWAPS, ATLAS], code)}`;
export const groundUpload = swapPlugin('g8l-ground-upload', 'Renderer/Map/Ground.js', groundUploadFill);
// phone-std A2：模型用「去重後的點＋編號」畫（背景載入那一端 odin-rbl-worker-loads.mjs sharedVertices 做好）。
export const MODEL_SWAPS = Object.freeze([
  [/let _buffer = null;/, 'let _buffer = null, _g8lIndex = null, _g8lChunks = null, _g8lStacks = null, _g8lVao = null, _g8lAhead = false, _g8lWarm = false; // _g8lAhead：這一遍沒洞的已經先畫了（g8lSolids）；_g8lWarm：沉浸那套畫過、或在畫面外暖過了（groundPass）'],
  [/\t\/\/ Enable all attributes\n/, VAO_OPEN], [new RegExp(`\\tconst attribute = _program\\.attribute;\\n\\n${VAO_DONE.source}`), '\tgl.bindVertexArray(null);\n'],
  [/gl\.vertexAttribPointer\(attribute\.aAlpha, 1, gl\.FLOAT, false, 9 \* 4, 8 \* 4\);/, 'gl.vertexAttribPointer(attribute.aAlpha, 1, gl.FLOAT, false, 9 * 4, 8 * 4);\n\t}'],
  // FPS-8：同地面，每格只送鏡頭裡的；整張貼圖都在鏡頭外的那一批連貼圖都不綁。遮擋詢問只送「眼睛到主角」那條線旁邊的
  [/gl\.bufferData\(gl\.ARRAY_BUFFER, data\.buffer, gl\.STATIC_DRAW\);/, 'gl.bufferData(gl.ARRAY_BUFFER, data.vertices, gl.STATIC_DRAW);\n\t_g8lChunks = g8lCreateChunks(data.chunks);\n\t_g8lStacks = _g8lChunks && g8lCreateStacks(gl, _program, count); // 一樣大的貼圖疊成一疊，連著的併成一筆\n\tconst g8lOwn = g8lTakeTextures(gl, data.infos, _g8lStacks, _program); // 場景貼圖包\n\tif (!_g8lChunks) {\n\t\tgl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, _g8lIndex = gl.createBuffer());\n\t\tgl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.index, gl.STATIC_DRAW);\n\t\tgl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);\n\t}\n\tdata.index = data.chunks = null;'],
  [/function drawMeshes\(gl\) \{\n/, 'function drawMeshes(gl, g8lSeen, g8lPart) {\n\tif (_g8lChunks) {\n\t\t_g8lChunks.draw(gl, g8lSeen, g8lTexture, _g8lStacks, g8lPart);\n\t\treturn;\n\t}\n\n'],
  [/_program = WebGL\.createShaderProgram\(gl, _vertexShader, OccluderFade\.injectShader\(_fragmentShader\)\);/, '_program = WebGL.createShaderProgram(gl, _vertexShader, OccluderFade.injectShader(_fragmentShader));\n\t\t_program.g8lMake = () => WebGL.createShaderProgram(gl, _vertexShader, OccluderFade.injectShader(_fragmentShader), true);'],
  [/gl\.deleteProgram\(_program\);/, 'gl.deleteProgram(_program.g8lPlain ?? null);\n\t\tgl.deleteProgram(_program);\n\t\t_g8lWarm = false;'],
  // FPS-9：貼圖都載好才知道哪幾張完全沒洞。g8lSolids：沉浸、抬頭時由 odin-gfx.mjs 在地面之前叫，先畫它們（不混色：輸出一定不透明）；其他的照舊在天空之後
  [/_objects\[i\]\.complete = false;/, '_objects[i].complete = false;\n\t\t_objects[i].thin = data.infos[i].thin;'],
  [/WebGL\.texture\(gl, data\.infos\[i\]\.texture, onTextureLoaded, i\);/, 'if (g8lOwn.has(i)) {\n\t\t\tonTextureLoaded(g8lOwn.get(i), i);\n\t\t} else {\n\t\t\tWebGL.texture(gl, data.infos[i].texture, onTextureLoaded, i);\n\t\t}'],
  [/_batchesReady = true;/, '_batchesReady = true;\n\t_g8lChunks?.rank(_objects.map((o, b) => Number(!o.thin && (o.texture?.g8lSolid === true || _g8lStacks?.solid(b) === true))));'],
  [/\/\*\*\n \* Clean textures\/buffer from memory/, 'function g8lSolids(gl, modelView, projection, normalMat, fog, light, warm = false) {\n\tconst seen = _batchesReady && _g8lChunks ? _g8lChunks.pick(gl, modelView, projection, !warm) : null;\n\tif (!warm && !seen?.ahead) {\n\t\treturn false;\n\t}\n\n\tconst main = _program; // 沒有要淡化時用不會丟點的那一份（C8）\n\tif (OccluderFade.opaqueMode() === OccluderFade.MODE.OFF) {\n\t\t_program = g8lPlainOf(gl, main) ?? main;\n\t}\n\tbind(gl, modelView, projection, fog, light);\n\tgl.disable(gl.BLEND);\n\tOccluderFade.renderOpaque(gl, _program.uniform, () => drawMeshes(gl, seen, warm ? 0 : 1));\n\tgl.enable(gl.BLEND);\n\tunbind(gl);\n\t_program = main;\n\t_g8lAhead = !warm;\n\t_g8lWarm = true;\n\treturn true;\n}\n\n/**\n * Clean textures/buffer from memory'],
  [/\trenderFaded: renderFaded,/, '\trenderFaded: renderFaded,\n\tg8lSolids: g8lSolids,\n\tg8lPlain: gl => g8lPlainOf(gl, _program),\n\tg8lCold: (gl, modelView, projection) => !_g8lWarm && _batchesReady && _g8lChunks?.pick(gl, modelView, projection).batches.length > 0,'],
  [/OccluderFade\.renderOpaque\(gl, _program\.uniform, \(\) => drawMeshes\(gl\)\);/, 'if (_batchesReady) {\n\t\t_g8lStacks?.step(_objects);\n\t}\n\tconst g8lPart = _g8lAhead ? 2 : 0;\n\tconst g8lSeen = _g8lChunks?.pick(gl, modelView, projection, _g8lAhead);\n\t_g8lAhead = false;\n\tlet g8lSight = null; // 遮擋詢問：眼睛到主角那條線旁邊的幾段（問之前先算；一段都沒有就不問顯示卡，odin-occluder-ask.mjs）\n\tconst g8lNear = () => (g8lSight ??= _g8lChunks.near(gl, modelView, G8lCamera.focus));\n\tOccluderFade.renderOpaque(gl, _program.uniform, () => drawMeshes(gl, g8lSeen, g8lPart));'],
  [/\(\) => drawMeshes\(gl\), OccluderFade\.QUERY\.MODELS\);/, '() => drawMeshes(gl, _g8lChunks && g8lNear()), OccluderFade.QUERY.MODELS, _g8lChunks && (() => g8lNear().batches.length > 0));'],
  [/OccluderFade\.renderBlend\(gl, _program\.uniform, \(\) => drawMeshes\(gl\)\);/, 'OccluderFade.renderBlend(gl, _program.uniform, () => drawMeshes(gl, _g8lChunks?.pick(gl, modelView, projection)));'],
  [/gl\.drawArrays\(gl\.TRIANGLES, _batches\[i\]\.vertOffset, _batches\[i\]\.vertCount\);/, 'gl.drawElements(gl.TRIANGLES, _batches[i].vertCount, gl.UNSIGNED_INT, _batches[i].vertOffset * 4);'],
  [/gl\.drawArrays\(gl\.TRIANGLES, _objects\[i\]\.vertOffset, _objects\[i\]\.vertCount\);/, 'gl.drawElements(gl.TRIANGLES, _objects[i].vertCount, gl.UNSIGNED_INT, _objects[i].vertOffset * 4);'],
  [/gl\.enableVertexAttribArray\(attribute\.aAlpha\);/, 'gl.enableVertexAttribArray(attribute.aAlpha);\n\tgl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, _g8lIndex);'],
  [/gl\.deleteBuffer\(_buffer\);\n\t\t_buffer = null;/, 'gl.deleteBuffer(_buffer);\n\t\tgl.deleteBuffer(_g8lIndex);\n\t\tgl.deleteVertexArray(_g8lVao);\n\t\t_g8lChunks?.free(gl);\n\t\t_g8lStacks?.free();\n\t\t_buffer = _g8lIndex = _g8lChunks = _g8lStacks = _g8lVao = null;'],
]);
export const modelFill = code => `${chunksImport}import { createStacks as g8lCreateStacks } from '../../../../odin-map-stacks.mjs';\nimport { takeTextures as g8lTakeTextures } from '../../../../odin-map-textures.mjs';\nimport G8lCamera from '../Camera.js';\nconst g8lTexture = b => (_objects[b].complete ? _objects[b].texture : null);\n${swapped('Renderer/Map/Models.js', MODEL_SWAPS, code)}`;
export const modelUpload = swapPlugin('g8l-models', 'Renderer/Map/Models.js', modelFill);
const FLOOR_FS = `vec3 axis = normalize(uOccluderFadeFocus - uOccluderFadeEye), rel = worldPos - uOccluderFadeFocus, up = vec3(0.0, -1.0, 0.0) + axis * axis.y;
	float above = dot(rel, up) / max(length(up), 0.01);
	float level = smoothstep(0.5, 0.7, abs(normalize(cross(dFdx(worldPos), dFdy(worldPos))).y));
	float under = max(level * max((1.0 - smoothstep(-0.6, -0.3, above)) * smoothstep(-6.0, -5.0, rel.y), smoothstep(-0.4, -0.2, rel.y)), smoothstep(-0.2, 0.0, rel.y));
	return (g8lOwn < -0.5 ? radial * along * (1.0 - under) : g8lOwn) * uOccluderFadeStrength;`.replaceAll('\n', '\\n').replaceAll('\t', '\\t');
// FPS-8 第二段：模型著色器從貼圖疊裡讀（odin-map-stacks.mjs）。畫面增強的注入錨點（odin-gfx-glsl.mjs injectModels、injectModelsVs）都沒動
export const MODEL_GLSL_SWAPS = Object.freeze({
  'Renderer/Effects/Shaders/GLSL/Models.vs.raw.js': [[/out float vAlpha;/, 'out float vAlpha; out vec2 vG8lTex; uniform highp sampler2D uG8lTable; ' + WHOLE_VS], [/vAlpha          = aAlpha;/, STACK_VS]],
  'Renderer/Effects/Shaders/GLSL/Models.fs.raw.js': [[/uniform sampler2D uDiffuse;/, `uniform sampler2D uDiffuse; ${STACK_FS} ${STACK_CUT_FS}`], [/texture\( uDiffuse,  vTextureCoord\.st \)/, 'g8lCut(g8lTexture(vTextureCoord.st))'], [/if \(!occluderFade\(/, 'g8lSmall(vG8lTex.y);\\n\\tif (!occluderFade(']],
  'Renderer/Map/AnimatedModels.fs.raw.js': [[/uniform sampler2D uDiffuse;/, `uniform sampler2D uDiffuse; ${CUT_FS}`], [/texture\(uDiffuse, vTextureCoord\.st\)/, 'g8lCut(texture(uDiffuse, vTextureCoord.st))']],
  // 遮蔽淡化不淡腳下的面（使用者 12/26 回報：站在艾爾貝塔的船上，甲板透出海）：原廠問「有沒有擋到」時避開地板（模式 4），真的淡化時沒有，繩索一擋，半徑 5 格內的甲板跟著淡。
  // 畫面上落在焦點（平常是腳底）以下的東西不可能遮到人：朝上的面（甲板、橋、樓梯、二樓地板）和焦點差不多高、或在「眼睛到焦點」那條線以下 0.5 格（鞋子畫在腳底點下面一點）就不淡（高出 5～6 格以上是樹冠、屋頂，照原廠淡；艾爾貝塔的船緣高 4 格），比焦點低的不論朝哪都不淡。牆、樹、線以上的屋頂照原廠淡。
  'Renderer/Effects/Shaders/GLSL/OccluderFade.glsl.raw.js': [[/return radial \* along \* uOccluderFadeStrength;/, FLOOR_FS],
    // 小東西整個一起淡（odin-map-stacks.mjs WHOLE_VS）：答案在頂點那一端算好；別的東西 g8lOwn 是 -1，一點都沒變。原廠問「有沒有擋到」時，蓋不到主角的腰的小東西也不算
    [/const float OCCLUDER_FADE_END = 0\.5;/, `const float OCCLUDER_FADE_END = 0.5; ${WHOLE_FS}`], [/return c\.x < uOccluderFadeRadius && c\.y < -0\.5;/, 'return c.x < uOccluderFadeRadius && c.y < -0.5 && (g8lOwn < -0.5 || g8lOwn > 0.01);']],
});
export const modelGlslFill = (file, code) => swapped(file, MODEL_GLSL_SWAPS[file], code);
export const modelShaders = { name: 'g8l-model-glsl', transform(code, id) {
  const file = Object.keys(MODEL_GLSL_SWAPS).find(f => id.replaceAll('\\', '/').endsWith(`/vendor/rbl/${f}`));
  return file ? modelGlslFill(file, code) : null;
} };
// FPS-8：會動的模型與水面也照鏡頭挑。會動的在收下模型時切（主執行緒才有整段動畫的關鍵格）；水面和地面一起在背景切，跟著那一包來，經 MapRenderer 交給 Water.init。
// 水面都在鏡頭外時整段略過，只留它會改到的兩個狀態，後面畫的東西照舊。
export const CHUNK_SWAPS = Object.freeze({
  'Renderer/Map/AnimatedModels.js': [`import { createChunks as g8lCreateChunks, cutAnimated as g8lCutAnimated } from '../../../../odin-map-chunks.mjs';\nimport { takeMoving as g8lTakeMoving } from '../../../../odin-map-textures.mjs';\nimport G8lCamera from '../Camera.js';\n`, [
    [/\t\/\/ Upload static geometry buffer once with gl\.STATIC_DRAW\n/, '\tanimModel.g8lChunks = g8lCreateChunks(g8lCutAnimated(animModel, Object.values(textureGroups)));\n\tanimModel.g8lTexture = b => animModel.textureObjects[meshInfos[b].textureIdx];\n\n\t// Upload static geometry buffer once with gl.STATIC_DRAW\n'],
    // 場景貼圖包：包裡有的直接上傳，沒有的照舊抓；用包的那座去背一刀切（同 Models.js，理由見 odin-map-textures.mjs CUT_FS）
    [/\t\tloadTexture\(gl, animModel, texturePath, t\);\n/, '\t\tif (g8lOwn[t]) {\n\t\t\tanimModel.textureObjects[t] = g8lOwn[t];\n\t\t\tcontinue;\n\t\t}\n\t\tloadTexture(gl, animModel, texturePath, t);\n'],
    [/\t\tuFogUse: gl\.getUniformLocation/, "\t\tuG8lCut: gl.getUniformLocation(_program, 'uG8lCut'),\n\t\tuFogUse: gl.getUniformLocation"],
    [/\t\/\/ Load textures\n/, '\tconst g8lOwn = g8lTakeMoving(gl, modelData);\n\tanimModel.g8lCut = g8lOwn.g8lCut;\n\t// Load textures\n'],
    [/if \(!_program\) \{(?=\n\t\tinit\(gl\);\n\t\}\n\n\t\/\/ Deserialize)/, 'if (!_program || _program.g8lStale?.()) { // 同 Ground.js'],
    [/function drawModels\(gl\) \{/, 'function drawModels(gl, g8lPick) {'],
    // 審查第 21 條：原廠每個動畫刻（每秒 26 次）把每一座的矩陣全部重算、整張重傳（普隆德拉 1,838 個、118 KB），看不看得到都一樣。改成先記下是哪個時間點，真的要畫（或詢問）到它才算；算的是同一個時間點，畫面一模一樣
    [/\tmodel\.lastFrame = frame;\n/, '\tmodel.lastFrame = frame;\n\tmodel.g8lDue = true;\n\tif (force) {\n\t\tg8lPose(gl, model);\n\t}\n}\n\nfunction g8lPose(gl, model) {\n\tif (!model.g8lDue) {\n\t\treturn;\n\t}\n\n\tmodel.g8lDue = false;\n\tconst frame = model.lastFrame;\n'],
    [/\t\tif \(!model\.buffer \|\| model\.meshInfos\.length === 0\) \{\n\t\t\tcontinue;\n\t\t\}\n/, '\t\tif (!model.buffer || model.meshInfos.length === 0) {\n\t\t\tcontinue;\n\t\t}\n\n\t\tconst g8lSeen = model.g8lChunks && g8lPick(model.g8lChunks);\n\t\tif (g8lSeen && !g8lSeen.batches.length) {\n\t\t\tcontinue;\n\t\t}\n\t\tg8lPose(gl, model);\n'],
    [/gl\.bindVertexArray\(model\.vao\);/, 'gl.uniform1f(_program.uniform.uG8lCut, model.g8lCut);\n\t\tgl.bindVertexArray(model.vao);\n\n\t\tif (g8lSeen) {\n\t\t\tmodel.g8lChunks.draw(gl, g8lSeen, model.g8lTexture);\n\t\t\tcontinue;\n\t\t}'],
    [/OccluderFade\.renderOpaque\(gl, _program\.uniform, \(\) => drawModels\(gl\)\);/, 'const g8lPick = chunks => chunks.pick(gl, modelView, projection);\n\tOccluderFade.renderOpaque(gl, _program.uniform, () => drawModels(gl, g8lPick));'],
    [/\(\) => drawModels\(gl\), OccluderFade\.QUERY\.ANIMATED\);/, '() => drawModels(gl, chunks => chunks.near(gl, modelView, G8lCamera.focus)), OccluderFade.QUERY.ANIMATED, () => _animatedModels.some(m => m.buffer && (!m.g8lChunks || m.g8lChunks.near(gl, modelView, G8lCamera.focus).batches.length > 0)));'],
    [/OccluderFade\.renderBlend\(gl, _program\.uniform, \(\) => drawModels\(gl\)\);/, 'OccluderFade.renderBlend(gl, _program.uniform, () => drawModels(gl, chunks => chunks.pick(gl, modelView, projection)));'],
    [/\t\tif \(model\.vao\) \{\n/, '\t\tmodel.g8lChunks?.free(gl);\n\t\tif (model.vao) {\n'],
  ]],
  // 原廠的水面 32 張小圖：背景那一端拿到壓縮好的一疊（odin-map-textures.mjs packedWater）就各傳自己那一層，沒有就照舊
  'Renderer/Map/Water.js': [`${chunksImport}import { putSheet as g8lPutSheet } from '../../../../odin-map-textures.mjs';\n`, [
    [/\tfunction onTextureLoaded\(texture, index\) \{\n\t\t_textures\[index\] = texture;\n\t\}\n\n\t\/\/ Bind water textures\n\tfor \(let i = 0; i < 32; \+\+i\) \{\n\t\tWebGL\.texture\(gl, water\.images\[i\], onTextureLoaded, i\);\n\t\}\n/, '\tif (!water.images.later) {\n\t\tg8lFill(gl, water.images);\n\t}\n\twater.images = null; // 傳完不留\n'],
    // later：海面接手的圖先不傳，要退回時才補（odin-sea.mjs lacking）；g8lFull：32 張都到了
    [/export default \{\n/, '/** G8L: the 32 pictures, from the pack or one by one */\nfunction g8lFill(gl, images) {\n\tfor (let i = 0; i < 32; ++i) {\n\t\tif (images.sheets) {\n\t\t\t_textures[i] = g8lPutSheet(gl, images, 0, i);\n\t\t} else {\n\t\t\tWebGL.texture(gl, images[i], (texture, index) => (_textures[index] = texture), i);\n\t\t}\n\t}\n}\n\nfunction g8lFull() {\n\tfor (let i = 0; i < 32; ++i) {\n\t\tif (!_textures[i]) {\n\t\t\treturn false;\n\t\t}\n\t}\n\treturn true;\n}\n\n/** G8L: the picture of this frame, for the sea beyond the map (odin-sky.mjs FAR); the alpha as Water.fs multiplies it */\nfunction g8lSheet(tick) {\n\treturn _vertCount ? { texture: _textures[((tick / (1000 / 60) / _animSpeed) % 32) | 0], opacity: _waterOpacity * _waterOpacity, wave: [_waveHeight, _wavePitch, (((tick / (1000 / 60)) * _waveSpeed) % 360) - 180] } : null;\n}\n\nexport default {\n\tg8lSheet: g8lSheet,\n\tg8lFill: g8lFill,\n\tg8lFull: g8lFull,\n'],
    [/let _buffer = null;/, 'let _buffer = null, _g8lChunks = null;'],
    [/gl\.bufferData\(gl\.ARRAY_BUFFER, water\.mesh, gl\.STATIC_DRAW\);/, 'gl.bufferData(gl.ARRAY_BUFFER, water.mesh, gl.STATIC_DRAW);\n\t_g8lChunks = g8lCreateChunks(water.g8lChunks);\n\twater.g8lChunks = null;'],
    [/\t\/\/ If no water, don't need to process\.\n\tif \(!_vertCount\) \{\n\t\treturn;\n\t\}\n/, "\t// If no water, don't need to process.\n\tif (!_vertCount) {\n\t\treturn;\n\t}\n\n\tconst g8lSeen = _g8lChunks?.pick(gl, modelView, projection);\n\tif (g8lSeen && !g8lSeen.batches.length) {\n\t\tgl.activeTexture(gl.TEXTURE0);\n\t\tgl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);\n\t\treturn;\n\t}\n"],
    [/gl\.drawArrays\(gl\.TRIANGLES, 0, _vertCount\);/, 'if (g8lSeen) {\n\t\t\t_g8lChunks.draw(gl, g8lSeen);\n\t\t} else {\n\t\t\tgl.drawArrays(gl.TRIANGLES, 0, _vertCount);\n\t\t}'],
    [/gl\.deleteBuffer\(_buffer\);\n\t\t_buffer = null;/, 'gl.deleteBuffer(_buffer);\n\t\t_g8lChunks?.free(gl);\n\t\t_buffer = _g8lChunks = null;'],
  ]],
  // FPS-9：遮蔽淡化這一格的強度要在房子之前算好（房子現在可能在地面之前就畫）
  'Renderer/MapRenderer.js': ['', [[/this\.water\.mesh = data\.waterMesh;/, 'this.water.mesh = data.waterMesh;\n\tthis.water.g8lChunks = data.waterChunks;'],
    [/\t\tOccluderFade\.beginFrame\(gl, modelView, tick\);\n/, ''], [/\t\t\/\/ Render Ground\n/, '\t\tOccluderFade.beginFrame(gl, modelView, tick);\n\n\t\t// Render Ground\n']]],
});
export const chunkFill = (file, code) => CHUNK_SWAPS[file][0] + swapped(file, CHUNK_SWAPS[file][1], code);
export const mapChunks = { name: 'g8l-map-chunks', transform(code, id) {
  const file = Object.keys(CHUNK_SWAPS).find(f => id.replaceAll('\\', '/').endsWith(`/vendor/rbl/${f}`));
  return file ? chunkFill(file, code) : null;
} };
// phone-std 8d：角色圖集先小後大。索引圖集原本一開始就配 2 層（SpriteAtlas.js:332，2048²×2＝8.4 MB）、彩色圖集 1 層（:333，1024²×4 B＝4.2 MB）；
// 改成索引 1 層、彩色等到真的有彩色幀要放才配；滿了一次加一層（原廠是加倍，要第 3 層就配到 4 層），舊層照原廠在 GPU 內搬過去。
export const SPRITE_ATLAS_SWAPS = Object.freeze([
  [/this\.allocate\(Math\.min\(layers, this\.maxLayers\)\);\n\t\}/, 'this.g8lLater = layers === 0; // 還沒有東西：先放 1×1 佔位，第一張要進來才配（nextLayer）\n\t\tthis.allocate(Math.min(layers || 1, this.maxLayers));\n\t}'],
  [/gl\.texStorage3D\(gl\.TEXTURE_2D_ARRAY, 1, this\.rgba \? gl\.RGBA8 : gl\.R8, this\.size, this\.size, layers\);/, 'const g8lSize = this.g8lLater ? 1 : this.size;\n\t\tgl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, this.rgba ? gl.RGBA8 : gl.R8, g8lSize, g8lSize, layers);'],
  [/\tnextLayer\(\) \{\n/, '\tnextLayer() {\n\t\tif (this.g8lLater) {\n\t\t\tthis.g8lLater = false;\n\t\t\tthis.gl.deleteTexture(this.texture);\n\t\t\tthis.texture = null;\n\t\t\tthis.capacity = 0;\n\t\t\tthis.allocate(1);\n\t\t}\n'],
  [/this\.allocate\(Math\.min\(this\.capacity \* 2, this\.maxLayers\)\);/, 'this.allocate(this.capacity + 1);'],
  [/_index = new ArrayAtlas\(gl, false, 2048, 2, 16\);/, '_index = new ArrayAtlas(gl, false, 2048, 1, 16);'],
  [/_rgba = new ArrayAtlas\(gl, true, 1024, 1, 16\);/, '_rgba = new ArrayAtlas(gl, true, 1024, 0, 16);'],
  // 12/25 會走動的人一直換圖：站著的和走動的混在同一層，一層要整層沒人用才收得回，走一圈世界樹會長到 16 層（64 MB，真的在用的只有 16 MB）。
  // 舞台放掉一位的圖之後叫一次（兩格之間）：沒有空層、又有一層用不到四成，就把那一層的檔收回來，下次畫到再放（同原廠第一次畫到時），空出來的那層接著用
  [/let _paletteNext = 0;\n/, 'let _paletteNext = 0;\nconst g8lFiles = new Set();\n'],
  [/\tspr\._atlasRelease = \(\) => \{\n/, '\tg8lFiles.add(spr);\n\tspr._atlasRelease = () => {\n\t\tg8lFiles.delete(spr);\n'],
  [/\tstatic recyclePalettes\(\) \{\n/, `\tstatic g8lTidy() {
\t\tif (!_index || _index.use.includes(0)) {
\t\t\treturn;
\t\t}
\t\tconst area = _index.use.map(() => 0), files = area.map(() => new Set());
\t\tfor (const spr of g8lFiles) {
\t\t\tfor (const { _atlas: a, width, height } of spr.frames) {
\t\t\t\tif (a && !a.rgba) {
\t\t\t\t\tarea[a.layer] += width * height;
\t\t\t\t\tfiles[a.layer].add(spr);
\t\t\t\t}
\t\t\t}
\t\t}
\t\tarea[_index.layer] = Infinity;
\t\tconst low = area.indexOf(Math.min(...area));
\t\tif (area[low] < _index.size * _index.size * 0.4) {
\t\t\tfor (const spr of files[low]) {
\t\t\t\tspr._atlasRelease();
\t\t\t}
\t\t}
\t}

\tstatic recyclePalettes() {
`],
]);
export const spriteAtlasFill = code => swapped('Renderer/SpriteAtlas.js', SPRITE_ATLAS_SWAPS, code);
export const spriteAtlas = swapPlugin('g8l-sprite-atlas', 'Renderer/SpriteAtlas.js', spriteAtlasFill);
// G8L-211 R2（12/24 改做法，g211-fps-main）：iOS Safari 沒有 requestIdleCallback。原廠 MemoryManager.clean 先記「正在清」再叫它（MemoryManager.js:137-141），一丟錯那個記號就
// 留著，之後什麼都不再釋放。以前是舞台每格在 globalThis 上借一個、用完 delete：★在 WebKit（iPhone Safari 的引擎，27.2 實測）每格在全域物件上加了又刪，整個舞台的程式就慢 4～5 倍
// （單獨驗：讀 Math 的迴圈慢 4～15 倍；只改值、不加不刪就沒事）。Chrome 沒有這條路，所以電腦量不到。改成原廠那兩個呼叫自己帶備援，全域物件一下都不碰：
// 沒有就用原廠同一個呼叫的備援 timeout（Network/NetworkManager.js:92-97），期限給 1 毫秒讓那一小批做得完（:146 timeRemaining 0 就停，:144 一批最多 5 個）。
// 頁面自己的閒置判斷（app.js、odin-eye.js）照舊看不到它。
export const IDLE_CLEAN_SWAPS = Object.freeze([
  [/requestIdleCallback\(function cleanChunk\(deadline\) \{/, 'g8lIdle(function cleanChunk(deadline) {'],
  [/requestIdleCallback\(cleanChunk\);/, 'g8lIdle(cleanChunk);'],
  // g211-fps-main（12/24）：最近放過的 .str 特效留著（貼圖加起來最多 4 MB），不是 30 秒沒放就丟：odin-rbl-uploads.mjs keptEffects
  [/\t\tconst tick = now - _rememberTime;\n/, '\t\tconst tick = now - _rememberTime;\n\t\tconst g8lKept = g8lKeptEffects(_memory, tick);\n'],
  [/if \(item\.complete && item\.lastTimeUsed < tick\) \{/, 'if (item.complete && item.lastTimeUsed < tick && !g8lKept.has(keys[i])) {'],
]);
export const idleCleanFill = code => `import { keptEffects as g8lKeptEffects } from '../../../odin-rbl-uploads.mjs';\nconst g8lIdle = callback => (globalThis.requestIdleCallback ?? (run => setTimeout(() => run({ didTimeout: true, timeRemaining: () => 1 }), 1)))(callback);\n${swapped('Core/MemoryManager.js', IDLE_CLEAN_SWAPS, code)}`;
export const idleClean = swapPlugin('g8l-idle-clean', 'Core/MemoryManager.js', idleCleanFill);
// 舞台和背景檔要同一份（odin-rbl-worker-loads.mjs pairWorker）：兩邊各寫一個 BUILD，打包完換成背景檔的內容雜湊（下面 pinWorkers）。
const BUILD = 'g8l-worker-build';
export const threadFill = code => `import { pairWorker as g8lPairWorker } from '../../../odin-rbl-worker-loads.mjs';\n${swapped('Core/Thread.js', [
  [/_source\.addEventListener\('message', Thread\.receive, false\);/, `g8lPairWorker(_source, { build: '${BUILD}', base: import.meta.url, receive: Thread.receive, replace: next => (_source = next) });`],
], code)}`;
export const readyFill = code => swapped('Core/ThreadEventHandler.js', [[/postMessage\(\{ type: 'THREAD_READY' \}\);/, `postMessage({ type: 'THREAD_READY', data: '${BUILD}' });`]], code);
export const workerPair = swapPlugin('g8l-worker-pair', 'Core/Thread.js', threadFill);
// G8L-211 g211-fps-main（12/24）：特效圖在背景檔就解好了（odin-rbl-worker-loads.mjs effectPictures）。.bmp 收到的不是網址就直接存起來，不再請瀏覽器解碼、壓成 PNG 文字；.str 裡同一張圖共用一張貼圖（odin-rbl-textures.mjs g8lShared）。vendor 檔不動。
export const EFFECT_PICTURE_SWAPS = Object.freeze([
  [/\t\t\tcase 'bmp':\n/, "\t\t\tcase 'bmp':\n\t\t\t\tif (typeof data !== 'string') {\n\t\t\t\t\tMemory.set(input.filename, data, error);\n\t\t\t\t\treturn;\n\t\t\t\t}\n"],
  [/WebGL\.texture\(gl, loadedUrl, function \(loadedTexture\) \{/, 'WebGL.g8lShared(gl, loadedUrl, function (loadedTexture) {'],
]);
export const effectPictureFill = code => swapped('Core/Client.js', EFFECT_PICTURE_SWAPS, code);
export const effectPicture = swapPlugin('g8l-effect-picture', 'Core/Client.js', effectPictureFill);
// G8L-211 當機修正（g211-fps-actors 12/24）：原廠有幾處，一個事件就會丟錯；事件是從我們的舞台餵進去的，丟錯整個舞台退出，玩家看到「地圖準備中」。
//   用真的打包檔把每一種事件 × 誰在誰不在 × 全部技能編號餵過一遍找出來的（守著的測試：test-g211-odin-event-crash.mjs）。每一處只補那一個字，其餘照原廠；vendor 檔不動。
export const CRASH_SWAPS = Object.freeze({
  'Engine/MapEngine/Entity.js': [
    [/\t\tif \(srcEntity\.falcon\) \{\n/, '\t\tif (srcEntity.falcon && dstEntity) {\n'], // 帶獵鷹的人放閃電衝擊、獵鷹突擊，對象不在畫面裡（剛死、隱身、在視野外）：只略過飛撲那一段。上游後來加了同一個保護，照搬
    [/\t\tif \(srcEntity\.wug\) \{\n/, '\t\tif (srcEntity.wug && dstEntity) {\n'], // 帶狼的人放狼襲、狼咬，同上
    [/if \(srcEntity && dstEntity && pkt\.action != SkillAction\.SPLASH\) \{/, 'if (srcEntity && dstEntity && pkt.action != SkillAction.SPLASH && pkt.SKID != SkillId.WZ_HEAVENDRIVE) {'], // 大地尖刺是地面技：尖刺在施放那一格長一次（Skill.js onSkillToGround）。打中每個目標時原廠又叫一次、沒給位置而丟錯，原廠的封包迴圈會接住，所以玩家本來就只看得到一次；不攔的話 30 隻怪會多長 750 根
    // 狀態：沒帶秒數的封包（0x196）本來就沒有 val，原廠其他地方都先看有沒有，只有這幾個沒看（偽裝、召喚球、隱形力場、影子型態、旋轉刀、氏族）
    ...['RollCounter', 'Camouflage', 'Summon1', 'Summon2', 'Summon3', 'Summon4', 'Summon5', 'Stealthfield', 'Shadowform'].map(k => [new RegExp(`entity\\.${k} = pkt\\.val\\[0\\];`), `entity.${k} = pkt.val ? pkt.val[0] : 0;`]),
    [/case StatusConst\.CLAN_INFO:\n/, 'case StatusConst.CLAN_INFO:\n\t\t\tif (!pkt.val) {\n\t\t\t\tbreak;\n\t\t\t}\n'],
  ],
  'DB/Effects/EffectTable.js': [
    [/\[Params\.Init\.position\[0\] \+ i, Params\.Init\.position\[1\] \+ j\]/, '[Params.Inst.position[0] + i, Params.Inst.position[1] + j]'], // 大地尖刺（142）本身也改成不會丟錯（NPC 特效也可能叫它）：Init.position 是「有給才有」，Inst.position 是 spamEffect 算好的，有給時兩個一樣
    [/\t\t\t\t\t\tParams\.Init\.position\[0\],\n\t\t\t\t\t\tParams\.Init\.position\[1\],\n\t\t\t\t\t\tParams\.Inst\.endTick,/, '\t\t\t\t\t\tParams.Inst.position[0],\n\t\t\t\t\t\tParams.Inst.position[1],\n\t\t\t\t\t\tParams.Inst.endTick,'], // 地面瞄準圈（513），同上
    [/\t\t\t\tconst entity = Params\.Init;\n/, '\t\t\t\tconst entity = Params.Init.ownerEntity;\n'], // 風車突進（ef_rush_windmill）：把參數當成角色用，一放就丟錯；同檔其他 18 處都是讀 ownerEntity
    [/const AbyssEffects = SongEffects\.AbyssEffects;/, 'const AbyssEffects = SongEffects.AbyssEffects();'], // 深淵之中（詩人＋舞孃合奏，284_ground）：Songs.js 只有這一首是函式，其他都是清單；拿函式當清單用，一施放就丟錯。上游後來改成清單
  ],
  'DB/Skills/SkillEffect.js': [
    [/SkillEffect\[SK\.ML_BRANDISH\] = SkillEffect\[SK\.KN_BRANDISH\];/, 'SkillEffect[SK.ML_BRANDISH] = SkillEffect[SK.KN_BRANDISHSPEAR];'], // 傭兵的怒爆槍抄錯名字，抄到不存在的一列：只要有人放就丟錯（上游最新版還是錯的）
  ],
  // 3D 模型的地面技能（陷阱那類）：模型和貼圖是慢慢載的。還沒載好就被收掉（怪剛好踩上去），載好的回呼照樣建緩衝區與貼圖；這時清單裡已經沒有它，沒有人會刪，要等瀏覽器自己回收才還（手機晚還）；貼圖晚到的還會丟一個沒人接的錯。收掉時做記號，之後才到的不建、已經建的貼圖當場刪（原廠 QuadHorn.js、EffectPrim.js 同一種寫法，這支漏了，上游最新版也還沒補）
  'Renderer/Effects/RsmEffect.js': [
    [/\tfree\(gl\) \{\n\t\tconst deletedTextures = new Set\(\);\n/, '\tfree(gl) {\n\t\tthis.g8lGone = true;\n\t\tconst deletedTextures = new Set();\n'],
    [/\t\t\tfunction loadNextTexture\(\) \{\n/, '\t\t\tfunction loadNextTexture() {\n\t\t\t\tif (self.g8lGone) return;\n'],
    [/\t\tWebGL\.texture\(gl, info\.textureData, function \(texture\) \{\n/, '\t\tWebGL.texture(gl, info.textureData, function (texture) {\n\t\t\tif (self.g8lGone) {\n\t\t\t\tgl.deleteTexture(texture);\n\t\t\t\treturn;\n\t\t\t}\n'],
  ],
});
export const crashFill = (file, code) => swapped(file, CRASH_SWAPS[file], code);
export const crashGuard = { name: 'g8l-crash-guard', transform(code, id) { const file = Object.keys(CRASH_SWAPS).find(f => id.replaceAll('\\', '/').endsWith(`/vendor/rbl/${f}`)); return file ? crashFill(file, code) : null; } };
// G8L-211 新格式模型（.rsm2）零件散開：每個節點自帶「在整個模型裡的位置」（Model.js:1073 的註解），原廠卻只從主節點往下算，走到帶絕對位置的節點就停（:304），
//   其他節點停在原點：沃夫村的帳篷頂浮在旁邊、樹冠和樹幹分家（428 棵／座，最遠偏 15.6 格）。主節點算完後，其餘這種節點也各自從原點算一次。
//   舊格式節點沒有 absoluteTransform，一行都不會多跑。會動的二代模型走 AnimatedModels.js，不在這裡（目前玩家能去的地圖沒有）。vendor 檔不動。
export const MODEL_PARTS_SWAPS = Object.freeze([
  [/\t\tthis\.main_node\.calcBoundingBox\(matrix\);\n/, '\t\tthis.main_node.calcBoundingBox(matrix);\n\t\tfor (const node of nodes) if (node !== this.main_node && node.absoluteTransform) node.calcBoundingBox(matrix);\n'],
]);
export const modelPartsFill = code => swapped('Loaders/Model.js', MODEL_PARTS_SWAPS, code);
export const modelParts = swapPlugin('g8l-model-parts', 'Loaders/Model.js', modelPartsFill); // 舞台那一半（RsmEffect）；背景檔那一半在 workerLoads
const workerLoads = { name: 'g8l-worker-loads', transform(code, id) {
  const file = id.replaceAll('\\', '/');
  if (file.endsWith('/vendor/rbl/Loaders/Ground.js')) return groundFill(code);
  if (file.endsWith('/vendor/rbl/Loaders/Model.js')) return modelPartsFill(code);
  if (!file.endsWith('/vendor/rbl/Core/ThreadEventHandler.js')) return null;
  // G8L-211 mem-budget B：怪物與 NPC 圖保留索引（indexedLooks）；M08：地圖資料移轉不複製（transferOwned）；M44：怪物與 NPC 圖裁掉多餘空白（trimLooks）；camera-polish：刀光越暗越透明（softTrails）、記下純黑地磚（markVoid）；g211-fps-main：特效圖先解好（effectPictures）；FPS-8：地面與模型切塊（cutPosted）；同款居民各染各的（splitLooks）
  return `import G8lMapLoader from '../Loaders/MapLoader.js';\nimport G8lTarga from '../Loaders/Targa.js';\nimport G8lFileManager from './FileManager.js';\nimport { oneLoadAtATime, indexedLooks, transferOwned, trimLooks, softTrails, markVoid, effectPictures } from '../../../odin-rbl-worker-loads.mjs';\nimport { FLIGHTS_ON } from '../../../odin-ship-on.mjs';\nimport { bareShips } from '../../../odin-ship-bare.mjs';\nimport { splitLooks } from '../../../odin-town-dye.mjs';\nimport { cutPosted, smallThings } from '../../../odin-map-chunks.mjs';\nimport G8lModel from '../Loaders/Model.js';\nimport { reliefs } from '../../../odin-relief-bake.mjs';\nimport { packedTextures, packedWater } from '../../../odin-map-textures.mjs';\noneLoadAtATime(G8lMapLoader);\nsmallThings(G8lModel, G8lMapLoader);\npackedWater(self, G8lMapLoader);\npackedTextures(self, G8lMapLoader);\nindexedLooks(G8lFileManager);\nsplitLooks(G8lFileManager);\ntrimLooks(G8lFileManager);\nsoftTrails(G8lFileManager);\nmarkVoid(G8lMapLoader);\nbareShips(G8lMapLoader, FLIGHTS_ON);\neffectPictures(G8lFileManager, G8lTarga);\ntransferOwned(self, cutPosted);\n${readyFill(code)}\nreliefs(self); // 角色受光的方向圖\n`;
} };

// G8L-211 記憶體第三批 5：EntityComposer.end 每個實體各建一張合成畫布（EntityComposer.js:187-191），GL 路徑上傳後只剩貼圖在用
// （命中走 useEntry 的貼圖；renderCanvas 只在 2D 才畫那張畫布，而 GL 才會進 end）。GL 條目共用一張暫存畫布；沒有 gl 時照原廠各建。vendor 檔不動。
export const composerCanvas = { name: 'g8l-composer-canvas', transform(code, id) {
  if (!id.replaceAll('\\', '/').endsWith('/vendor/rbl/Renderer/Entity/EntityComposer.js')) return null;
  const anchor = "canvas: document.createElement('canvas'),";
  if (code.split(anchor).length !== 2) throw new Error('EntityComposer.js: composite canvas anchor moved');
  return `let g8lComposeCanvas = null;\n${code.replace(anchor, "canvas: gl ? (g8lComposeCanvas ??= document.createElement('canvas')) : document.createElement('canvas'),")}`;
} };
// G8L-211 g211-fps-main、g211-fps-actors（12/24）：玩家換動作時在陣列裡疊好上傳，不碰 2D 畫布，理由與做法在 odin-rbl-uploads.mjs stackLayers；只有沒帶調色盤的照原廠用畫布疊。接在 composerCanvas 後面。vendor 檔不動。
export const COMPOSER_STACK_SWAPS = Object.freeze([
  [/\t\tif \(entry\.canvas\.width !== width \|\| entry\.canvas\.height !== height\) \{/, '\t\tconst g8lPixels = gl && g8lStackLayers(key, work.layers, minX, minY, width, height);\n\t\tif (!g8lPixels && (entry.canvas.width !== width || entry.canvas.height !== height)) {'],
  [/\t\tentry\.ctx\.clearRect\(0, 0, width, height\);\n\t\tfor \(const layer of work\.layers\) \{/, '\t\tif (!g8lPixels) entry.ctx.clearRect(0, 0, width, height);\n\t\tfor (const layer of g8lPixels ? [] : work.layers) {'],
  [/\t\t\tgl\.texImage2D\(gl\.TEXTURE_2D, 0, gl\.RGBA, gl\.RGBA, gl\.UNSIGNED_BYTE, entry\.canvas\);/, '\t\t\tif (g8lPixels) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, g8lPixels);\n\t\t\telse gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, entry.canvas);'],
  // 換動作時兩張輪流，不改這一格已經畫過的那張：人物影子一開格就先用上一格疊好的那張畫剪影（odin-actor-shadow.mjs paint），場景畫到一半再改同一張，iPhone 的 ANGLE Metal
  // 只好把場景那一趟切斷，整張顏色和深度存出去再讀回來（TextureMtl.mm GetBlitCommandEncoderForResources）。以前 24 人混戰每格切斷 0.9 次、只有主角 0.3 次。每個玩家多一張約 35 KB，和原本那張一起放掉。
  [/\t\t\} else \{\n\t\t\tentry\.lastUsed = now;\n\t\t\}/, '\t\t} else {\n\t\t\tentry.lastUsed = now;\n\t\t\tif (gl && g8lTurns.on) [entry.texture, entry.g8lOther] = [entry.g8lOther ?? gl.createTexture(), entry.texture];\n\t\t}'],
  [/\t\tctx\.deleteTexture\(entry\.texture\);/, '\t\tctx.deleteTexture(entry.texture);\n\t\tif (entry.g8lOther) ctx.deleteTexture(entry.g8lOther);'],
  [/for \(const cached of cache\.values\(\)\) cacheGL\.deleteTexture\(cached\.texture\);/, 'for (const cached of cache.values()) for (const t of [cached.texture, cached.g8lOther]) if (t) cacheGL.deleteTexture(t);'],
]);
export const composerStackFill = code => `import { stackLayers as g8lStackLayers, TURNS as g8lTurns } from '../../../../odin-rbl-uploads.mjs';\n${swapped('Renderer/Entity/EntityComposer.js', COMPOSER_STACK_SWAPS, code)}`;
export const composerStack = swapPlugin('g8l-composer-stack', 'Renderer/Entity/EntityComposer.js', composerStackFill);
// G8L-211 記憶體第三批 6：Damage.init 兩色各六張訊息畫布上傳成貼圖後（Damage.js:195-255），讀者只讀 .canvas.width／height（:383-428）。
// 上傳後只留寬高，畫布放掉；數字幀（skinData.numbers，:437、:460 仍取用）不動。vendor 檔不動。
export const damageMsgCanvas = { name: 'g8l-damage-msg-canvas', transform(code, id) {
  if (!id.replaceAll('\\', '/').endsWith('/vendor/rbl/Renderer/Effects/Damage.js')) return null;
  const anchor = /canvas: canvas\n/g;
  if (code.match(anchor)?.length !== 2) throw new Error('Damage.js: msg canvas anchor moved');
  return code.replace(anchor, 'canvas: { width: canvas.width, height: canvas.height }\n');
} };

// G8L-211 M43：換 WebGL 環境（odin-rbl-context.mjs watchContext）後單畫路徑（傷害數字、雲、2D 技能特效、天氣…）畫不出來：RenderCanvas3D 只在值變了
// 才上傳 uniform（SpriteRenderer.js:64、:83、:105、:119 的 _shadow／_angle／_depth／_usepal），新環境的 program 這些 uniform 都是 0，快取卻以為設好了
// （旋轉矩陣全 0，四邊形縮成一點）。照 SpriteBatch.contextRestored（SpriteBatch.js:308）加一個 contextRestored：清掉快取，下一張照原廠重設。vendor 檔不動。
export const spriteRestore = { name: 'g8l-sprite-restore', transform(code, id) {
  if (!id.replaceAll('\\', '/').endsWith('/vendor/rbl/Renderer/SpriteRenderer.js')) return null;
  const anchor = /\n\tstatic init\(gl\) \{/g;
  if (code.match(anchor)?.length !== 1) throw new Error('SpriteRenderer.js: init anchor moved');
  return code.replace(anchor, '\n\tstatic contextRestored() {\n\t\t_shadow = _angle = _depth = _usepal = null;\n\t}\n\tstatic init(gl) {');
} };

// G8L-211 中毒的紫色畫面（PoisonEffect.js:16-19）每格問顯示晶片「那張 1×1 白圖還在嗎」（isTexture，主程式停下來等它回話）。那張圖是這個檔自己的、沒有別人會刪，
// 只有換新繪圖環境時才不算數：改成有就直接用，換新環境時由 odin-rbl-context.mjs 叫 contextRestored 丟掉、下一格重建（同上面 SpriteRenderer 的做法）。
export const POISON_SWAPS = Object.freeze([
  [/ && gl\.isTexture\(_filterFrame\.texture\)/, ''],
  [/\n\tstatic setActive\(bool\) \{/, '\n\tstatic contextRestored() {\n\t\t_filterFrame = null;\n\t}\n\n\tstatic setActive(bool) {'],
]);
export const poisonKeepFill = code => swapped('Renderer/Effects/PoisonEffect.js', POISON_SWAPS, code);
export const poisonKeep = swapPlugin('g8l-poison-keep', 'Renderer/Effects/PoisonEffect.js', poisonKeepFill);

// G8L-211 M44：怪物與 NPC 的幀裁掉補到 2 的次方的空白（odin-rbl-worker-loads.mjs trimFrame）。EntityRender 拿幀尺寸算「不是四邊形本身」的地方改用原本的
// 2 的次方尺寸（g211PotWidth／g211PotHeight），結果和原本相同：施法光暈的放大比例（EntityRender.js:549-550）、bodyHeight（:1112，名牌／表情高度）；
// 合成畫布（玩家，EntityComposer）與 2D 路徑依幀尺寸排版，給它們補回原樣的幀（potView）。vendor 檔不動。
export const ENTITY_POT_SWAPS = Object.freeze([
  [/Math\.abs\(frame\.width \* oldX \* files\.size \|\| 1\)/, 'Math.abs((frame.g211PotWidth ?? frame.width) * oldX * files.size || 1)'],
  [/Math\.abs\(frame\.height \* oldY \* files\.size \|\| 1\)/, 'Math.abs((frame.g211PotHeight ?? frame.height) * oldY * files.size || 1)'],
  [/const frame = spr\.frames\[index\];(\s*)let width = frame\.width;/, 'const frame = g8lPotView(spr.frames[index], EntityComposer.active || SpriteRenderer.is2D);$1let width = frame.width;'],
  [/this\.bodyHeight = height;/, 'this.bodyHeight = frame.g211PotHeight ? frame.g211PotHeight * (layer.scale[1] * size) : height;'],
]);
export function entityPotFill(code) {
  for (const [anchor] of ENTITY_POT_SWAPS) if (code.match(new RegExp(anchor.source, 'g'))?.length !== 1) throw new Error(`EntityRender.js: anchor moved ${anchor}`);
  return `import { potView as g8lPotView } from '../../../../odin-rbl-worker-loads.mjs';\n${ENTITY_POT_SWAPS.reduce((c, [a, b]) => c.replace(a, b), code)}`;
}
export const entityPot = { name: 'g8l-entity-pot', transform(code, id) {
  return id.replaceAll('\\', '/').endsWith('/vendor/rbl/Renderer/Entity/EntityRender.js') ? entityPotFill(code) : null;
} };
// G8L-211 每格白工第 3、4 條（g211-fps-actors）：EntityRender.js render 裡插三個呼叫，做法與原廠對照在 odin-actor-view.mjs。
//   走路、動作一格只推進一次（小視窗、分格先畫過的那一格，主畫面沿用）；畫不到的只走路、推進動作、出聲；頭上沒有字和血條的（和小視窗那一遍）不算那幾個位置。沒裝就是原廠。vendor 檔不動。
export const ACTOR_VIEW_SWAPS = Object.freeze([
  [/this\.animations\.process\(\);/, 'if (g8lFirst(this)) {\n\tthis.animations.process();'],
  [/this\.entitiesWalkProcess\(\); \/\/ falcon\/wug/, 'this.entitiesWalkProcess(); // falcon/wug\n\t}\n\tif (g8lAway(this, modelView, projection, calcAnimation)) return;'],
  [/\trenderGUI\(this, modelView, projection\);/, '\tif (!g8lBare(this, modelView, projection)) renderGUI(this, modelView, projection);'],
]);
export const actorViewFill = code => `import { away as g8lAway, bare as g8lBare, first as g8lFirst } from '../../../../odin-actor-view.mjs';\n${swapped('Renderer/Entity/EntityRender.js', ACTOR_VIEW_SWAPS, code)}`;
export const actorView = swapPlugin('g8l-actor-view', 'Renderer/Entity/EntityRender.js', actorViewFill);
// 看得到的人每格少配物件（g211-fps-actors；照上游 roBrowserLegacy #1649 的做法，GPL-3）：renderElement 每個部位每格都問八次狀態光、配一個暫時函式和一個選項物件去叫 renderSecondBody，
//   沒有光暈也沒有殘影時它一進去就返回。getOpt3 只看 virtue，所以它是 0、特效也沒開光暈殘影的，整段不進（讀本體 _virtue：virtue 是每隻自己帶一份的存取器，iPhone Safari 的引擎讀一次很慢）；有的照原文走。附掛圖那一步沒有東西時也不再配函式。
//   白工第 15 條：EntityManager.render 每格叫兩次，第二次只畫特效類的實體（MapRenderer.js:404）；一個都沒有就不綁程式、不送矩陣與霧、不開關批次。排序照舊每叫一次數一次，先後不變。
//   裝置的時鐘往回撥（自動對時、玩家改時間）時，動作的起點在未來，原廠算出負的張數、拿不到圖就丟錯，那一格後面的都不畫，直到時鐘追上：改成從現在重新起算。
export const ACTOR_LEAN_SWAPS = Object.freeze({
  'Renderer/Entity/EntityRender.js': [
    [/\t\/\/ To avoid look up\n\tconst ACTION = entity\.ACTION;\n/, '\tif (tick < 0) {\n\t\tentity.animation.tick = Date.now();\n\t\ttick = 0;\n\t}\n\n\t// To avoid look up\n\tconst ACTION = entity.ACTION;\n'],
    [/\t\t\/\/ Check if special body effect and enable the correct blend mode\n/, '\t\tif (entity._virtue || entity._enableHalo || entity._enableTrail || entity._fastMoveTrail) {\n'],
    [/\t\t\trenderSecondary\(\);\n\t\t\}\n/, '\t\t\trenderSecondary();\n\t\t}\n\t\t}\n'],
    [/\tSpriteRenderer\.angle = layer\.angle;\n/, "\tSpriteRenderer.angle = this.g8lLean && type !== 'shadow' ? layer.angle + this.g8lLean : layer.angle;\n"], // 亂流時身體歪一下（odin-town-life.mjs perform）；沒設就是原廠
  ],
  'Renderer/Entity/EntityAttachments.js': [[/if \(!this\.list\.some\(/, 'if (!this.list.length || !this.list.some(']],
  'Renderer/EntityManager.js': [[/\t\/\/ Use program\n/, '\tif (renderEffects && !_list.some(e => e.objecttype == e.constructor.TYPE_EFFECT)) {\n\t\treturn;\n\t}\n\n\t// Use program\n']],
  // 一隻怪進場，原廠換三次身體（UpdateBody），每次都把兩張坐騎表 179 筆從頭掃完，看「這個職業是不是其實是坐騎圖」；怪永遠不是。同一支檔本來就有坐騎圖的編號清單，不在裡面就不掃（g211-fps-main 在正式頁取樣抓到）。
  'Renderer/Entity/EntityView.js': ['MountTable', 'AllMountTable'].map(t => [new RegExp(`for \\(baseJob in ${t}\\) \\{`), `for (baseJob in MOUNTED_SPRITE_JOBS.has(job) ? ${t} : null) {`]),
});
export const actorLeanFill = (file, code) => swapped(file, ACTOR_LEAN_SWAPS[file], code);
export const actorLean = { name: 'g8l-actor-lean', transform(code, id) { const file = Object.keys(ACTOR_LEAN_SWAPS).find(f => id.replaceAll('\\', '/').endsWith(`/vendor/rbl/${f}`)); return file ? actorLeanFill(file, code) : null; } };
// 玩家的圖層沒變就不重抓（g211-fps-actors）：抓圖層之前先問一次，一樣就直接畫上次那張合成圖；小視窗各記自己的一張。做法與原廠對照在 odin-actor-same.mjs。沒裝就是原廠。
export const ACTOR_SAME_SWAPS = Object.freeze({
  'Renderer/Entity/EntityRender.js': [
    [/\t\t\t\t\tEntityComposer\.begin\(self\);\n/, '\t\t\t\t\tif (g8lSame(self, calcAnimation)) {\n\t\t\t\t\t\treturn;\n\t\t\t\t\t}\n\t\t\t\t\tEntityComposer.begin(g8lSeat(self));\n'],
    [/\t\t\t\t\tEntityComposer\.end\(\);\n/, '\t\t\t\t\tEntityComposer.end();\n\t\t\t\t\tg8lNote(self);\n'],
    [/\t\t\/\/ Not loaded yet\n\t\tif \(!spr \|\| !act\) \{\n/, '\t\t// Not loaded yet\n\t\tif (!spr || !act) {\n\t\t\tg8lMissing();\n'],
    [/\t\tconst layers = animation\.layers;\n/, '\t\tconst layers = animation.layers;\n\t\tif (EntityComposer.active) {\n\t\t\tg8lPart(type, action, animation_id, animation.sound > -1 ? act.sounds[animation.sound] : null, files.pal && pal === spr);\n\t\t}\n'],
  ],
  'Renderer/Entity/EntityComposer.js': [
    [/let cacheGL = null;\n/, 'let cacheGL = null;\nlet g8lUsed = null; // 這一輪用的那張（沒有圖層＝null）\n'],
    [/function useEntry\(entry\) \{\n/, 'function useEntry(entry) {\n\tg8lUsed = entry;\n'],
    [/\tstatic begin\(entity\) \{\n/, '\tstatic get g8lUsed() {\n\t\treturn g8lUsed;\n\t}\n\n\t// 這張還在不在、內容換了沒\n\tstatic g8lKept(owner, entry, key) {\n\t\treturn cache.get(owner) === entry && entry.key === key && cacheGL === SpriteRenderer.gl;\n\t}\n\n\t// 不看圖層，把這張再畫一次（同 end 裡鑰匙一樣的那一路）\n\tstatic g8lAgain(owner, entry) {\n\t\tactive = null;\n\t\tentry.lastUsed = Date.now();\n\t\tcache.delete(owner);\n\t\tcache.set(owner, entry);\n\t\tuseEntry(entry);\n\t}\n\n\tstatic begin(entity) {\n\t\tg8lUsed = null;\n'],
  ],
});
export const actorSameFill = (file, code) => (file.endsWith('EntityRender.js') ? "import { missing as g8lMissing, note as g8lNote, part as g8lPart, same as g8lSame, seat as g8lSeat } from '../../../../odin-actor-same.mjs';\n" : '') + swapped(file, ACTOR_SAME_SWAPS[file], code);
export const actorSame = { name: 'g8l-actor-same', transform(code, id) { const file = Object.keys(ACTOR_SAME_SWAPS).find(f => id.replaceAll('\\', '/').endsWith(`/vendor/rbl/${f}`)); return file ? actorSameFill(file, code) : null; } };
// 動作圖沒換就沿用、亮度與環境色隔幾格問（g211-fps-actors；使用者 12/24 第一原則）：做法與原廠對照在 odin-actor-still.mjs。沒裝就是原廠。
export const ACTOR_STILL_SWAPS = Object.freeze({
  'Renderer/Entity/EntityRender.js': [
    [/SpriteRenderer\.shadow = Ground\.getShadowFactor\(this\.position\[0\], this\.position\[1\]\);/, 'SpriteRenderer.shadow = g8lShade(this, Ground);'],
    [/\t\tdelay = animation\.speed;\n\t\}\n/, '\t\tdelay = animation.speed;\n\t}\n\tg8lPace(delay);\n'],
    [/(\t\t\t\tSpriteRenderer\.ignoreDepthMinCap = true;\n\t\t\t\tSpriteRenderer\.zIndex = 150;\n)(\t\t\t\tSpriteRenderer\.runWithDepth\(true, true, false, function \(\) \{\n\t\t\t\t\trenderElement\(self, self\.files\.body, 'body', _position, true\);\n\t\t\t\t\}\);\n)/, '$1\t\t\t\tif (!g8lAgain(self, true)) {\n$2\t\t\t\t\tg8lKeep(self);\n\t\t\t\t}\n'],
    [/(\t\t\t\tSpriteRenderer\.runWithDepth\(true, false, false, function \(\) \{\n\t\t\t\t\trenderElement\(self, self\.files\.body, 'body', _position, true\);\n\t\t\t\t\}\);\n)/, '\t\t\t\tif (!g8lAgain(self, false)) {\n$1\t\t\t\t\tg8lKeep(self);\n\t\t\t\t}\n'],
  ],
  'Renderer/SpriteRenderer.js': [[/\tstatic render = null;\n/, `\tstatic render = null;

	// 照抄上次寫進批次的那幾筆，只換這一格的位置、先後、遠近、亮度（rows：一筆 24 個數，SpriteBatch.js FLOATS）
	static g8lAgain(rows, depthMask) {
		for (let i = 0; i < rows.length; i += 24) {
			_blendOne = false;
			const data = SpriteBatch.record(SpriteBatch.MAIN, null, null, 1, 1, false, true, depthMask, false);
			const o = SpriteBatch.offset;
			for (let k = 4; k < 23; ++k) {
				data[o + k] = rows[i + k];
			}
			data[o] = this.position[0];
			data[o + 1] = this.position[1];
			data[o + 2] = this.position[2];
			data[o + 3] = this.zIndex++;
			data[o + 17] = this.depth;
			data[o + 18] = this.shadow;
		}
	}
`]],
  'Renderer/SpriteBatch.js': [[/\tstatic enabled = true;\n/, '\tstatic enabled = true;\n\n\t// 本體那一條佇列（odin-actor-still.mjs 抄剛寫進去的那幾筆）\n\tstatic get g8lMain() {\n\t\treturn _queues[QUEUE_MAIN];\n\t}\n']],
});
const swappedMore = (file, swaps, code) => { for (const [anchor] of swaps) if (code.match(new RegExp(anchor.source, 'g'))?.length !== 1) throw new Error(`${file}: anchor moved ${anchor}`); return swaps.reduce((c, [a, b]) => c.replace(a, b), code); }; // 同 swapped，換上去的字可以用 $1、$2 留住原文
export const actorStillFill = (file, code) => (file.endsWith('EntityRender.js') ? "import { again as g8lAgain, keep as g8lKeep, pace as g8lPace, shade as g8lShade } from '../../../../odin-actor-still.mjs';\n" : '') + swappedMore(file, ACTOR_STILL_SWAPS[file], code);
export const actorStill = { name: 'g8l-actor-still', transform(code, id) { const file = Object.keys(ACTOR_STILL_SWAPS).find(f => id.replaceAll('\\', '/').endsWith(`/vendor/rbl/${f}`)); return file ? actorStillFill(file, code) : null; } };
// 角色受光（使用者 12/25）：玩家的合成圖下面接一塊半大的方向圖（同一張貼圖、同一次上傳），怪的層號小數那一段帶「備好幾成」。做法與原廠對照在 odin-actor-relief.mjs；沒裝就是原廠。接在 composerStack、actorSame 後面。
export const ACTOR_RELIEF_SWAPS = Object.freeze({
  'Renderer/Entity/EntityComposer.js': [
    [/\tactive\.layers\.push\(\{\n([\s\S]*?)\n\t\}\);\n/, '\tactive.layers.push(g8lTag({\n$1\n\t}, SpriteRenderer.image.spr, entity));\n'],
    [/if \(gl && entry && sameKey\(entry\.key, key\)\) \{/, 'if (gl && entry && sameKey(entry.key, key) && g8lLifted(entry, SpriteBatch.active)) {'],
    [/entry\.key === key && cacheGL === SpriteRenderer\.gl;/, 'entry.key === key && cacheGL === SpriteRenderer.gl && g8lLifted(entry, SpriteBatch.active);'],
    [/if \(g8lPixels\) gl\.texImage2D\(gl\.TEXTURE_2D, 0, gl\.RGBA, width, height, 0, gl\.RGBA, gl\.UNSIGNED_BYTE, g8lPixels\);/, 'const g8lBoth = g8lLift(entry, work.layers, minX, minY, width, height, g8lPixels, SpriteBatch.active);\n\t\t\tif (g8lPixels) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, g8lBoth ? g8lBoth.tall : height, 0, gl.RGBA, gl.UNSIGNED_BYTE, g8lBoth ? g8lBoth.data : g8lPixels);'],
    [/SpriteRenderer\.sprite = \{ type: 1, width: entry\.width, height: entry\.height \};/, 'SpriteRenderer.sprite = { type: 1, width: entry.width, height: entry.height, g8lOf: entry.g8lLift ? entry.texture : null, g8lLit: g8lLiftAt(entry), g8lTop: entry.g8lLift ? entry.g8lLift.top : 1 };'],
  ],
  'Renderer/SpriteRenderer.js': [
    [/\tlet layer = 0;\n\tlet u0 = 0,\n\t\tv0 = 0,\n\t\tu1 = 1,\n\t\tv1 = 1;\n/, '\tconst g8lMine = this.sprite && this.sprite.g8lOf === texture; // 玩家的合成圖：下面那塊是方向圖\n\tlet layer = g8lMine ? this.sprite.g8lLit : 0;\n\tlet u0 = 0,\n\t\tv0 = 0,\n\t\tu1 = 1,\n\t\tv1 = g8lMine ? this.sprite.g8lTop : 1;\n'],
    [/\t\t\tlayer = rect\.layer;\n/, '\t\t\tlayer = _blendOne ? rect.layer : rect.layer + g8lReliefOf(image.spr);\n'],
  ],
});
export const actorReliefFill = (file, code) => (file.endsWith('SpriteRenderer.js') ? "import { reliefOf as g8lReliefOf } from '../../../odin-actor-relief.mjs';\n" : "import { lift as g8lLift, liftAt as g8lLiftAt, lifted as g8lLifted, tag as g8lTag } from '../../../../odin-actor-relief.mjs';\n") + swappedMore(file, ACTOR_RELIEF_SWAPS[file], code);
export const actorRelief = { name: 'g8l-actor-relief', transform(code, id) { const file = Object.keys(ACTOR_RELIEF_SWAPS).find(f => id.replaceAll('\\', '/').endsWith(`/vendor/rbl/${f}`)); return file ? actorReliefFill(file, code) : null; } };
// iPhone 的 Metal 裡 discard 只是做記號，後面的算式照跑（WebKit 的 ANGLE 只輸出 discard_fragment()，g211-fps-chunks 查引擎原始碼）。人物成批畫的片段著色器丟掉透明的點之後，還多取四次樣算亮邊、染色、調色、算霧。
//   把後面整段包進 else：畫出來一樣（那幾張貼圖都只有一層，不看縮圖層級）。注入用的錨點（odin-gfx-glsl.mjs、odin-rbl-sprite-smooth.mjs）都不動。
export const SPRITE_ELSE_SWAPS = Object.freeze([
  [/if \(vColor\.a == 0\.0\) \{\\n {8}discard;\\n {4}\}\\n/, 'if (vColor.a == 0.0) {\\n        discard;\\n    } else {\\n'],
  [/if \( textureSample\.a == 0\.0 \)\\n {8}discard;\\n/, 'if ( textureSample.a == 0.0 ) {\\n        discard;\\n    } else {\\n'],
  [/fogFactor \);\\n {4}\}\\n\}/, 'fogFactor );\\n    }\\n    }\\n    }\\n}'],
]);
export const spriteElseFill = code => swapped('Renderer/SpriteBatch.fs.raw.js', SPRITE_ELSE_SWAPS, code);
export const spriteElse = swapPlugin('g8l-sprite-else', 'Renderer/SpriteBatch.fs.raw.js', spriteElseFill);
// G8L-211 每格白工第 16 條（g211-fps-actors；照上游 b40696b EntityLife.js:58-79 等五檔的做法，GPL-3）：每個人、怪、掉落物一出生就建五張 2D 畫布（血條、名字、詠唱條、公會徽章、對話框），
//   大多數一輩子用不到。改成第一次用到才建；沒建過的，移除與剔除（EntityManager.js setCulled）都不碰，不然一碰又全建出來。
const LAZY_CANVAS = /\t\tthis\.canvas = document\.createElement\('canvas'\);\n(\t\tthis\.canvas\.className = '[\w-]+';\n)\t\tthis\.ctx = this\.canvas\.getContext\('2d'\);\n((?:\t\tthis\.canvas\.[\w.]+ = [^\n]+;\n)+)/g;
export const LAZY_CANVAS_FILES = Object.freeze(['Life', 'Display', 'Cast', 'Emblem', 'Dialog'].map(name => `Renderer/Entity/Entity${name}.js`));
export function lazyCanvasFill(file, code) {
  const once = (c, anchor, to) => { if (c.match(anchor)?.length !== 1) throw new Error(`${file}: anchor moved ${anchor}`); return c.replace(anchor, to); };
  if (file === 'Renderer/EntityManager.js') { const out = code.replace(/\tentity\.(\w+)\.canvas\.style\.display = display;\n/g, '\tif (entity.$1._canvas) {\n\t\tentity.$1._canvas.style.display = display;\n\t}\n'); if (out.split('._canvas.style.display = display').length !== 6) throw new Error(`${file}: anchor moved setCulled`); return out; }
  let body = ''; const bare = once(code, LAZY_CANVAS, (_, name, rest) => { body = (name + rest).replaceAll('\t\tthis.canvas.', '\t\t\tcanvas.'); return '\t\tthis._canvas = null;\n'; });
  return once(once(bare, /\t\tthis\.canvas\.remove\(\);\n/g, '\t\tthis._canvas?.remove();\n'), /^class \w+ \{\n/gm, head => `${head}\tget canvas() {\n\t\tif (!this._canvas) {\n\t\t\tconst canvas = (this._canvas = document.createElement('canvas'));\n${body}\t\t}\n\t\treturn this._canvas;\n\t}\n\n\tget ctx() {\n\t\treturn this.canvas.getContext('2d');\n\t}\n\n`);
}
export const lazyCanvas = { name: 'g8l-lazy-canvas', transform(code, id) { const file = [...LAZY_CANVAS_FILES, 'Renderer/EntityManager.js'].find(f => id.replaceAll('\\', '/').endsWith(`/vendor/rbl/${f}`)); return file ? lazyCanvasFill(file, code) : null; } };
// G8L-211 每格白工第 11 條（g211-vendor-waste/REPORT.md）：傷害數字與訊息圖（MISS、爆擊底…）的畫布寬高原本乘上 devicePixelRatio（Damage.js:199-200、:232-233、:443-444），
// 字卻照原尺寸貼在正中間；畫的時候又拿整個框當大小（:476-477）。手機（3 倍）每個數字的四邊形是 9 倍面積的透明邊，上傳的位元組也是 9 倍。
// 不乘之後字在畫面上的大小與位置照公式不變（框縮 3 倍、字占框的比例放大 3 倍；框與字的寬高差的奇偶不變，置中的半點位移也一樣）。
// 「＋2」：四邊至少留 1 點透明。原圖剛好是 2 的次方時（msg.spr 第 0、1、5 張高 16、16、8；數字寬度加起來也會剛好 8、16…）不留的話，字會貼到框邊，
// 內插到框外的那半點柔邊就不見了（訊息圖有鎖邊會變硬、數字圖沒鎖邊會從對邊滲色）。上游最新版（b40696b Damage.js:571-572）也還是乘 dpr，這是本專案自己的修法。vendor 檔不動。
// R-trim（12/24，總表 C17）：也不補到 2 的次方（WebGL 2 不需要；補出來的空白約占四成，iPhone 每一點都要讀一次圖才知道是空的）。每邊留幾點和怪物圖同一條算式（tightSide），字離框中央的位置不變。
export const DAMAGE_BOX_SWAPS = Object.freeze([
  [/WebGL\.toPowerOfTwo\(source\.width\) \* dpr/g, 2, 'g8lTight(source.width, WebGL.toPowerOfTwo(source.width + 2))'],
  [/WebGL\.toPowerOfTwo\(source\.height\) \* dpr/g, 2, 'g8lTight(source.height, WebGL.toPowerOfTwo(source.height + 2))'],
  [/WebGL\.toPowerOfTwo\(width\) \* dpr/g, 1, 'g8lTight(width, WebGL.toPowerOfTwo(width + 2))'],
  [/WebGL\.toPowerOfTwo\(height\) \* dpr/g, 1, 'g8lTight(height, WebGL.toPowerOfTwo(height + 2))'],
]);
export const damageBoxFill = code => `import { tightSide as g8lTight } from '../../../../odin-rbl-worker-loads.mjs';\n` + DAMAGE_BOX_SWAPS.reduce((c, [anchor, times, to]) => { if (c.match(anchor)?.length !== times) throw new Error(`Damage.js: anchor moved ${anchor}`); return c.replace(anchor, to); }, code);
export const damageBox = swapPlugin('g8l-damage-box', 'Renderer/Effects/Damage.js', damageBoxFill);
// 角錐特效（地刺那類，QuadHorn）：原廠每畫一根就 gl.flush() 一次。那只是「現在就送出」，畫面一點都不變，卻把一格切成幾十趟：地刺 28 根時整格 4.8 → 1.1（12/29 電腦比例）。上游 #1696 也拿掉了。
export const quadHornFill = code => swapped('Renderer/Effects/QuadHorn.js', [[/\t\tgl\.flush\(\);\n/, '']], code);
export const quadHorn = swapPlugin('g8l-quad-horn', 'Renderer/Effects/QuadHorn.js', quadHornFill);
// G8L-211 g211-fps-main（12/24）：每個傷害數字不再各畫一張 2D 畫布，理由與做法在 odin-rbl-uploads.mjs numberTexture。0～9 的點陣在載入時就讀好，打怪途中不讀。接在 damageBox 後面（框的寬高照它的）。vendor 檔不動。
export const DAMAGE_NUMBER_SWAPS = Object.freeze([
  [/skinData\.numbers\[i\] = sprNumbers\.getCanvasFromFrame\(i\);/, 'g8lDigitDots(skinData.numbers[i] = sprNumbers.getCanvasFromFrame(i));'],
  [/\t\tif \(procCanvas\.width !== finalWidth[\s\S]*?gl\.generateMipmap\(gl\.TEXTURE_2D\);\n\t\t\}\n(?=\n\t\tobj\.texture = texture;)/,
    '\t\tconst texture = g8lNumberTexture(gl, numbers, numbersData, { width: finalWidth, height: finalHeight, x: (finalWidth - width) >> 1, y: (finalHeight - height) >> 1, tall: height, gap: PADDING, mips: Configs.get(\'enableMipmap\') });\n'],
  [/gl\.deleteTexture\(damage\.texture\);/, 'g8lReleaseNumber(gl, damage.texture);'],
  [/gl\.deleteTexture\(item\.texture\);/, 'g8lReleaseNumber(gl, item.texture);'],
]);
export const damageNumberFill = code => `import { digitDots as g8lDigitDots, numberTexture as g8lNumberTexture, releaseNumber as g8lReleaseNumber } from '../../../../odin-rbl-uploads.mjs';\n${swapped('Renderer/Effects/Damage.js', DAMAGE_NUMBER_SWAPS, code)}`;
export const damageNumber = swapPlugin('g8l-damage-number', 'Renderer/Effects/Damage.js', damageNumberFill);
// 尖峰攤平（g211-fps-actors）：上面那張貼圖不在收到封包那一格建，記著，之後照出現的先後每格建幾張（理由與規則在 odin-number-queue.mjs）；還沒建好的那一格先不畫。接在 damageNumber 後面。
//   白工第 34 條順手做：MISS 0.8 秒就飄完，卻留到 1.5 秒，後面透明度是負的照樣送畫；夾在 0，原廠 RenderCanvas3D 開頭就返回。
export const NUMBER_QUEUE_SWAPS = Object.freeze([
  [/\t\tconst texture = g8lNumberTexture\(/, '\t\tconst texture = g8lLaterNumber(obj, () => g8lNumberTexture('],
  [/mips: Configs\.get\('enableMipmap'\) \}\);/, "mips: Configs.get('enableMipmap') }));"],
  [/\t\t\/\/ Init program\n/, '\t\tg8lReadyNumbers(tick, G8lSession.Entity);\n\n\t\t// Init program\n'],
  [/\t\t\tSpriteRenderer\.size\[0\] = damage\.width \* size;\n/, '\t\t\tif (!damage.texture) {\n\t\t\t\tcontinue;\n\t\t\t}\n\t\t\tSpriteRenderer.size[0] = damage.width * size;\n'],
  [/damage\.color\[3\] = 1\.0 - perc;/, 'damage.color[3] = Math.max(0, 1.0 - perc);'],
  [/\t\t_list\.length = 0;\n/, '\t\t_list.length = 0;\n\t\tg8lForgetNumbers();\n'],
]);
export const numberQueueFill = code => `import G8lSession from '../../Engine/SessionStorage.js';\nimport { forgetNumbers as g8lForgetNumbers, laterNumber as g8lLaterNumber, readyNumbers as g8lReadyNumbers } from '../../../../odin-number-queue.mjs';\n${swapped('Renderer/Effects/Damage.js', NUMBER_QUEUE_SWAPS, code)}`;
export const numberQueue = swapPlugin('g8l-number-queue', 'Renderer/Effects/Damage.js', numberQueueFill);
// 每格白工第 12 條（特效兩趟裡「這一趟一個都沒有」的類別整類跳過準備與收尾）試過、不做：原廠畫人物時自己不設精靈的深度（SpriteRenderer.depth，Entity/EntityRender.js 沒有這一行），
// 靠的就是人物之前那一趟裡 ThreeDEffect／TwoDEffect 的準備動作順手歸零（ThreeDEffect.js:938、TwoDEffect.js:748）；省掉後它停在上一格最後一個傷害數字留下的值（Damage.js:670），
// 人物整個往鏡頭前跳、技能特效蓋不到（真舞台同格對照 2～10% 的點不同，g211-fps-layers REPORT）。而且手機實測每格少幾十個指令量不出差（逐筆多送 430 個指令才 +0.13 毫秒）。

// 背景檔的檔名每一版都一樣，瀏覽器會留著（static-content.mjs：程式 5 分鐘）、前面的代理也可能留著，舞台檔的網址卻帶版本：改版改到兩邊之間的資料格式時，就是新舞台＋舊背景檔。
// 內容雜湊寫進舞台裡的網址（換版＝換網址，不會拿到舊的），也換掉兩邊的 BUILD。files：檔名 → 內容；回傳要改寫的那幾個。
export function pinWorkers(files) {
  const v = Object.fromEntries(['ThreadEventHandler.js', 'odin-drone-worker.js'].map(name => [name, createHash('sha256').update(files[name]).digest('hex').slice(0, 16)])), build = v['ThreadEventHandler.js'];
  const once = (code, from, to) => { const parts = code.split(from); if (parts.length !== 2) throw new Error(`odin-rbl bundle: anchor moved ${from}`); return parts.join(to); };
  return { 'ThreadEventHandler.js': once(files['ThreadEventHandler.js'], BUILD, build),
    'odin-rbl-stage.js': Object.entries(v).reduce((code, [name, hash]) => once(code, `new URL(\`${name}\`,import.meta.url)`, `new URL(\`${name}?v=${hash}\`,import.meta.url)`), once(files['odin-rbl-stage.js'], BUILD, build)) };
}
// 開場預載（opening-preload.mjs STAGE_FILES）先抓的就是舞台會要的那個網址：網址與大小跟著打包檔一起換（--write 直接改那一行，--check 也比）。
const PRELOAD = join(DASH, 'opening-preload.mjs'), STAGE_FILES = /^export const STAGE_FILES = .*$/m;
const preloadOf = (source, dir) => {
  const size = name => readFileSync(join(dir, name)).length, url = /ThreadEventHandler\.js\?v=[0-9a-f]{16}/.exec(readFileSync(join(dir, 'odin-rbl-stage.js'), 'utf8'))[0];
  if (!STAGE_FILES.test(source)) throw new Error('opening-preload.mjs: STAGE_FILES moved');
  return source.replace(STAGE_FILES, () => `export const STAGE_FILES = Object.freeze([['odin-rbl-bundle/odin-rbl-stage.js', ${size('odin-rbl-stage.js')}], ['odin-rbl-bundle/${url}', ${size('ThreadEventHandler.js')}]]);`);
};

export async function bundle(outDir) {
  const { build } = await import('vite');
  await build({
    configFile: false, root: DASH, base: './', logLevel: 'warn', publicDir: false, plugins: [composerCanvas, composerStack, damageMsgCanvas, spriteRestore, poisonKeep, entityPot, groundUpload, groundShader, modelUpload, modelShaders, mapChunks, spriteAtlas, damageBox, quadHorn, damageNumber, numberQueue, idleClean, workerPair, effectPicture, actorView, actorLean, actorSame, actorStill, actorRelief, spriteElse, lazyCanvas, crashGuard, modelParts],
    worker: { format: 'es', plugins: () => [workerLoads], rollupOptions: { output: { entryFileNames: '[name].js' } } },
    build: {
      outDir, emptyOutDir: true, assetsInlineLimit: 0, modulePreload: false, reportCompressedSize: false, copyPublicDir: false, minify: true, chunkSizeWarningLimit: 4096, // one file on purpose (codeSplitting: false)
      // keepNames (G8L-211 R2): Legacy keys its effect lists by constructor.name (Renderer/EffectManager.js:411); the minifier wrote 47 classes as
      // `X=class e{`, so LockOnTarget, SpiritSphere, WarlockSphere and SwirlingAura shared one list (its first class's init/ready gated all four).
      rollupOptions: { input: ENTRY, preserveEntrySignatures: 'exports-only', external: isGranny,
        output: { format: 'es', entryFileNames: 'odin-rbl-stage.js', codeSplitting: false, keepNames: true, paths: id => (isGranny(id) ? `./${GRANNY_FILE}` : id) } },
    },
  });
  copyFileSync(join(DASH, 'vendor/rbl/__stubs__/npm/granny-ro-js', GRANNY_FILE), join(outDir, GRANNY_FILE));
  for (const [name, code] of Object.entries(pinWorkers(Object.fromEntries(FILES.map(name => [name, readFileSync(join(outDir, name), 'utf8')]))))) writeFileSync(join(outDir, name), code);
  const made = readdirSync(outDir).sort();
  if (made.join() !== [...FILES].sort().join()) throw new Error(`odin-rbl bundle: expected ${FILES.join(', ')}, got ${made.join(', ')}`);
  return made;
}

const size = file => { const bytes = readFileSync(file); return { bytes: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length }; };

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const write = process.argv.includes('--write');
  const tmp = mkdtempSync(join(tmpdir(), 'odin-rbl-bundle-'));
  try {
    await bundle(tmp);
    const sizes = Object.fromEntries(FILES.map(name => [name, size(join(tmp, name))])), was = readFileSync(PRELOAD, 'utf8'), now = preloadOf(was, tmp);
    if (write) {
      rmSync(OUT, { recursive: true, force: true });
      mkdirSync(OUT, { recursive: true });
      for (const name of FILES) copyFileSync(join(tmp, name), join(OUT, name));
      if (now !== was) writeFileSync(PRELOAD, now);
      console.log(`odin-rbl bundle written: ${JSON.stringify(sizes)}`);
    } else {
      const stale = FILES.filter(name => !existsSync(join(OUT, name)) || !readFileSync(join(OUT, name)).equals(readFileSync(join(tmp, name))));
      if (now !== was) stale.push('opening-preload.mjs STAGE_FILES');
      const extra = existsSync(OUT) ? readdirSync(OUT).filter(name => !FILES.includes(name)) : [];
      if (stale.length || extra.length) {
        console.error(`odin-rbl bundle check FAILED: stale=${stale.join(',') || '-'} extra=${extra.join(',') || '-'}; run node scripts/gen-odin-rbl-bundle.mjs --write`);
        process.exitCode = 1;
      } else console.log(`odin-rbl bundle check OK: ${JSON.stringify(sizes)}`);
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
