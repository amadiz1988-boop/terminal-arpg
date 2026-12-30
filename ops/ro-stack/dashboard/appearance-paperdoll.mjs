import { createAppearanceLoader } from './appearance-loader.mjs';
import { attackGroupFor } from './appearance-attack-group.mjs';
import { weaponSprites, shieldSprite } from './appearance-weapon-sprite.mjs';

// LOOK-CONTRACT §1.2: Native effective packet values, never equipment priority.
const LOOK_FIELDS = ['job','hair','weapon','shield','headBottom','headTop','headMid','hairColor','clothesColor','robe','sex','body'];
const HEAD = new Set(['hair','headTop','headMid','headBottom']);
const EQUIPMENT = new Set(['headTop','headMid','headBottom','robe','weapon','weaponTrail','shield']);
// Legacy's entity bounding rect is body-only (EntityRender.js renderLayer `type === 'body'`): the weapon, its trail and the shield never
// move the anchor or the fit, they may overflow or be cropped.
// Deviation from Legacy (full alpha): the swing arc is a large opaque sprite, at full strength it whitens the torso it crosses.
const TRAIL_ALPHA = 0.5;
const OUTSIDE_BOUNDS = new Set(['weapon','weaponTrail','shield']);
const ACTIONS = new Set(['stand','walk','sit','attack','attack2','attack3']);
export function normalizeAppearanceLook(input) {
  const look = Array.isArray(input) && input.length === 12 ? Object.fromEntries(LOOK_FIELDS.map((k,i) => [k,input[i]])) : input;
  if (!look || !LOOK_FIELDS.every(k => Number.isSafeInteger(look[k]) && look[k] >= 0) || look.sex > 1 || look.body > 1) return null;
  return Object.fromEntries(LOOK_FIELDS.map(k => [k,look[k]]));
}

/** The pack group a state's action plays. 'attack' is Legacy's ATTACK -> ATTACK1/2/3 by weapon (EntityAction.js:94-112), never READYFIGHT. */
export function appearanceAction(input, lookApi, action) {
  if (action !== 'attack') return action;
  const look = normalizeAppearanceLook(input);
  if (!look || !lookApi?.lookAsset) return action;
  const weaponType = look.weapon === 0 ? 0 : lookApi.lookAsset('weapon',look.weapon)?.weaponType;
  return attackGroupFor({job:look.job,sex:lookApi.lookAsset('sex',look.sex)?.spriteId,weaponType});
}

// Job ids A0 may not carry a body for -> the job whose body they use (scripts/data/ro-job-table.json "base").
const JOB_FALLBACK = {
  // job-table:begin fallback
  4001: 0,
  4002: 1,
  4003: 2,
  4004: 3,
  4005: 4,
  4006: 5,
  4007: 6,
  4008: 7,
  4009: 8,
  4010: 9,
  4011: 10,
  4012: 11,
  4013: 12,
  4014: 7,
  4015: 14,
  4016: 15,
  4017: 16,
  4018: 17,
  4019: 18,
  4020: 19,
  4021: 20,
  4022: 14,
  4047: 4046,
  4049: 4046,
  4054: 7,
  4055: 9,
  4056: 11,
  4057: 8,
  4058: 10,
  4059: 12,
  4060: 7,
  4061: 9,
  4062: 11,
  4063: 8,
  4064: 10,
  4065: 12,
  4066: 14,
  4067: 16,
  4068: 19,
  4069: 20,
  4070: 15,
  4071: 18,
  4072: 17,
  4073: 14,
  4074: 16,
  4075: 19,
  4076: 20,
  4077: 15,
  4078: 18,
  4079: 17,
  4080: 7,
  4081: 7,
  4082: 14,
  4083: 14,
  4084: 11,
  4085: 11,
  4086: 10,
  4087: 10,
  // job-table:end fallback
};
/** root.jobMap key for a job id. A job the root has no body for (mount views, jobs added after the pack was built)
 * draws its lineage job (job-table `base`): never a floating hat. Ids outside the table still have no body. */
export function resolveJobKey(root, jobId) {
  const map = root?.jobMap;
  if (!map || !Number.isSafeInteger(jobId)) return undefined;
  for (const id of [jobId, JOB_FALLBACK[jobId]]) if (id !== undefined && Object.hasOwn(map, id)) return map[id];
  return undefined;
}

/** Pure look→needs adapter; only the injected shared look API interprets value spaces. */
export function resolveAppearance(input, root, lookApi, {action = 'stand', dir = 0, leftItemId} = {}) {
  const needs = [], plan = [], missing = [], shards = new Set();
  const look = normalizeAppearanceLook(input);
  if (!look || !root || !lookApi?.lookAsset || !ACTIONS.has(action)) return {needs, plan, missing, shards:[]};
  const values = Object.fromEntries(LOOK_FIELDS.map(k => [k,lookApi.lookAsset(k,look[k],k === 'shield' ? {leftItemId} : undefined)]));
  if (values.job.invisible) return {needs, plan, missing, shards:[]};
  const sex = values.sex.valid !== false && values.sex.found ? (values.sex.spriteId === 1 ? 'male' : values.sex.spriteId === 0 ? 'female' : null) : null;
  if (!sex) return {needs, plan, missing:[{role:'sex',diagnosticCode:'INVALID_LOOK_VALUE'}], shards:[]};
  const job = values.job.found ? resolveJobKey(root, values.job.spriteId) : undefined;
  function add(role, key, value = values[role]) {
    if (value?.valid === false || !value?.found || key.id === undefined || key.id === null) { missing.push({role,diagnosticCode:value?.diagnosticCode ?? 'MISSING_RO_ASSET'}); return; }
    const need = {...key,sex,group:action,dir};
    needs.push(need); plan.push({role,need});
    const rel = key.kind === 'body' || key.kind === 'robe' ? root.shards.jobsex[`${key.kind === 'body' ? key.id : key.job}-${sex}`]
      : key.kind === 'weapon' || key.kind === 'shield' ? root.shards[key.kind]?.[`${key.job}-${sex}`] // U4d: keyed by sprite dir + class + sex
      : root.shards[key.kind]?.find(([,lo,hi]) => key.id >= lo && key.id <= hi)?.[0];
    if (rel) shards.add(rel);
  }
  // body2 has no producer key in A0: omit, never silently use the base costume.
  if (look.body === 0 && values.clothesColor.found) add('body',{kind:'body',id:job,color:values.clothesColor.spriteId},values.job);
  else missing.push({role:'body',diagnosticCode:'MISSING_RO_ASSET'});
  const hairMap = root.schema !== 'ro-appearance-root-v1' ? root.hairMap[sex === 'male' ? 'M' : 'F'] : root.hairMap;
  if (values.hairColor.found) add('hair',{kind:'hair',id:hairMap?.[values.hair.spriteId],color:values.hairColor.spriteId});
  for (const role of ['headMid','headTop','headBottom']) if (look[role] !== 0) add(role,{kind:'head',id:values[role].spriteId});
  if (look.robe !== 0 && job) add('robe',{kind:'robe',id:values.robe.spriteId,job});
  // Weapon, its trail (Legacy getWeaponTrail) and shield: the file is picked by the raw job id (WeaponJobTable), not the body job key.
  const jobId = values.job.found ? values.job.spriteId : undefined;
  const leftIsWeapon = look.shield !== 0 && values.shield.assetKind === 'weapon';
  if (look.weapon !== 0 && jobId !== undefined) {
    const sprites = weaponSprites({job:jobId,weapon:values.weapon,left:leftIsWeapon ? values.shield : null});
    if (sprites.weapon) add('weapon',sprites.weapon,values.weapon); else missing.push({role:'weapon',diagnosticCode:'MISSING_RO_ASSET'});
    if (sprites.trail) add('weaponTrail',sprites.trail,values.weapon);
  }
  if (look.shield !== 0 && !leftIsWeapon && jobId !== undefined) {
    const sprite = shieldSprite({job:jobId,view:values.shield.spriteId});
    if (sprite) add('shield',sprite,values.shield); else missing.push({role:'shield',diagnosticCode:'MISSING_RO_ASSET'});
  }
  return {needs,plan,missing,shards:[...shards]};
}

/** RBL EntityRender.calcAnimation:918–1043, including idle doridori thirds. */
export function selectAppearanceFrame({role,action,count,interval,tick,headDir = 0,bodyFrame = 0,profile}) {
  if (!(count > 0)) return -1;
  const idle = action === 'stand' || action === 'sit';
  if (idle && (role === 'body' || role === 'robe')) return Math.min(headDir,count - 1);
  if (idle && HEAD.has(role)) {
    const animCount = Math.max(1,Math.floor(count / 3));
    const phase = Math.floor(Math.max(0,tick) / Math.max(1,interval * profile.msPerTick)) % animCount;
    return Math.min(count - 1,animCount * Math.min(2,headDir) + phase);
  }
  return Math.min(bodyFrame,count - 1);
}
function directionFor(value,action,dir) {
  if (value?.status !== 'ready') return null;
  for (const object of value.objects) {
    const directions = object.meta.groups[action]?.d;
    if (!directions) continue;
    if (object.meta.v === 2) { if (object.meta.group === action && object.meta.dir === dir) return {object,direction:directions[0]}; }
    else if (directions[dir]) return {object,direction:directions[dir]};
  }
  return null;
}
function resolvedParts({plan,action,dir,headDir = 0,tick = 0,profile,indices}) {
  const available = plan.map(p => ({...p,...directionFor(p.value,action,dir)})).filter(p => p.direction?.f.length);
  const body = available.find(p => p.role === 'body');
  const bodyCount = body?.direction.f.length ?? 1;
  const bodyPhase = Math.floor(Math.max(0,tick) / Math.max(1,(body?.direction.iv ?? 4) * profile.msPerTick)) % bodyCount;
  return available.map(p => {
    const index = indices?.[p.role] ?? selectAppearanceFrame({role:p.role,action,count:p.direction.f.length,interval:p.direction.iv,tick,headDir,bodyFrame:bodyPhase,profile});
    return {...p,index,frame:p.direction.f[index]};
  });
}
function commandFor(part, layer, target) {
  const [idx,type,x,y,mirror,scaleX,scaleY,rotation,color = [255,255,255,255]] = layer;
  if (idx < 0) return null;
  const spriteIndex = idx + (type ? part.object.sprite.indexedCount : 0);
  const sprite = part.object.sprite.frames[spriteIndex];
  if (!sprite?.width || !sprite?.height) return null;
  // RBL main parts keep authored coordinates; only heads attach to the body target.
  const own = HEAD.has(part.role) ? part.frame.a : null;
  target ??= [0,0];
  return {role:part.role,frame:part.index,image:part.object.images?.[spriteIndex],sprite,
    x:x + (own ? target[0] - own[0] : 0), y:y + (own ? target[1] - own[1] : 0),
    mirror:Boolean(mirror),scaleX,scaleY,rotation,color};
}
export function buildAppearanceScene(options) {
  const {profile,action,dir,showEquipment = true} = options;
  const parts = resolvedParts(options), body = parts.find(p => p.role === 'body'), commands = [];
  const frames = Object.fromEntries(parts.map(p => [p.role,p.index]));
  // Legacy draws the shield first while the entity faces 1 < direction < 6 and last otherwise (vendor/rbl/Renderer/Entity/EntityRender.js:366,
  // 408-411 `behind`, :456-458).
  const order = dir > 1 && dir < 6 ? ['shield',...profile.order.filter(pass => pass !== 'shield')] : profile.order;
  for (const pass of order) for (const part of parts) {
    if (!showEquipment && EQUIPMENT.has(part.role)) continue;
    let layers = part.frame.l;
    if (pass === 'headBack') { if (!part.role.startsWith('head')) continue; layers = layers.slice(0,part.frame.s ?? 0); }
    else if (pass.startsWith('robe:')) { if (part.role !== 'robe' || part.value.entry.pass?.[action]?.[dir] !== pass.slice(-1)) continue; }
    else { if (part.role !== pass && !(pass === 'weapon' && part.role === 'weaponTrail')) continue; if (part.role.startsWith('head')) layers = layers.slice(part.frame.s ?? 0); }
    for (const layer of layers) { const command = commandFor(part,layer,body?.frame.a); if (command) commands.push(command); }
  }
  return {commands,frames};
}
function growBounds(bounds,c) {
  const angle = c.rotation * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  for (const x of [-c.sprite.width/2,c.sprite.width/2]) for (const y of [-c.sprite.height/2,c.sprite.height/2]) {
    const sx = x * c.scaleX * (c.mirror ? -1 : 1), sy = y * c.scaleY;
    const px = c.x + sx*cos - sy*sin, py = c.y + sx*sin + sy*cos;
    bounds.left = Math.min(bounds.left,px); bounds.right = Math.max(bounds.right,px);
    bounds.top = Math.min(bounds.top,py); bounds.bottom = Math.max(bounds.bottom,py);
  }
}
/** Union every authored layer frame in the current action/direction. Independent clocks
 * may align any head frame with any body frame; the union reserves all such anchors. */
export function measureAppearanceBounds(options) {
  const {action,dir} = options, bounds = {left:Infinity,right:-Infinity,top:Infinity,bottom:-Infinity};
  const parts = resolvedParts(options), bodyFrames = parts.find(p => p.role === 'body')?.direction.f ?? [];
  const anchors = bodyFrames.map(f => f.a ?? [0,0]);
  // Only anchor extrema matter for a union; avoid a frames×frames fit scan.
  const bodies = anchors.length ? [
    {a:[Math.min(...anchors.map(a => a[0])),Math.min(...anchors.map(a => a[1]))]},
    {a:[Math.max(...anchors.map(a => a[0])),Math.max(...anchors.map(a => a[1]))]},
  ] : [null];
  for (const part of parts) for (let index = 0; index < part.direction.f.length; index++) {
    if (OUTSIDE_BOUNDS.has(part.role)) break;
    const frame = part.direction.f[index];
    for (const body of bodies) for (const layer of frame.l) {
      if (part.role === 'robe' && !part.value.entry.pass?.[action]?.[dir]) continue;
      // Authors hide a layer with alpha 0, often parked 300px under the feet (58 headgears, side and back views): it takes no room.
      const c = commandFor({...part,index,frame},layer,body?.a); if (c && c.color[3] !== 0) growBounds(bounds,c);
    }
  }
  return Number.isFinite(bounds.left) ? bounds : null;
}
/** One box for all eight directions, measured from the soles (`feet`: the body's lowest edge, up to 7px apart between the front and the
 * back), so a turn changes neither the scale nor the floor line. A sheet split per direction only adds the direction that is loaded (four
 * headgears in the whole pack). */
export function measureTurnBounds(options) {
  const body = options.plan.filter(p => p.role === 'body'), feet = [];
  let all = null;
  for (let dir = 0; dir < 8; dir++) {
    const b = measureAppearanceBounds({...options,dir}); if (!b) continue;
    const y = feet[dir] = measureAppearanceBounds({...options,plan:body,dir})?.bottom ?? 0;
    all = {left:Math.min(all?.left ?? b.left,b.left),right:Math.max(all?.right ?? b.right,b.right),
      top:Math.min(all?.top ?? Infinity,b.top - y),bottom:Math.max(all?.bottom ?? -Infinity,b.bottom - y)};
  }
  return all && {...all,feet};
}

// Decode exactly once inside the loader's ledger. ImageBitmap.close is owned by LRU.
export async function decodeAppearanceImage(frame) {
  return createImageBitmap(new ImageData(frame.rgba,frame.width,frame.height));
}
// One tinted canvas per (frame image, colour), built once and never resized or redrawn: Safari defers drawImage from a canvas source, so a
// shared scratch that is rewritten between layers loses or mixes layers. Borrowed from vendor/rbl/Renderer/SpriteRenderer.js:300-335
// (getFrameCanvas; MAX_COLORS_PER_PALETTE = 8 per frame, oldest dropped) and the :323-327 comment.
const TINTED = new WeakMap(), MAX_TINTS_PER_IMAGE = 8;
function tintedCanvas(c,createCanvas) {
  let byColor = TINTED.get(c.image);
  if (!byColor) TINTED.set(c.image,byColor = new Map());
  const key = c.color.slice(0,3).join(',');
  let canvas = byColor.get(key);
  if (!canvas) {
    if (byColor.size >= MAX_TINTS_PER_IMAGE) byColor.delete(byColor.keys().next().value);
    canvas = createCanvas(); canvas.width = c.sprite.width; canvas.height = c.sprite.height;
    const tint = canvas.getContext('2d'); tint.drawImage(c.image,0,0); tint.globalCompositeOperation = 'multiply';
    tint.fillStyle = `rgb(${key})`; tint.fillRect(0,0,canvas.width,canvas.height);
    tint.globalCompositeOperation = 'destination-in'; tint.drawImage(c.image,0,0);
    byColor.set(key,canvas);
  }
  return canvas;
}
/** createCanvas returns a NEW blank canvas per call (document / OffscreenCanvas); it is kept in the tint cache above. */
/** snap=false keeps the authored fractional origin and -w/2 (the raw atlas renderer's own geometry, appearance-raw-worker.mjs). */
export function paintCommand(ctx,c,createCanvas,snap = true) {
  if (!c.image) return;
  // Legacy truncates the layer origin, then offsets by -size >> 1 (vendor/rbl/Renderer/SpriteRenderer.js:345-347,383-386), so an
  // odd-sized frame sits at floor(-w/2), not -w/2.
  ctx.save(); ctx.translate(snap ? c.x | 0 : c.x,snap ? c.y | 0 : c.y); ctx.rotate(c.rotation * Math.PI/180);
  // The trail is an opaque palette sprite; drawn over the body it would hide it, so it uses Legacy's additive blend (SpriteRenderer.js:48-49
  // `isBlendModeOne`: SRC_ALPHA, ONE), which only brightens what is under it.
  const trail = c.role === 'weaponTrail';
  if (trail) ctx.globalCompositeOperation = 'lighter';
  ctx.scale(c.scaleX * (c.mirror ? -1 : 1),c.scaleY); ctx.globalAlpha = c.color[3]/255 * (trail ? TRAIL_ALPHA : 1);
  const image = c.color.slice(0,3).some(v => v !== 255) ? tintedCanvas(c,createCanvas) : c.image;
  ctx.drawImage(image,snap ? -c.sprite.width >> 1 : -c.sprite.width/2,snap ? -c.sprite.height >> 1 : -c.sprite.height/2);
  ctx.restore();
}

/** Same radial ellipse as the equipment window's .paperdoll-shadow (game-glass.css), centred on the feet anchor. */
export function paintShadow(ctx,box) {
  const {centerX,centerY,width,height} = box;
  ctx.save(); ctx.translate(centerX,centerY); ctx.scale(width / 2,height / 2);
  const gradient = ctx.createRadialGradient(0,0,0,0,0,1);
  gradient.addColorStop(0,'rgba(20,30,45,0.45)'); gradient.addColorStop(1,'rgba(20,30,45,0)');
  ctx.fillStyle = gradient; ctx.beginPath(); ctx.arc(0,0,1,0,Math.PI * 2); ctx.fill(); ctx.restore();
}

/** Only paperdoll owns this controller. Hidden starts with no pin, fetch, or RAF. */
export function createAppearancePaperdoll({loader,lookApi,canvas,fit = globalThis.RoPaperdollFit,document:documentRef = globalThis.document,onStatusChange = () => {},turn = false,
  fine = false,shadow = false,requestFrame = cb => globalThis.requestAnimationFrame(cb),cancelFrame = id => globalThis.cancelAnimationFrame(id),ownRaf = true} = {}) {
  let visible = false, destroyed = false, generation = 0, raf = null, state = {}, signature = '', plan = [], profile, bounds, startedAt = null, painted = false, pending = false;
  const ctx = canvas.getContext('2d');
  let status = 'hidden';
  const setStatus = next => { status = next; onStatusChange(next); };
  const createCanvas = () => documentRef.createElement('canvas');
  const wake = () => { if (ownRaf && visible && !destroyed && bounds && raf === null) raf = requestFrame(tick => { raf = null; draw(tick); wake(); }); };
  const live = () => ({...state,action:appearanceAction(state.look,lookApi,state.action)});
  function clear() { ctx.clearRect(0,0,canvas.width,canvas.height); painted = false; }
  function materialize() {
    plan = plan.map(p => ({...p,value:loader.peek(p.need)}));
    const options = {plan,profile,...live(),tick:0};
    const bodyReady = profile && buildAppearanceScene(options).commands.some(c => c.role === 'body' && c.image);
    bounds = profile ? (turn ? measureTurnBounds : measureAppearanceBounds)(options) : null;
    if (!bounds) clear();
    setStatus(bodyReady || state.look?.job === 32767 ? 'ready' : 'unavailable');
  }
  // While a new direction or look is on its way the last picture stays: it is replaced once, whole.
  const waiting = () => pending && painted;
  const unsubscribe = loader.subscribe(event => {
    if (event.consumer !== 'paperdoll' || event.generation !== generation || !visible || destroyed || waiting()) return;
    materialize(); wake();
  },event => { if (event.consumer === 'paperdoll' && event.generation === generation && visible && !waiting()) { materialize(); wake(); } });
  // A newer refresh (visibility, resize, look change) supersedes an older one, which then returns early; callers that need
  // the final status wait for the newest run via settled().
  let inflight = Promise.resolve();
  const refresh = () => (inflight = refreshOnce());
  const settled = async () => { let seen; do { seen = inflight; await seen; } while (seen !== inflight); };
  async function refreshOnce() {
    const current = ++generation;
    plan = []; bounds = null; pending = true;
    if (raf !== null) { cancelFrame(raf); raf=null; }
    if (!visible || destroyed || !normalizeAppearanceLook(state.look)) { clear(); loader.release('paperdoll'); setStatus(visible ? 'unavailable' : 'hidden'); return; }
    setStatus('loading');
    if (!loader.snapshot().root) await loader.request('paperdoll',[],current);
    if (!visible || destroyed || current !== generation) return;
    const root = loader.snapshot().root; if (!root) { clear(); setStatus('unavailable'); return; }
    profile = root.profile;
    const resolved = resolveAppearance(state.look,root,lookApi,live()); plan = resolved.plan;
    await loader.request('paperdoll',resolved.needs,current);
    if (!visible || destroyed || current !== generation) return;
    pending = false; materialize(); wake();
  }
  function draw(tick) {
    if (!visible || destroyed || !profile || !bounds) return {commands:[],frames:{}};
    clear();
    if (startedAt === null) startedAt = tick;
    const scene = buildAppearanceScene({plan,profile,...live(),tick:tick-startedAt});
    const width = canvas.clientWidth || canvas.width, height = canvas.clientHeight || canvas.height;
    if (canvas.width !== width || canvas.height !== height) {canvas.width=width;canvas.height=height;}
    const layout = fit.fitLayout(bounds,width,height,{x:0,y:0},fit.SHADOW,fine ? 'fine' : Boolean(globalThis.matchMedia?.(turn === 'phone' ? '(max-width: 720px), (max-height: 560px)' : '(max-width: 720px)').matches) && (turn ? 'turn' : true));
    // Ground shadow under the feet origin (RBL Entity draws it at the same anchor); fitLayout already reserved its box.  The select
    // portrait ('fine') shares this same painter (#700) instead of a CSS ellipse.
    if (shadow) paintShadow(ctx,layout.shadow);
    ctx.save(); ctx.imageSmoothingEnabled = false; ctx.translate(layout.left,layout.top - Math.round((bounds.feet?.[state.dir] ?? 0) * layout.scale)); ctx.scale(layout.scale,layout.scale);
    for (const c of scene.commands) paintCommand(ctx,c,createCanvas);
    ctx.restore();
    painted = true;
    canvas.dataset.appearanceFrames = JSON.stringify(scene.frames);
    return scene;
  }
  return {draw,get status() { return status; },async update(next) {
    state = {action:'stand',dir:0,headDir:0,...state,...next};
    const key = JSON.stringify([normalizeAppearanceLook(state.look),state.action,state.dir,state.headDir,state.leftItemId]);
    if (key === signature) return; signature = key; startedAt = null;
    await refresh(); await settled();
  },async setVisible(value) {
    value = Boolean(value); if (value === visible || destroyed) return;
    visible = value; startedAt = null;
    if (!visible) { generation++; loader.release('paperdoll'); plan=[];bounds=null;clear(); if (raf !== null) cancelFrame(raf);raf=null;setStatus('hidden'); }
    else {await refresh();wake();}
  },destroy() { visible=false;destroyed=true;generation++;if(raf !== null)cancelFrame(raf);raf=null;loader.release('paperdoll');unsubscribe();plan=[];bounds=null;clear(); }};
}

export function appearanceRootUrl(documentRef = globalThis.document) {
  const links = documentRef.querySelectorAll('link[rel="preload"][as="fetch"]');
  return [...links].map(link => link.href).find(href => /\/ro\/client\/appearance\/root\.[a-f0-9]{16}\.json$/.test(new URL(href,documentRef.baseURI).pathname)) ?? null;
}
export function createBrowserAppearancePaperdoll({lookApi,canvas,rootUrl = appearanceRootUrl(),...options}) {
  return createAppearancePaperdoll({loader:createAppearanceLoader({rootUrl,decode:decodeAppearanceImage}),lookApi,canvas,...options});
}

/** Visibility observers touch presentation and static pins only, never game state. */
export function mountAppearancePaperdoll({lookApi,document:documentRef = globalThis.document,window:windowRef = globalThis.window,
  stageSelector = '#paperdollStage',canvasSelector = '#paperdollAppearance',unavailableMessage,stage: stageElement,fine = false,turn = false,shadow = false} = {}) {
  const rootUrl = appearanceRootUrl(documentRef), stage = stageElement ?? documentRef.querySelector(stageSelector);
  if (!rootUrl || !stage) return null;
  let canvas = stage.querySelector(canvasSelector);
  if (!canvas) {
    canvas = documentRef.createElement('canvas'); if (canvasSelector[0] === '#') canvas.id = canvasSelector.slice(1); else canvas.className = canvasSelector.slice(1); stage.append(canvas);
  }
  canvas.hidden = false;
  stage.classList.remove('showcase-fallback');
  stage.style.backgroundImage = '';
  for (const legacy of stage.querySelectorAll('#paperdollSprite,#paperdollBody,.ranking-character-layer')) {
    legacy.style.display = 'none';
    if (legacy.tagName === 'IMG') { legacy.removeAttribute('src'); legacy.onerror = null; }
  }
  Object.assign(canvas.style,{position:'absolute',inset:'0',width:'100%',height:'100%',imageRendering:'pixelated'});
  let notice;
  if (unavailableMessage) {
    notice = documentRef.createElement('span'); notice.dataset.appearanceNotice = '';
    notice.textContent = unavailableMessage; stage.append(notice);
    Object.assign(notice.style,{position:'absolute',top:'12px',left:'20%',width:'60%',fontSize:'10px',lineHeight:'1.5',whiteSpace:'normal',textAlign:'center'});
  }
  const onStatusChange = status => {
    if (!notice) return;
    notice.hidden = status === 'ready';
    stage.setAttribute('aria-label',status === 'ready' ? '角色紙娃娃' : `角色${unavailableMessage}`);
  };
  onStatusChange('hidden');
  const controller = createBrowserAppearancePaperdoll({rootUrl,lookApi,canvas,document:documentRef,fit:windowRef.RoPaperdollFit,onStatusChange,fine,turn,shadow});
  let intersecting = true;
  const syncVisibility = () => controller.setVisible(!documentRef.hidden && intersecting && stage.getClientRects().length > 0 && !stage.closest('.hidden,[hidden]'));
  const intersection = new windowRef.IntersectionObserver(entries => {
    intersecting = entries[0]?.isIntersecting ?? false; void syncVisibility();
  });
  intersection.observe(stage);
  const mutation = new windowRef.MutationObserver(() => { void syncVisibility(); });
  for (let node = stage; node; node = node.parentElement) mutation.observe(node,{attributes:true,attributeFilter:['class','hidden','style']});
  const resize = new windowRef.ResizeObserver(() => controller.draw(windowRef.performance.now()));
  resize.observe(canvas.parentElement);
  documentRef.addEventListener('visibilitychange',syncVisibility);
  void syncVisibility();
  return {active:true,get status() { return controller.status; },update:next => controller.update(next),draw:controller.draw,destroy() {
    controller.destroy();intersection.disconnect();mutation.disconnect();resize.disconnect();documentRef.removeEventListener('visibilitychange',syncVisibility);
  }};
}
