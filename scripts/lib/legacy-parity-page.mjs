/* eslint-env browser */
/* oxlint-disable typescript/unbound-method -- the flush model wraps CanvasRenderingContext2D / HTMLCanvasElement methods and applies them to their own receiver */
// G8L-211 G4: the browser half of the paperdoll pixel parity (served by scripts/lib/legacy-parity-paperdoll.mjs as /g4/page.mjs; never imported
// from node). Legacy's vendored tree is under /rbl/, the dashboard under /dash/.
// Legacy's graph has import cycles: enter it where Legacy's own engine does (the order of test-g211-rbl-vendor.mjs's smoke), then take the parts.
await import('/rbl/Engine/MapEngine/Entity.js');
await import('/rbl/Renderer/MapRenderer.js');
const load = async path => (await import(path)).default;
const [Entity, SpriteRenderer, Renderer, Camera, Thread, Client, Sprite, Action, DB, HatTable, RobeTable] = await Promise.all(['Renderer/Entity/Entity.js',
  'Renderer/SpriteRenderer.js', 'Renderer/Renderer.js', 'Renderer/Camera.js', 'Core/Thread.js', 'Core/Client.js', 'Loaders/Sprite.js', 'Loaders/Action.js',
  'DB/DBManager.js', 'DB/Items/HatTable.js', 'DB/Items/RobeTable.js'].map(path => load(`/rbl/${path}`)));
const { buildAppearanceScene, paintCommand, decodeAppearanceImage, appearanceAction } = await import('/dash/appearance-paperdoll.mjs');
const { parseAppearancePack, PROFILE } = await import('/dash/appearance-pack.mjs');

const NOW = 1e12, realNow = Date.now;
let st = null, ORIGIN = null;

// ---- iOS flush model -------------------------------------------------------------------------------------------------------------------
// WebKit records 2D commands and runs them at flush; a canvas used as a drawImage source is read then, so a source rewritten or resized after
// the call (same frame) gives its later pixels or none. Legacy states it at SpriteRenderer.js:345-350 and therefore caches one canvas per
// frame / palette / colour (:323-335). Model: in 'deferred' mode every 2D command is queued per context; a context runs at the end of the frame
// or when it is read (getImageData); running a drawImage first runs the source canvas's own queue; resizing a canvas drops its queue.
const C2D = CanvasRenderingContext2D.prototype, queues = new Map(), shadow = new Map(), ctxOf = new WeakMap(), real = {};
let flushMode = 'immediate';
const queueOf = ctx => queues.get(ctx) ?? queues.set(ctx, []).get(ctx);
const realGetContext = HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.getContext = function getContext(...args) {
  const ctx = realGetContext.apply(this, args);
  if (ctx instanceof CanvasRenderingContext2D) ctxOf.set(this, ctx);
  return ctx;
};
for (const m of ['drawImage', 'fillRect', 'clearRect', 'strokeRect', 'putImageData', 'save', 'restore', 'translate', 'rotate', 'scale', 'setTransform', 'transform',
  'resetTransform', 'beginPath', 'closePath', 'moveTo', 'lineTo', 'arc', 'ellipse', 'rect', 'fill', 'stroke', 'fillText', 'strokeText', 'clip']) {
  real[m] = C2D[m];
  C2D[m] = function command(...args) {
    if (flushMode !== 'deferred') return real[m].apply(this, args);
    queueOf(this).push(['m', m, args]);
    return undefined;
  };
}
for (const p of ['globalAlpha', 'globalCompositeOperation', 'fillStyle', 'strokeStyle', 'imageSmoothingEnabled', 'filter', 'lineWidth', 'font', 'textAlign', 'textBaseline']) {
  const d = Object.getOwnPropertyDescriptor(C2D, p);
  Object.defineProperty(C2D, p, { configurable: true,
    get() { const s = shadow.get(this); return s && p in s ? s[p] : d.get.call(this); },
    set(value) {
      if (flushMode !== 'deferred') { d.set.call(this, value); return; }
      (shadow.get(this) ?? shadow.set(this, {}).get(this))[p] = value;
      queueOf(this).push(['p', d, value]);
    } });
}
function flush(ctx) {
  const queue = queues.get(ctx);
  if (!queue) return;
  queues.delete(ctx); shadow.delete(ctx);
  for (const op of queue) {
    if (op[0] === 'p') { op[1].set.call(ctx, op[2]); continue; }
    const [, m, args] = op;
    if (m === 'drawImage' && args[0] instanceof HTMLCanvasElement) {
      const source = ctxOf.get(args[0]);
      if (source) flush(source);
      try { real.drawImage.apply(ctx, args); } catch { /* a 0x0 source canvas draws nothing */ }
    } else real[m].apply(ctx, args);
  }
}
const realGetImageData = C2D.getImageData;
C2D.getImageData = function getImageData(...args) { flush(this); return realGetImageData.apply(this, args); };
for (const p of ['width', 'height']) {
  const d = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, p);
  Object.defineProperty(HTMLCanvasElement.prototype, p, { configurable: true, get: d.get,
    set(value) { const ctx = ctxOf.get(this); if (ctx) { queues.delete(ctx); shadow.delete(ctx); } d.set.call(this, value); } });
}
function frame(mode, draw) {
  flushMode = mode;
  try { draw(); } finally { for (const ctx of Array.from(queues.keys())) flush(ctx); flushMode = 'immediate'; }
}

// ---- both painters -----------------------------------------------------------------------------------------------------------------------
const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
async function setup({ wire, IDS, ROLES, pass, origin }) {
  ORIGIN = origin;
  Object.assign(HatTable, { [IDS.headTop]: '_g4top', [IDS.headMid]: '_g4mid', [IDS.headBottom]: '_g4bottom' });
  Object.assign(RobeTable, { [IDS.robe]: 'g4robe' });
  const path = {
    body: DB.getBodyPath(IDS.job, IDS.sex), hair: DB.getHeadPath(IDS.hair, IDS.job, IDS.sex), headTop: DB.getHatPath(IDS.headTop, IDS.sex),
    headMid: DB.getHatPath(IDS.headMid, IDS.sex), headBottom: DB.getHatPath(IDS.headBottom, IDS.sex), robe: DB.getRobePath(IDS.robe, IDS.job, IDS.sex),
    weapon: DB.getWeaponPath(IDS.weapon, IDS.job, IDS.sex), shield: DB.getShieldPath(IDS.shield, IDS.job, IDS.sex),
  };
  const files = new Map(), requested = [];
  for (const [role, p] of Object.entries(path)) {
    if (!p) throw new Error(`Legacy has no path for ${role}`);
    files.set(`${p}.spr`, bytes(wire[role].spr)); files.set(`${p}.act`, bytes(wire[role].act));
  }
  // Client.onFileLoaded uploads sprites to Renderer's GL context (Client.js:312-345), as it does under Legacy's own UI.
  Renderer.gl = document.createElement('canvas').getContext('webgl');
  // The worker's LOAD_FILE, in the page: FileManager.js:442-471 for spr / act; a file the look does not have is an error, as a 404 is.
  Thread.send = (type, data, callback) => {
    if (type !== 'LOAD_FILE') return 0;
    requested.push(data.filename);
    const raw = files.get(data.filename);
    queueMicrotask(() => {
      if (!raw) { callback?.(null, 'G4: not in the synthetic set', data); return; }
      const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength), ext = data.filename.slice(-3);
      let result = buffer;
      if (ext === 'spr') { const spr = new Sprite(buffer); if (data.args?.to_rgba) spr.switchToRGBA(); result = spr.compile(); }
      else if (ext === 'act') result = new Action(buffer).compile();
      callback?.(result, null, data);
    });
    return 1;
  };
  const ours = {};
  for (const [role, w] of Object.entries(wire)) {
    const { meta, sprite } = parseAppearancePack(bytes(w.pack));
    const images = await Promise.all(sprite.frames.map(f => decodeAppearanceImage(f)));
    ours[role] = { status: 'ready', profile: PROFILE, objects: [{ meta, sprite, images }], entry: role === 'robe' ? { pass } : {} };
  }
  st = { files, requested, ours, entities: new Map(), IDS, ROLES };
  return { path };
}

const canvas = () => { const c = document.createElement('canvas'); c.width = ORIGIN.width; c.height = ORIGIN.height; return c; };
async function entityFor(layers) {
  const key = layers.join('+');
  if (st.entities.has(key)) return st.entities.get(key);
  const e = new Entity(), look = { GID: 100000 + st.entities.size, objecttype: Entity.TYPE_PC, job: st.IDS.job, sex: st.IDS.sex, hideShadow: true, name: '' };
  for (const role of layers) if (role !== 'body') look[st.ROLES[role]] = st.IDS[role];
  e.set(look);
  // Loaded = every layer's spr and act are decoded in Legacy's Memory (Client.loadFile returns them, EntityRender.js:770-775). Bounded wait.
  const want = layers.map(role => (st.ROLES[role] === 'job' ? 'body' : st.ROLES[role]));
  const ready = () => want.every(f => e.files[f]?.spr && e.files[f]?.act && Client.loadFile(e.files[f].spr) && Client.loadFile(e.files[f].act));
  for (let i = 0; i < 2000 && !ready(); i++) await new Promise(r => { setTimeout(r, 0); });
  if (!ready()) throw new Error(`G4: Legacy did not load ${key}: ${JSON.stringify(want.map(f => [f, e.files[f]?.spr]))}`);
  st.entities.set(key, e);
  return e;
}
// Legacy's own paperdoll draw (EquipmentCommon.js:757-768): camera and facing, IDLE / WALK / ATTACK, bind2DContext, renderEntity.
async function drawLegacy(item, c, mode = 'immediate') {
  const e = await entityFor(item.layers), ctx = c.getContext('2d');
  Date.now = () => NOW;
  try {
    frame(mode, () => {
      Camera.direction = 0; e.direction = item.dir; e.headDir = 0;
      e.setAction({ action: item.action === 'stand' ? e.ACTION.IDLE : item.action === 'walk' ? e.ACTION.WALK : e.ACTION.ATTACK, frame: 0, repeat: true, play: true });
      ctx.clearRect(0, 0, c.width, c.height);
      SpriteRenderer.bind2DContext(ctx, ORIGIN.x, ORIGIN.y);
      e.renderEntity();
    });
  } finally { Date.now = realNow; }
}
// Ours: the controller's draw (appearance-paperdoll.mjs draw: save, imageSmoothingEnabled false, translate, paintCommand each) at scale 1.
async function drawOurs(item, c, mode = 'immediate') {
  const ctx = c.getContext('2d'), plan = item.layers.map(role => ({ role, value: st.ours[role] }));
  // Which ATTACK the paperdoll plays comes from appearanceAction (job x sex x weapon type); the weapon type is the item table's, as Legacy reads it (DBManager.js:2322).
  const lookApi = { lookAsset: (kind, value) => (kind === 'weapon' ? { weaponType: DB.getWeaponType(value, true) } : { spriteId: value }) };
  const action = appearanceAction({ job: st.IDS.job, hair: 0, weapon: item.layers.includes('weapon') ? st.IDS.weapon : 0, shield: 0, headBottom: 0, headTop: 0, headMid: 0, hairColor: 0, clothesColor: 0, robe: 0, sex: st.IDS.sex, body: 0 }, lookApi, item.action);
  const scene = buildAppearanceScene({ plan, profile: PROFILE, action, dir: item.dir, headDir: 0, tick: 0 });
  const createCanvas = () => document.createElement('canvas');
  frame(mode, () => {
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.save(); ctx.imageSmoothingEnabled = false; ctx.translate(ORIGIN.x, ORIGIN.y - 18);
    for (const command of scene.commands) paintCommand(ctx, command, createCanvas);
    ctx.restore();
  });
}
function compare(a, b, tolerance) {
  const da = a.getContext('2d').getImageData(0, 0, a.width, a.height).data, db = b.getContext('2d').getImageData(0, 0, b.width, b.height).data;
  let diff = 0, maxDelta = 0, pa = 0, pb = 0;
  for (let i = 0; i < da.length; i += 4) {
    let worst = 0;
    for (let k = 0; k < 4; k++) worst = Math.max(worst, Math.abs(da[i + k] - db[i + k]));
    if (worst > tolerance) diff++;
    if (worst > maxDelta) maxDelta = worst;
    if (da[i + 3]) pa++;
    if (db[i + 3]) pb++;
  }
  return { diff, maxDelta, pa, pb };
}

// Every case on both sides. oracle 'ours' is the mutant that swaps Legacy for our own painter.
async function measureCases({ list, tolerance, oracle = 'legacy' }) {
  const out = [];
  for (const item of list) {
    const a = canvas(), b = canvas();
    await (oracle === 'legacy' ? drawLegacy : drawOurs)(item, a);
    await drawOurs(item, b);
    const { diff, maxDelta, pa, pb } = compare(a, b, tolerance);
    out.push({ id: item.id, legacyPixels: pa, oursPixels: pb, diff, maxDelta });
  }
  return out;
}
// Each side against itself: every command run at once vs the flush model. A difference is a source canvas rewritten after it was drawn from.
async function measureFlush({ list, tolerance }) {
  const out = [];
  for (const item of list) {
    const row = { id: item.id };
    for (const [side, draw] of [['legacy', drawLegacy], ['ours', drawOurs]]) {
      const now = canvas(), late = canvas();
      await draw(item, now, 'immediate');
      await draw(item, late, 'deferred');
      const { diff, pa } = compare(now, late, tolerance);
      row[side] = { diff, pixels: pa };
    }
    out.push(row);
  }
  return out;
}

window.__g4 = { setup, measureCases, measureFlush };
