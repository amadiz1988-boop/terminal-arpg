import { describe, expect, it, vi } from 'vitest';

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
