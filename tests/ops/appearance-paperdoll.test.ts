import { describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const modulePath = '../../ops/ro-stack/dashboard/appearance-paperdoll.mjs';
// Independent examples from RBL calcAnimation:918–1043 and LOOK-CONTRACT §1.2.
const profile = { id: 'rbl-compat-1', msPerTick: 25, order: ['headBack','robe:B','body','hair','headMid','headTop','headBottom','robe:F','weapon','shield'] };
const layer = (idx = 0, x = 0, y = 0, mirror = 0, sx = 1, sy = 1, rot = 0, color?: number[]) => [idx, 0, x, y, mirror, sx, sy, rot, ...(color ? [color] : [])];
type Frame = {l: ReturnType<typeof layer>[]; a: number[]; s?: number};
const frames = (count: number, anchor = [0, 0]): Frame[] => Array.from({ length: count }, () => ({ l: [layer()], a: anchor }));
const ready = (count: number, iv = 4, anchor = [0, 0], extra = {}) => ({ status: 'ready', profile, entry: {}, objects: [{ meta: { v: 1, groups: { stand: { d: Array.from({length: 8}, () => ({ iv, f: frames(count, anchor) })) } } }, sprite: { indexedCount: 1, frames: [{ width: 4, height: 6 }] }, images: ['image'], ...extra }] });
const look = { job: 0, hair: 2, weapon: 0, shield: 0, headBottom: 0, headTop: 1658, headMid: 0, hairColor: 3, clothesColor: 7, robe: 16, sex: 1, body: 0 };
const root = { schema: 'ro-appearance-root-v2', jobMap: {0: 'novice'}, hairMap: { M: {2: 1}, F: {2: 4} }, profile, shards: { jobsex: {'novice-male': 'js'}, hair: [['hair',1,6]], head: [['head',1600,1700]] } };
const lookApi = { lookAsset: (kind: string, value: number) => ({ found: true, valid: true, spriteId: value, invisible: kind === 'job' && value === 32767, assetKind: kind === 'shield' ? 'weapon' : kind }) };

describe('RAP paperdoll animation (RBL independent clock, doridori thirds)', () => {
  it.each(['stand', 'sit'])('%s head advances its own 100ms clock, thirds and headDir block; body/robe hold', async action => {
    const { selectAppearanceFrame: frame } = await import(modulePath);
    const sample = [0, 99, 100, 700, 800, 900].map(tick => frame({ role: 'headTop', action, count: 24, interval: 4, tick, headDir: 1, bodyFrame: 0, profile }));
    expect(sample).toEqual([8, 8, 9, 15, 8, 9]);
    for (const role of ['hair', 'headMid', 'headBottom']) expect(frame({role, action, count: 24, interval: 8, tick: 200, headDir: 2, bodyFrame: 0, profile})).toBe(17);
    for (const role of ['body', 'robe']) for (const tick of [0, 100, 900]) expect(frame({ role, action, count: 3, interval: 4, tick, headDir: 1, bodyFrame: 0, profile })).toBe(1);
    for (const tick of [0, 100, 900]) expect(frame({ role: 'headTop', action, count: 3, interval: 4, tick, headDir: 2, bodyFrame: 0, profile })).toBe(2);
    expect(frame({role: 'headTop', action, count: 1, interval: 4, tick: 900, headDir: 2, profile})).toBe(0);
  });
  it.each(['walk', 'attack'])('%s clamps all shorter layers to common body phase', async action => {
    const { selectAppearanceFrame: frame } = await import(modulePath);
    expect(frame({ role: 'headTop', action, count: 2, interval: 1, tick: 900, bodyFrame: 4, profile })).toBe(1);
  });
});

describe('authoritative look resolution only', () => {
  it('maps the verified 12 fields, sex-specific hair, colors and current group, without mutating look', async () => {
    const { normalizeAppearanceLook, resolveAppearance } = await import(modulePath);
    expect(normalizeAppearanceLook([0,2,0,0,0,1658,0,3,7,16,1,0])).toEqual(look);
    expect(normalizeAppearanceLook({ job: 0 })).toBeNull();
    const result = resolveAppearance(look, root, lookApi, {action: 'sit', dir: 3});
    expect(result.needs).toEqual([
      {kind:'body', id:'novice', sex:'male', color:7, group:'sit', dir:3},
      {kind:'hair', id:1, sex:'male', color:3, group:'sit', dir:3},
      {kind:'head', id:1658, sex:'male', group:'sit', dir:3},
      {kind:'robe', id:16, job:'novice', sex:'male', group:'sit', dir:3},
    ]);
    expect(resolveAppearance({...look, sex:0}, root, lookApi).needs[1].id).toBe(4);
    expect(resolveAppearance({...look, job:32767}, root, lookApi).needs).toEqual([]);
    expect(resolveAppearance({...look, job:9999}, root, lookApi).needs.some((n: {kind: string}) => n.kind === 'body')).toBe(false);
  });
});

// roBrowserLegacy b6ee6af55cf9 EntityRender.js:306–307 resets the target to zero;
// :408–515 passes is_main=true for body/robe/weapon/shield, false for all heads;
// :783–789 applies target minus own only to non-main parts with an own anchor.
// The numeric expectations below are hand-worked examples, not scene-derived oracles.
describe('roBrowser main versus head ACT anchors', () => {
  const heads = ['hair', 'headTop', 'headMid', 'headBottom'];
  const main = ['body', 'robe', 'weapon', 'shield'];
  const anchored = (anchor?: number[]) => {
    const value = ready(1, 4, anchor);
    Object.assign(value.objects[0].meta.groups.stand.d[0].f[0], { a: anchor ?? null, l: [layer(0, 4, 5)] });
    return value;
  };
  const bodyTarget = (anchor?: number[]) => {
    const value = anchored(anchor);
    value.objects[0].meta.groups.stand.d[0].f[0].l = [];
    return {role: 'body', value};
  };

  it.each(main)('%s main coordinates and transformed bounds ignore both anchors', async role => {
    const { buildAppearanceScene, measureAppearanceBounds } = await import(modulePath);
    const value = anchored([2, 3]);
    value.entry = {pass: {stand: 'BBBBBBBB'}};
    value.objects[0].meta.groups.stand.d[0].f[0].l = [layer(0, 4, 5, 1, 2, 3, 90)];
    for (const target of [[10, 20], [-30, 50], undefined]) {
      const plan = [...(role === 'body' ? [] : [bodyTarget(target)]), {role, value}];
      const options = {plan, profile, action: 'stand', dir: 0};
      expect(buildAppearanceScene(options).commands).toMatchObject([
        {role, x: 4, y: 5, mirror: true, scaleX: 2, scaleY: 3, rotation: 90},
      ]);
      // 4×6 sprite, 2×3 scale, 90° rotation: horizontal radius 9, vertical 4.
      const bounds = measureAppearanceBounds(options);
      // G8L-211 U4d R3 (D31)：武器／盾不計入取景（Legacy 只量 body），只量位置不量外框。
      if (role === 'weapon' || role === 'shield') { expect(bounds).toBeNull(); continue; }
      expect(bounds.left).toBeCloseTo(-5, 10); expect(bounds.right).toBeCloseTo(13, 10);
      expect(bounds.top).toBeCloseTo(1, 10); expect(bounds.bottom).toBeCloseTo(9, 10);
    }
  });

  it.each(heads)('%s subtracts its own anchor, including when the body target is zero', async role => {
    const { buildAppearanceScene, measureAppearanceBounds } = await import(modulePath);
    for (const sample of [
      {body: [bodyTarget([10, 20])], own: [2, 3], center: [12, 22], bounds: {left: 10, right: 14, top: 19, bottom: 25}},
      {body: [bodyTarget()], own: [2, 3], center: [2, 2], bounds: {left: 0, right: 4, top: -1, bottom: 5}},
      {body: [], own: [2, 3], center: [2, 2], bounds: {left: 0, right: 4, top: -1, bottom: 5}},
      {body: [bodyTarget([10, 20])], own: undefined, center: [4, 5], bounds: {left: 2, right: 6, top: 2, bottom: 8}},
    ]) {
      const options = {plan: [...sample.body, {role, value: anchored(sample.own)}], profile, action: 'stand', dir: 0};
      expect(buildAppearanceScene(options).commands).toMatchObject([{role, x: sample.center[0], y: sample.center[1]}]);
      expect(measureAppearanceBounds(options)).toEqual(sample.bounds);
    }
  });

  it.each(['headTop', 'headMid', 'headBottom'])('%s aligns both back-marker and front layers', async role => {
    const { buildAppearanceScene } = await import(modulePath);
    const value = anchored([2, 3]);
    Object.assign(value.objects[0].meta.groups.stand.d[0].f[0], {s: 1, l: [layer(0, 4, 5), layer(0, -4, -5)]});
    expect(buildAppearanceScene({plan: [bodyTarget([10, 20]), {role, value}], profile, action: 'stand', dir: 0}).commands)
      .toMatchObject([{role, x: 12, y: 22}, {role, x: 4, y: 12}]);
  });

  it.each(heads)('%s bounds reserve anchored AND unanchored body frames, not only the current pose', async role => {
    const { buildAppearanceScene, measureAppearanceBounds } = await import(modulePath);
    const body = ready(3, 4, [10, 20]);
    const authored = body.objects[0].meta.groups.stand.d[0].f;
    for (const frame of authored) frame.l = [];
    authored[1].a = [30, 40]; Object.assign(authored[2], {a: null});
    const options = {plan: [{role: 'body', value: body}, {role, value: anchored([2, 3])}], profile, action: 'stand', dir: 0};
    expect.soft(buildAppearanceScene({...options, headDir: 2}).commands).toMatchObject([{role, x: 2, y: 2}]);
    // Head centers (12,22), (32,42), (2,2); each sprite has radii (2,3).
    expect(measureAppearanceBounds(options)).toEqual({left: 0, right: 34, top: -1, bottom: 45});
  });

  it('paints all eight roles at independently specified real Canvas2D pixel boundaries (≤1px)', async () => {
    // No runtime/server or licensed assets: Playwright routes only these three real modules.
    const browser = await chromium.launch({headless: true, timeout: 30000, args: ['--js-flags=--max-old-space-size=512']});
    try {
      const page = await browser.newPage(); page.setDefaultTimeout(30000);
      const modules = ['appearance-paperdoll.mjs', 'appearance-loader.mjs', 'appearance-pack.mjs', 'appearance-raw-schema.mjs', 'appearance-attack-group.mjs', 'appearance-attack-group.generated.mjs', 'appearance-weapon-sprite.mjs', 'appearance-weapon-sprite.generated.mjs'];
      await page.route('https://appearance.test/**', async route => {
        const name = new URL(route.request().url()).pathname.slice(1);
        if (!name) return route.fulfill({contentType: 'text/html', body: '<!doctype html><html><body></body></html>'});
        if (!modules.includes(name)) return route.abort();
        return route.fulfill({contentType: 'text/javascript', body: await readFile(new URL(`../../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8')});
      });
      await page.goto('https://appearance.test/');
      // A native module script avoids both Vitest SSR import rewriting and eval.
      await page.addScriptTag({type: 'module', content: "import {createAppearancePaperdoll} from 'https://appearance.test/appearance-paperdoll.mjs'; globalThis.createAppearancePaperdoll = createAppearancePaperdoll;"});
      await page.waitForFunction(() => typeof Reflect.get(globalThis, 'createAppearancePaperdoll') === 'function');
      const rows = await page.evaluate(async ({root, look}) => {
        const createAppearancePaperdoll = Reflect.get(globalThis, 'createAppearancePaperdoll');
        const api = {lookAsset: (kind: string, value: number) => ({found: true, valid: true, spriteId: value, assetKind: kind})};
        const fixtures = [
          {role: 'body', xy: [-20, 20], a: [10, 20], color: [255, 0, 0]},
          {role: 'robe', xy: [-24, 10], a: [7, 9], color: [0, 255, 0]},
          {role: 'weapon', xy: [20, 5], a: [-4, 6], color: [0, 0, 255]},
          {role: 'shield', xy: [30, 15], a: [3, -2], color: [255, 255, 0]},
          {role: 'hair', xy: [4, 5], a: [2, 3], color: [255, 0, 255]},
          {role: 'headTop', xy: [4, -20], a: [6, 8], color: [0, 255, 255]},
          {role: 'headMid', xy: [-20, -10], a: [-3, 6], color: [128, 64, 32]},
          {role: 'headBottom', xy: [-10, 20], a: [5, -2], color: [32, 64, 128]},
        ];
        const rows = [];
        for (const mode of ['anchored', 'unanchored', 'absent']) {
          const values = Object.fromEntries(fixtures.map(f => {
            const image = document.createElement('canvas'); image.width = 4; image.height = 6;
            const pixels = image.getContext('2d')!; pixels.fillStyle = `rgb(${f.color.join(',')})`; pixels.fillRect(0, 0, 4, 6);
            const a = f.role === 'body' && mode !== 'anchored' ? null : f.a;
            const frame = {l: [[0, 0, ...f.xy, 0, 1, 1, 0]], a};
            return [f.role, {status: 'ready', entry: {pass: {stand: 'BBBBBBBB'}}, objects: [{
              meta: {v: 1, groups: {stand: {d: [{iv: 4, f: [frame]}]}}},
              sprite: {indexedCount: 1, frames: [{width: 4, height: 6}]}, images: [image],
            }]}];
          }));
          const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 256;
          const loader = {snapshot: () => ({root}), request: async () => {}, release: () => {}, subscribe: () => () => {},
            peek: (key: {kind: string; id: number; hand?: string}) => {
              const role = key.kind === 'head' ? ({11: 'headTop', 12: 'headMid', 13: 'headBottom'} as Record<number, string>)[key.id]
                : key.hand === 'left' ? 'shield' : key.kind;
              return role === 'body' && mode === 'absent' ? {status: 'missing'} : values[role];
            }};
          const controller = createAppearancePaperdoll({loader, lookApi: api, canvas, ownRaf: false, fit: {fitLayout: () => ({left: 80, top: 80, scale: 2})}});
          try {
            await controller.update({look: {...look, weapon: 21, shield: 1, headTop: 11, headMid: 12, headBottom: 13}});
            await controller.setVisible(true); controller.draw(0);
            const rgba = canvas.getContext('2d')!.getImageData(0, 0, 256, 256).data;
            for (const f of fixtures.filter(f => mode !== 'absent' || f.role !== 'body')) {
              let left = 256, right = 0, top = 256, bottom = 0, count = 0;
              for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
                const i = (y * 256 + x) * 4;
                if (rgba[i + 3] === 255 && f.color.every((c, k) => rgba[i + k] === c)) {
                  left = Math.min(left, x); right = Math.max(right, x + 1);
                  top = Math.min(top, y); bottom = Math.max(bottom, y + 1); count++;
                }
              }
              rows.push({mode, role: f.role, edges: [left, right, top, bottom], count});
            }
          } finally { controller.destroy(); }
        }
        return rows;
      }, {root, look});
      // Hand-worked Canvas edges after origin (80,80) and 2× viewport scale.
      // These tables do not consume scene commands, product bounds, or product transforms.
      const anchoredEdges: Record<string, number[]> = {
        body: [36, 44, 114, 126], robe: [28, 36, 94, 106], weapon: [116, 124, 84, 96], shield: [136, 144, 104, 116],
        hair: [100, 108, 118, 130], headTop: [92, 100, 58, 70], headMid: [62, 70, 82, 94], headBottom: [66, 74, 158, 170],
      };
      const zeroTargetEdges: Record<string, number[]> = {...anchoredEdges, hair: [80, 88, 78, 90], headTop: [72, 80, 18, 30], headMid: [42, 50, 42, 54], headBottom: [46, 54, 118, 130]};
      expect(rows).toHaveLength(23);
      for (const row of rows) {
        const expected = (row.mode === 'anchored' ? anchoredEdges : zeroTargetEdges)[row.role];
        expect.soft(row.count, `${row.mode}/${row.role}: opaque sprite area`).toBe(96);
        row.edges.forEach((edge, i) => expect.soft(Math.abs(edge - expected[i]), `${row.mode}/${row.role}: edge ${i}`).toBeLessThanOrEqual(1));
      }
    } finally { await browser.close(); }
  }, 60000);
});

describe('ACT scene and controller', () => {
  it('uses profile order, marker passes, anchors, exact direction binding and transforms; missing assets stay absent', async () => {
    const { buildAppearanceScene } = await import(modulePath);
    const body = ready(3,4,[10,20]);
    const hat = ready(24,4,[2,3]);
    hat.objects[0].meta.groups.stand.d[3].f[9] = {l:[layer(0), layer(0,4,5,1,2,1,90,[128,255,64,200])], a:[2,3], s:1};
    const robe = ready(3); robe.entry = {pass:{stand:'BBBFFFBB'}};
    const scene = buildAppearanceScene({plan:[{role:'headTop',value:hat},{role:'robe',value:robe},{role:'body',value:body},{role:'headMid',value:{status:'missing'}}], profile, action:'stand', dir:3, headDir:1, tick:100});
    expect(scene.commands.map((c: {role: string}) => c.role)).toEqual(['headTop','body','headTop','robe']);
    expect(scene.frames).toEqual({headTop:9, robe:1, body:1});
    const command = scene.commands[2];
    expect(command).toMatchObject({x:12,y:22,mirror:true,scaleX:2,scaleY:1,rotation:90,color:[128,255,64,200],image:'image'});
    const directionPack = ready(24); Object.assign(directionPack.objects[0].meta, {v:2,group:'stand',dir:4,groups:{stand:{d:[{iv:4,f:frames(24)}]}}});
    expect(buildAppearanceScene({plan:[{role:'headTop',value:directionPack}],profile,action:'stand',dir:3,tick:0}).commands).toEqual([]);
  });
  it('fits all action frames rather than just the visible pose, including independent head motion', async () => {
    const { measureAppearanceBounds } = await import(modulePath);
    const hat = ready(24); hat.objects[0].meta.groups.stand.d[0].f[7].l = [layer(0,100,-100)];
    const bounds = measureAppearanceBounds({plan:[{role:'headTop',value:hat}],profile,action:'stand',dir:0,headDir:0});
    expect(bounds).toMatchObject({left:-2,right:102,top:-103,bottom:3});
  });
  it('paints ACT transforms and alpha to the real drawing boundary, and never paints deferred parts', async () => {
    const { createAppearancePaperdoll } = await import(modulePath);
    const body = ready(3); body.objects[0].meta.groups.stand.d[0].f[0].l = [layer(0,4,5,1,2,3,90,[255,255,255,128])];
    const loader = {snapshot:()=>({root}),request:vi.fn(async()=>{}),release:vi.fn(),peek:(key:{kind:string})=>key.kind==='body' ? body : {status:'missing',diagnosticCode:'MISSING_RO_ASSET'},subscribe:()=>()=>{}};
    const ctx = {clearRect:vi.fn(),save:vi.fn(),restore:vi.fn(),translate:vi.fn(),rotate:vi.fn(),scale:vi.fn(),drawImage:vi.fn(),globalAlpha:1};
    const canvas = {width:200,height:200,clientWidth:200,clientHeight:200,getContext:()=>ctx,dataset:{}};
    const fit = {fitLayout:vi.fn(()=>({left:10,top:20,scale:2}))};
    const controller = createAppearancePaperdoll({loader,lookApi,canvas,fit,ownRaf:false});
    await controller.update({look}); await controller.setVisible(true);
    const scene = controller.draw(100);
    expect(scene.frames).toEqual({body:0}); // 1658/deferred or missing never uses another view.
    expect(ctx.translate.mock.calls).toEqual([[10,20],[4,5]]);
    expect(ctx.scale.mock.calls).toEqual([[2,2],[-2,3]]);
    expect(ctx.rotate).toHaveBeenCalledWith(Math.PI/2);
    expect(ctx.drawImage).toHaveBeenCalledExactlyOnceWith('image',-2,-3);
    expect(ctx.globalAlpha).toBe(128/255);
    controller.destroy();
  });
  it('releases hidden consumer, cancels RAF and ignores stale generations; no substitute image', async () => {
    const { createAppearancePaperdoll } = await import(modulePath);
    type Change = {consumer:string; generation:number};
    let changed = (_event: Change) => {}; const callbacks = new Map<number, (tick:number) => void>(); let id = 0;
    const loader = {snapshot:()=>({root}),request:vi.fn(async()=>{}),release:vi.fn(),peek:()=>ready(3), subscribe:vi.fn((cb:(event:Change)=>void)=>{changed=cb;return vi.fn();})};
    const context = {clearRect:vi.fn(), save:vi.fn(), restore:vi.fn()};
    const canvas = {width:200,height:200,clientWidth:200,clientHeight:200,getContext:()=>context,dataset:{}};
    const controller = createAppearancePaperdoll({loader,lookApi,canvas,requestFrame:(cb:(tick:number)=>void)=>{callbacks.set(++id,cb);return id;},cancelFrame:(n:number)=>callbacks.delete(n),fit:{fitLayout:()=>({scale:1,left:0,top:0})}});
    await controller.update({look,action:'stand',dir:0});
    expect(loader.request).not.toHaveBeenCalled(); // hidden by default
    await controller.setVisible(true);
    expect(loader.request).toHaveBeenLastCalledWith('paperdoll',expect.any(Array),expect.any(Number));
    expect(callbacks.size).toBe(1);
    controller.setVisible(false);
    expect(loader.release).toHaveBeenLastCalledWith('paperdoll'); expect(callbacks.size).toBe(0);
    changed({consumer:'paperdoll',generation:-1}); expect(callbacks.size).toBe(0);
    expect(controller.draw(100).commands).toEqual([]);
    controller.destroy();
  });
});

// G8L-211 ranking cards: one shared transform for body+hair+headgear (RBL Entity anchors) and an opt-in ground shadow at the feet.
describe('shared drawing: head layers on one anchor, opt-in feet shadow', () => {
  const withAnchor = (anchor: number[], l = [layer(0, 4, 5)]) => {
    const value = ready(1, 4, anchor); value.objects[0].meta.groups.stand.d[0].f[0].l = l; return value;
  };
  it('hair and headgear both exist and sit at body anchor minus their own anchor (same head attach point)', async () => {
    const { buildAppearanceScene } = await import(modulePath);
    const plan = [{role: 'body', value: withAnchor([10, 20], [])}, {role: 'hair', value: withAnchor([1, 2])}, {role: 'headTop', value: withAnchor([2, 3])}];
    const commands = buildAppearanceScene({plan, profile, action: 'stand', dir: 0}).commands;
    expect(commands.map((c: {role: string}) => c.role)).toEqual(['hair', 'headTop']);
    expect(commands).toMatchObject([{role: 'hair', x: 4 + 10 - 1, y: 5 + 20 - 2}, {role: 'headTop', x: 4 + 10 - 2, y: 5 + 20 - 3}]);
  });
  const run = async (options: {shadow?: boolean}) => {
    const { createAppearancePaperdoll } = await import(modulePath);
    const body = ready(3), calls: unknown[][] = [];
    const loader = {snapshot:()=>({root}),request:vi.fn(async()=>{}),release:vi.fn(),peek:(key:{kind:string})=>key.kind==='body' ? body : {status:'missing'},subscribe:()=>()=>{}};
    const gradient = {addColorStop: vi.fn()};
    const ctx = {clearRect:vi.fn(),save:vi.fn(),restore:vi.fn(),translate:vi.fn((...a:unknown[])=>calls.push(['translate',...a])),rotate:vi.fn(),scale:vi.fn((...a:unknown[])=>calls.push(['scale',...a])),drawImage:vi.fn(),
      createRadialGradient:vi.fn(()=>gradient),beginPath:vi.fn(),arc:vi.fn(),fill:vi.fn(),globalAlpha:1};
    const canvas = {width:96,height:154,clientWidth:96,clientHeight:154,getContext:()=>ctx,dataset:{}};
    const fit = {fitLayout:vi.fn(()=>({left:10,top:20,scale:2,shadow:{centerX:50,centerY:60,width:40,height:12}}))};
    const controller = createAppearancePaperdoll({loader,lookApi,canvas,fit,ownRaf:false,...options});
    await controller.update({look}); await controller.setVisible(true); controller.draw(100); controller.destroy();
    return {ctx, calls};
  };
  it('update() resolves with the final status even when a visibility toggle supersedes it mid-load', async () => {
    const { createAppearancePaperdoll } = await import(modulePath);
    const gates: (() => void)[] = []; let calls = 0;
    const body = ready(3);
    const loader = {snapshot:()=>({root}),request:vi.fn(async(_c:string,needs:unknown[])=>{ if (needs.length) await new Promise<void>(resolve => { gates[calls++] = resolve; }); }),release:vi.fn(),peek:()=>body,subscribe:()=>()=>{}};
    const canvas = {width:96,height:154,clientWidth:96,clientHeight:154,getContext:()=>({clearRect:vi.fn()}),dataset:{}};
    const controller = createAppearancePaperdoll({loader,lookApi,canvas,fit:{fitLayout:()=>({scale:1,left:0,top:0})},ownRaf:false});
    await controller.setVisible(true);
    let done = false; const updated = controller.update({look}).then(() => { done = true; });
    await Promise.resolve(); await Promise.resolve();
    void controller.setVisible(false); const again = controller.setVisible(true);   // supersedes the pending refresh
    await Promise.resolve(); await Promise.resolve();
    gates[0](); await new Promise(r => setTimeout(r, 0));
    expect(done).toBe(false);                 // the stale run finished, the newest has not
    gates[1](); await Promise.all([updated,again]);
    expect(controller.status).toBe('ready');
    controller.destroy();
  });
  it('shadow:true paints an ellipse centred on the layout feet point before the sprite layers', async () => {
    const {ctx, calls} = await run({shadow: true});
    expect(ctx.fill).toHaveBeenCalledTimes(1);
    expect(calls[0]).toEqual(['translate', 50, 60]);
    expect(calls[1]).toEqual(['scale', 20, 6]);
    expect(ctx.drawImage.mock.invocationCallOrder[0]).toBeGreaterThan(ctx.fill.mock.invocationCallOrder[0]);
  });
  it('shadow is opt-in: other pages (select, equipment) draw no canvas shadow', async () => {
    expect((await run({})).ctx.fill).not.toHaveBeenCalled();
  });
});
