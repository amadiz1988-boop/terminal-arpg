// G8L-211 水的共用接點（odin-water.mjs → odin-gfx.mjs）：海面與海底各自一份著色器、換圖就放掉；沒裝時畫面增強和以前一模一樣。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createWaters } from '../ops/ro-stack/dashboard/odin-water.mjs';
import { installGfx } from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import groundFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.fs.raw.js';
import groundVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.vs.raw.js';
import { rig } from './lib/odin-gfx-test-rig.mjs';

const fake = (kind, map, log = []) => ({ kind, covers: m => m === map, log, ahead: m => log.push(['ahead', m]), enter: m => log.push(['enter', m]), leave: () => log.push(['leave']), lost: () => log.push(['lost']),
  shaders: (what, v, f) => [v, `${f}\n// ${kind} ${what}`], compiled: (p, what) => log.push(['compiled', what]), step: o => log.push(['step', o]), busy: () => true, diagnostics: () => kind });

test('一張圖一種水：進圖先放掉上一種；地面、房子只問這張圖的，人物與特效每一種都問', () => {
  const sea = fake('sea', 'alberta'), deep = fake('undersea', 'iz_dun03'), w = createWaters([sea, null, deep]);
  assert.equal(createWaters([null, undefined]), null); assert.equal(w.now, null); assert.equal(w.kind, '');
  assert.deepEqual(w.shaders('ground', 'v', 'f'), ['v', 'f'], 'dry map: untouched');
  assert.equal(w.shaders('sprite', 'v', 'f')[1], 'f\n// sea sprite\n// undersea sprite');
  w.enter('alberta'); assert.equal(w.kind, 'sea'); assert.equal(w.shaders('ground', 'v', 'f')[1], 'f\n// sea ground');
  w.enter('iz_dun03'); assert.equal(w.kind, 'undersea'); assert.deepEqual(sea.log.at(-1), ['leave']);
  w.enter('prontera'); assert.equal(w.now, null); assert.deepEqual(deep.log.at(-1), ['leave']);
  w.ahead('iz_dun03'); assert.deepEqual(deep.log.at(-1), ['ahead', 'iz_dun03']); assert.equal(sea.log.some(([k]) => k === 'ahead'), false);
});

const MAPS = { deep: 'iz_dun03.gat', dry: 'prt_fild08.gat' };
function game(water) {
  const MapRenderer = { currentMap: MAPS.dry }, r = rig({ io: { water, MapRenderer }, install: o => { o.Ground.free = () => {}; return installGfx(o); } }), go = map => { MapRenderer.currentMap = map; r.Ground.free(r.gl); r.Ground.init(r.gl, {}); };
  return { ...r, go, ground: () => r.WebGL.createShaderProgram(r.gl, groundVs, groundFs) };
}
test('接進 odin-gfx：水的地圖自己一份地面程式，離開就換回原本那份；每格、換環境、診斷都問得到', () => {
  const deep = fake('undersea', 'iz_dun03'), g = game(createWaters([deep])), dry = g.ground(); // 進遊戲第一張是陸地
  assert.ok(!dry.fs.includes('undersea')); assert.equal(dry.g8lStale(), false); assert.equal(g.gfx.baking(), false);
  g.frame(); assert.equal(deep.log.some(([k]) => k === 'step'), false, 'dry map: no per-frame call');
  g.go(MAPS.deep); assert.equal(dry.g8lStale(), true, 'the land program is not used under water');
  const wet = g.ground(); assert.ok(wet.fs.endsWith('// undersea ground')); assert.deepEqual(deep.log.at(-1), ['compiled', 'ground']); assert.equal(wet.g8lStale(), false);
  g.frame(); const [, o] = deep.log.findLast(([k]) => k === 'step'); for (const k of ['modelView', 'projection', 'env', 'state', 'level', 't', 'wind', 'programs']) assert.ok(k in o, k);
  assert.equal(g.gfx.baking(), true); assert.equal(g.gfx.diagnostics().water, 'undersea'); g.gfx.contextRestored(); assert.deepEqual(deep.log.at(-1), ['lost']);
  g.go(MAPS.dry); assert.equal(wet.g8lStale(), true); assert.equal(g.ground(), dry, 'kept, not compiled again'); assert.equal(deep.log.filter(([k]) => k === 'leave').length, 1);
});
test('水的地面編不過：用原廠原文，不會整片不見', () => {
  const bad = { ...fake('undersea', 'iz_dun03'), shaders: (what, v, f) => [v, `${f} BROKEN`] }, r = rig({ install: o => installGfx({ ...o, water: createWaters([bad]), MapRenderer: { currentMap: MAPS.deep }, WebGL: Object.assign(o.WebGL, { createShaderProgram: (create => function (g, v, f) { if (f.includes('BROKEN')) throw new Error('compile'); return create(g, v, f); })(o.WebGL.createShaderProgram) }) }) });
  r.Ground.init(r.gl, {}); assert.equal(r.WebGL.createShaderProgram(r.gl, groundVs, groundFs).fs, groundFs); assert.equal(r.WebGL.createShaderProgram(r.gl, 'void', 'fx').fs, 'fx', 'an effect program falls back too');
});
test('沒裝水：著色器、每格送給顯示卡的呼叫和以前一樣', () => {
  const a = game(null), b = game(createWaters([fake('undersea', 'iz_dun03')])); // b：裝了，但這張圖是陸地
  const pa = a.ground(), pb = b.ground(); assert.equal(pa.fs, pb.fs); assert.equal(pa.vs, pb.vs); a.calls.length = b.calls.length = 0; a.frame(); b.frame(); assert.deepEqual(a.calls, b.calls); assert.equal(a.gfx.diagnostics().water, null);
});
