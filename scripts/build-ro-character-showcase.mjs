import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { decodeAct, decodeSpr } from './lib/ro-client-image.mjs';
import { stampShowcaseAssetHashes } from './lib/ro-showcase-versioning.mjs';
import { showcaseKeys, writeKeys } from './lib/asset-coverage-keys.mjs';

const repo = process.cwd();
const normalizedBodyRoot = join(repo, 'tmp', 'ro-showcase-bodies');
const legacyBodyRoot = join(repo, 'tmp', 'data', 'sprite', '牢埃练', '个烹');
const bodyRoot =
  process.env.RO_BODY_SPRITE_ROOT ??
  (existsSync(join(normalizedBodyRoot, 'male', 'novice.act'))
    ? normalizedBodyRoot
    : legacyBodyRoot);
const hairRoot =
  process.env.RO_HAIR_SPRITE_ROOT ??
  join(tmpdir(), 'rohairall', 'data', 'sprite', '牢埃练', '赣府烹');
const clientSkinRoot =
  process.env.RO_CLIENT_SKIN_ROOT ??
  'C:\\Program Files (x86)\\Gravity\\RagnarokOnline\\skin\\default';
const outputRoot = join(repo, 'public', 'ro', 'client', 'showcase');
const frameWidth = 96;
const frameHeight = 160;
const originX = 48;
const originY = 108;
// Sheet name: first ACT action of the group (action x 8 directions; PC actions roBrowserLegacy EntityAction.js:161-173). 'attack' is
// action 4, READYFIGHT; 'bowAttack' action 10, ATTACK2; 'attack3' action 11, ATTACK3 (a katar's attack: WeaponAction.js:168).
const groups = {
  stand: 0,
  walk: 8,
  sit: 16,
  attack: 32,
  bowAttack: 80,
  attack3: 88,
};
// Scoped incremental rebuild. Defaults reproduce the original full build.
//   RO_SHOWCASE_SCOPE=body,hair,controls   (default: all three)
//   RO_SHOWCASE_ACTIONS=attack             (default: every action group)
//   RO_SHOWCASE_PRESERVE_MANIFEST=1        (keep existing manifest + equipment)
const outputManifestPath = join(repo, 'public', 'ro', 'client', 'showcase', 'manifest.json');
const showcaseScope = new Set(
  String(process.env.RO_SHOWCASE_SCOPE ?? 'body,hair,controls')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
);
const showcaseActionFilter = process.env.RO_SHOWCASE_ACTIONS
  ? new Set(
      String(process.env.RO_SHOWCASE_ACTIONS)
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean),
    )
  : null;
const preserveManifest = process.env.RO_SHOWCASE_PRESERVE_MANIFEST === '1';
const buildActions = Object.fromEntries(
  Object.entries(groups).filter(
    ([name]) => !showcaseActionFilter || showcaseActionFilter.has(name),
  ),
);
const normalizedBodies = {
  novice: 'novice',
  swordsman: 'swordsman',
  mage: 'mage',
  archer: 'archer',
  acolyte: 'acolyte',
  merchant: 'merchant',
  thief: 'thief',
  taekwon: 'taekwon',
  supernovice: 'supernovice',
  gunslinger: 'gunslinger',
  ninja: 'ninja',
};
const legacyBodies = {
  novice: '檬焊磊',
  archer: '泵荐',
  gunslinger: '扒呈',
};
const normalizedBodyLayout = existsSync(join(bodyRoot, 'male', 'novice.act'));
const bodySexes = normalizedBodyLayout
  ? { male: 'male', female: 'female' }
  : { male: '巢', female: '咯' };
const bodies = normalizedBodyLayout ? normalizedBodies : legacyBodies;
const sexes = { male: '巢', female: '咯' };

const sourcePair = (actPath) => ({
  actPath,
  sprPath: actPath.replace(/\.act$/i, '.spr'),
});
const findAct = (root, name) => {
  const match = readdirSync(root, { withFileTypes: true }).find(
    (entry) =>
      entry.isFile() &&
      entry.name.toLowerCase() === `${name}.act`.toLowerCase(),
  );
  return match ? join(root, match.name) : null;
};

async function transformLayer(frame, layer, cellOriginX = originX) {
  if (!frame || layer.spriteIndex < 0) return null;
  let image = sharp(frame.rgba, {
    raw: { width: frame.width, height: frame.height, channels: 4 },
  });
  if (layer.mirror) image = image.flop();
  const width = Math.max(1, Math.round(frame.width * Math.abs(layer.scaleX)));
  const height = Math.max(1, Math.round(frame.height * Math.abs(layer.scaleY)));
  if (width !== frame.width || height !== frame.height)
    image = image.resize(width, height, { kernel: 'nearest' });
  if (layer.rotation)
    image = image.rotate(layer.rotation, {
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    });
  const rendered = await image.png().toBuffer({ resolveWithObject: true });
  const left = Math.round(cellOriginX + layer.offsetX - rendered.info.width / 2);
  const top = Math.round(originY + layer.offsetY - rendered.info.height / 2);
  const cellWidth = cellOriginX * 2;
  if (rendered.info.width <= cellWidth && rendered.info.height <= frameHeight)
    return { input: rendered.data, left, top };
  // G8L-211 weapon-fill: a layer bigger than the cell (e.g. a long polearm) makes sharp refuse to composite it;
  // keep what falls inside the cell, which is all the cell can show.
  const x0 = Math.max(0, -left), y0 = Math.max(0, -top);
  const x1 = Math.min(rendered.info.width, cellWidth - left), y1 = Math.min(rendered.info.height, frameHeight - top);
  if (x1 <= x0 || y1 <= y0) return null;
  const input = await sharp(rendered.data)
    .extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 })
    .png()
    .toBuffer();
  return { input, left: left + x0, top: top + y0 };
}

async function renderFrame(spr, frame, part = 'full', cellWidth = frameWidth) {
  const composites = [];
  const marker = frame.layers.findIndex((layer) => layer.spriteIndex < 0);
  const layers = frame.layers.filter((layer, index) => {
    if (layer.spriteIndex < 0 || part === 'full') return layer.spriteIndex >= 0;
    if (part === 'back') return marker >= 0 && index < marker;
    return marker < 0 || index > marker;
  });
  for (const layer of layers) {
    const absoluteIndex = layer.spriteType
      ? spr.indexedCount + layer.spriteIndex
      : layer.spriteIndex;
    const rendered = await transformLayer(spr.frames[absoluteIndex], layer, cellWidth / 2);
    if (rendered) composites.push(rendered);
  }
  return sharp({
    create: {
      width: cellWidth,
      height: frameHeight,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite(composites)
    .png()
    .toBuffer();
}

async function buildSheet(
  pair,
  targetDir,
  targetKey,
  actionName,
  baseAction,
  part = 'full',
  fit = false,
) {
  const act = decodeAct(readFileSync(pair.actPath));
  const spr = decodeSpr(readFileSync(pair.sprPath));
  const directions = act.actions.slice(baseAction, baseAction + 8);
  if (directions.length !== 8)
    throw new Error(`${targetKey} 缺少 ${actionName} 八方向動作`);
  const frameCounts = directions.map((action) => action.frames.length);
  const columns = Math.max(...frameCounts);
  // G8L-211 R2 fit: a sheet whose layers reach past the 96-wide cell (a katar's ATTACK3 blade, its trail) gets a cell wide enough, centred
  // on the same origin (frameWidth / originX on the sheet), instead of losing the tips. Sheets that fit keep the shared 96 x 160 cell.
  let half = 0;
  if (fit)
    for (const action of directions)
      for (const frame of action.frames)
        for (const layer of frame.layers) {
          if (layer.spriteIndex < 0) continue;
          const image = spr.frames[layer.spriteType ? spr.indexedCount + layer.spriteIndex : layer.spriteIndex];
          if (!image) continue;
          const w = image.width * Math.abs(layer.scaleX), h = image.height * Math.abs(layer.scaleY);
          half = Math.max(half, Math.abs(layer.offsetX) + (layer.rotation ? Math.hypot(w, h) : w) / 2);
        }
  const cellWidth = Math.max(frameWidth, 2 * Math.ceil(half + 1));
  const tiles = [];
  for (let direction = 0; direction < 8; direction += 1) {
    for (let frame = 0; frame < frameCounts[direction]; frame += 1) {
      tiles.push({
        input: await renderFrame(
          spr,
          directions[direction].frames[frame],
          part,
          cellWidth,
        ),
        left: frame * cellWidth,
        top: direction * frameHeight,
      });
    }
  }
  mkdirSync(targetDir, { recursive: true });
  const fileName = `${targetKey}${part === 'full' ? '' : `-${part}`}-${actionName}.png`;
  await sharp({
    create: {
      width: columns * cellWidth,
      height: 8 * frameHeight,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite(tiles)
    .png()
    .toFile(join(targetDir, fileName));
  return {
    src: `/ro/client/showcase/${basename(targetDir)}/${fileName}`,
    frameCounts,
    columns,
    delay: directions[0].delay,
    anchors: directions.map((action) =>
      action.frames.map((frame) => frame.anchors?.[0] ?? null),
    ),
    ...(cellWidth !== frameWidth ? { frameWidth: cellWidth, originX: cellWidth / 2 } : {}),
  };
}

async function importControlArrow(sourceName, targetName) {
  const source = join(clientSkinRoot, sourceName);
  if (!existsSync(source)) throw new Error(`找不到官方旋轉箭頭：${source}`);
  const bitmap = readFileSync(source);
  if (bitmap.toString('ascii', 0, 2) !== 'BM')
    throw new Error(`旋轉箭頭 BMP 標頭不符：${source}`);
  const pixelOffset = bitmap.readUInt32LE(10);
  const dibSize = bitmap.readUInt32LE(14);
  const width = bitmap.readInt32LE(18);
  const signedHeight = bitmap.readInt32LE(22);
  const height = Math.abs(signedHeight);
  const bitsPerPixel = bitmap.readUInt16LE(28);
  const compression = bitmap.readUInt32LE(30);
  if (bitsPerPixel !== 8 || compression !== 0 || width <= 0 || !height)
    throw new Error(`不支援的旋轉箭頭 BMP：${source}`);
  const colorCount = bitmap.readUInt32LE(46) || 256;
  const paletteStart = 14 + dibSize;
  const rowStride = Math.ceil(width / 4) * 4;
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sourceY = signedHeight > 0 ? height - y - 1 : y;
    for (let x = 0; x < width; x += 1) {
      const paletteIndex = bitmap[pixelOffset + sourceY * rowStride + x];
      if (paletteIndex >= colorCount) continue;
      const paletteOffset = paletteStart + paletteIndex * 4;
      const blue = bitmap[paletteOffset];
      const green = bitmap[paletteOffset + 1];
      const red = bitmap[paletteOffset + 2];
      const target = (y * width + x) * 4;
      rgba[target] = red;
      rgba[target + 1] = green;
      rgba[target + 2] = blue;
      rgba[target + 3] = red > 245 && green < 12 && blue > 245 ? 0 : 255;
    }
  }
  const targetDir = join(outputRoot, 'ui');
  mkdirSync(targetDir, { recursive: true });
  await sharp(rgba, {
    raw: { width, height, channels: 4 },
  })
    .png()
    .toFile(join(targetDir, targetName));
  return `/ro/client/showcase/ui/${targetName}`;
}

// G8L-211 odin-tiles-weapon: RO_SHOWCASE_WEAPON_VIEW=16 (with the two roots below) adds manifest.equipment.weaponByView[view][<job>-<sex>]
// for every job key roBrowser draws that weapon view on (lib weaponViewSources). The weapon is a main layer in Legacy (EntityRender.js:457,
// renderElement is_main: no anchor, the body's origin), so its sheets carry no anchors. One sheet set per client sprite and sex, shared.
// G8L-211 weapon-fill: RO_SHOWCASE_WEAPON_VIEW also takes a comma list or "all" (every view Legacy's WeaponTable names), and
// RO_SHOWCASE_SHIELDS=1 does the same for ShieldTable into manifest.equipment.shield[<guard|buckler|shield|mirrorShield>][<body key>]
// (Legacy draws the shield with the same main-layer renderElement: EntityRender.js:408/515). Every body key x view the client has no file
// for lands in docs/project-control/showcase-weapon-views-v1-coverage.json ("原廠無"): nothing is borrowed from another job, as Legacy
// draws nothing there either.
if (process.env.RO_SHOWCASE_WEAPON_VIEW || process.env.RO_SHOWCASE_SHIELDS) {
  const { weaponViewSources, weaponTableViews, shieldViewSources, shieldTableIds, readVerified } = await import('./lib/ro-showcase-job-bodies.mjs');
  const { loadJobTable } = await import('./build-ro-job-table.mjs');
  if (!process.env.RO_CLIENT_FULL_ROOT || !process.env.RO_ROBROWSER_ROOT) throw new Error('RO_CLIENT_FULL_ROOT and RO_ROBROWSER_ROOT required');
  const clientRoot = process.env.RO_CLIENT_FULL_ROOT, robrowserRoot = process.env.RO_ROBROWSER_ROOT, jobs = loadJobTable();
  const recordPath = join(repo, 'docs', 'project-control', 'showcase-weapon-views-v1-private-assets.json');
  const coveragePath = join(repo, 'docs', 'project-control', 'showcase-weapon-views-v1-coverage.json');
  const current = JSON.parse(readFileSync(outputManifestPath, 'utf8'));
  const record = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')) : {
    schema: 'showcase-weapon-views-private-assets/1',
    source: 'Authorized RO client weapon ACT/SPR (data\\sprite\\인간족\\<WeaponJobTable>) rendered by scripts/build-ro-character-showcase.mjs; private bytes, not in Git.',
    nameSource: 'roBrowser src/DB/Jobs/WeaponJobTable.js + src/DB/Items/WeaponTable.js (roBrowserLegacy 00018f7)',
    runtimeDir: 'public/ro/client/showcase/equipment', files: [] };
  const coverage = existsSync(coveragePath) ? JSON.parse(readFileSync(coveragePath, 'utf8')) : {
    schema: 'showcase-weapon-views-coverage/1',
    source: 'Every WeaponTable view / ShieldTable id of roBrowser (src/DB/Items/WeaponTable.js, ShieldTable.js; DB/DBManager.js getWeaponPath 2118-2150, getShieldPath 2083-2113) x every manifest.body key. none = the RO client has no sprite file for that job there ("原廠無"); the value is the path it lacks. noAction = the client ACT has no such action group.',
    weapon: { views: [], none: {}, noAction: [] }, shield: { ids: [], none: {}, noAction: [] } };
  const shieldNames = { 1: 'guard', 2: 'buckler', 3: 'shield', 4: 'mirrorShield' }; // ro-asset-resolver.js shieldKeys; ShieldTable.js: 가드 버클러 쉴드 미러쉴드
  const bodyKeys = Object.keys(current.body);
  const noneRows = (have, missing) => Object.fromEntries(bodyKeys.filter((bodyKey) => !have(bodyKey)).map((bodyKey) => [bodyKey, missing.get(bodyKey) ?? 'WeaponJobTable has no sprite for this job key']));
  // One sheet set per client sprite and sex, filed under every body key that sprite serves.
  // G8L-211 R2 fit: weapon sheets get a cell wide enough for a layer that reaches past 96 px (a katar's ATTACK3 blade); trailFresh (weapons only) takes
  // the swing trail Legacy draws right after the weapon (EntityRender.js:457-463) as its own sheet set, only the groups its ACT draws in.
  const buildSheets = async (sources, nameFor, tag, noAction, fresh, needed = () => true, { fit = false, trailFresh = null } = {}) => {
    // a sprite no wanted body key uses (no manifest.body, or a shield entry already there) is not drawn: no orphan PNG
    const jobsToDo = [...sources].flatMap(([sprite, { sexes, keys }]) => Object.entries(sexes).filter(([sex]) => keys[sex].some((key) => current.body[`${key}-${sex}`] && needed(`${key}-${sex}`)))
      .map(([sex, { act, spr, trail }]) => ({ sprite, keys, sex, act, spr, trail })));
    // Sprites are independent (each its own file names, record rows get sorted at the end): a small pool, since one sheet is ~all single-threaded JS.
    await Promise.all(Array.from({ length: Math.min(Number(process.env.RO_SHOWCASE_JOBS) || 8, jobsToDo.length) }, async () => {
      for (let job = jobsToDo.shift(); job; job = jobsToDo.shift()) await one(job);
    }));
    async function one({ sprite, keys, sex, act, spr, trail }) {
      const built = {};
      for (const [part, pair, suffix] of [['weapon', { act, spr }, ''], ...(trail && trailFresh ? [['trail', trail, '-trail']] : [])]) {
        const actCount = decodeAct(readVerified(pair.act)).actions.length; readVerified(pair.spr);
        const name = `${nameFor(keys[sex][0], sex)}${suffix}`, sheets = {};
        for (const [actionName, actionIndex] of Object.entries(buildActions)) { // RO_SHOWCASE_ACTIONS=<names> adds just those groups to the sets already there (merged below)
          if (actCount < actionIndex + 8) { if (part === 'weapon') noAction.push({ ...tag, sprite, sex, action: actionName }); continue; }
          const sheet = await buildSheet({ actPath: pair.act.path, sprPath: pair.spr.path }, join(outputRoot, 'equipment'), name, actionName, actionIndex, 'full', fit);
          const file = `${name}-${actionName}.png`, bytes = readFileSync(join(outputRoot, 'equipment', file));
          if (part === 'trail' && (await sharp(bytes).stats()).channels[3].max === 0) { rmSync(join(outputRoot, 'equipment', file)); continue; }
          sheets[actionName] = { ...sheet, anchors: sheet.anchors.map((frames) => frames.map(() => null)) };
          record.files.push({ path: file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), ...tag, sex, action: actionName, sprite,
            ...(part === 'trail' ? { part } : {}), sources: [pair.act, pair.spr].map((row) => ({ clientPath: row.clientPath, grf: row.source, sha256: row.sha256 })) });
        }
        if (Object.keys(sheets).length || part === 'weapon') built[part] = sheets;
      }
      for (const key of keys[sex]) if (current.body[`${key}-${sex}`]) {
        fresh[`${key}-${sex}`] = built.weapon;
        if (built.trail) trailFresh[`${key}-${sex}`] = built.trail;
      }
    }
  };
  const views = process.env.RO_SHOWCASE_WEAPON_VIEW === 'all' ? await weaponTableViews(robrowserRoot)
    : String(process.env.RO_SHOWCASE_WEAPON_VIEW ?? '').split(',').filter(Boolean).map(Number);
  // One stamping pass per run (one build epoch); the new sheets are stamped together after every view and shield is built.
  const fresh = { weaponByView: {}, weaponTrailByView: {}, shield: {}, assetVersioning: current.assetVersioning };
  for (const view of views) {
    const missing = new Map(), noAction = [];
    fresh.weaponByView[view] = {}; fresh.weaponTrailByView[view] = {};
    const sources = await weaponViewSources({ clientRoot, robrowserRoot, jobs, view, onMissing: (key, sex, path) => missing.set(`${key}-${sex}`, path) });
    record.files = record.files.filter((row) => row.view !== view || (showcaseActionFilter && !(row.action in buildActions)));
    await buildSheets(sources, (key, sex) => `view-${view}-weapon-${key}-${sex}`, { view }, noAction, fresh.weaponByView[view], undefined, { fit: true, trailFresh: fresh.weaponTrailByView[view] });
    coverage.weapon.noAction = [...coverage.weapon.noAction.filter((row) => row.view !== view || (showcaseActionFilter && !(row.action in buildActions))), ...noAction];
    coverage.weapon.views = [...new Set([...coverage.weapon.views, view])].sort((a, b) => a - b);
    if (!showcaseActionFilter) coverage.weapon.none[view] = noneRows((bodyKey) => fresh.weaponByView[view][bodyKey], missing);
    console.log(`角色展示台武器 view ${view}：${Object.keys(fresh.weaponByView[view]).length} 個職業鍵、${record.files.filter((row) => row.view === view).length} 張、原廠無 ${Object.keys(coverage.weapon.none[view]).length}。`);
  }
  if (process.env.RO_SHOWCASE_SHIELDS) for (const id of await shieldTableIds(robrowserRoot)) {
    const shieldName = shieldNames[id];
    if (!shieldName) throw new Error(`ShieldTable id ${id} 沒有 manifest 鍵名`);
    const missing = new Map(), noAction = [];
    fresh.shield[shieldName] = {};
    const existing = current.equipment.shield?.[shieldName] ?? {};
    const sources = await shieldViewSources({ clientRoot, robrowserRoot, jobs, view: id, onMissing: (key, sex, path) => missing.set(`${key}-${sex}`, path) });
    record.files = record.files.filter((row) => row.shield !== id || (showcaseActionFilter && !(row.action in buildActions)));
    // Earlier front/back-split shield entries stay as they are; only the body keys without one are filled.
    const built = {};
    await buildSheets(sources, (key, sex) => `shield-${shieldName}-${key}-${sex}`, { shield: id }, noAction, built, (bodyKey) => showcaseActionFilter || !existing[bodyKey]);
    for (const [bodyKey, sheets] of Object.entries(built)) if (showcaseActionFilter || !existing[bodyKey]) fresh.shield[shieldName][bodyKey] = sheets;
    coverage.shield.noAction = [...coverage.shield.noAction.filter((row) => row.shield !== id || (showcaseActionFilter && !(row.action in buildActions))), ...noAction];
    coverage.shield.ids = [...new Set([...coverage.shield.ids, id])].sort((a, b) => a - b);
    if (!showcaseActionFilter) coverage.shield.none[id] = noneRows((bodyKey) => existing[bodyKey] || fresh.shield[shieldName][bodyKey], missing);
    console.log(`角色展示台盾牌 ${shieldName}：新增 ${Object.keys(fresh.shield[shieldName]).length} 個職業鍵、原廠無 ${Object.keys(coverage.shield.none[id]).length}。`);
  }
  const stamped = stampShowcaseAssetHashes(fresh, repo);
  // RO_SHOWCASE_ACTIONS: the new groups join each body key's sheets already in the manifest; without it a view's rows are replaced as before.
  const joined = (old, rows) => showcaseActionFilter ? Object.fromEntries([...new Set([...Object.keys(old ?? {}), ...Object.keys(rows)])].map((key) => [key, { ...old?.[key], ...rows[key] }])) : rows;
  current.equipment.weaponByView = { ...current.equipment.weaponByView, ...Object.fromEntries(Object.entries(fresh.weaponByView).map(([view, rows]) => [view, joined(current.equipment.weaponByView?.[view], rows)])) };
  for (const [view, rows] of Object.entries(fresh.weaponTrailByView)) if (Object.keys(rows).length) current.equipment.weaponTrailByView = { ...current.equipment.weaponTrailByView, [view]: joined(current.equipment.weaponTrailByView?.[view], rows) };
  current.equipment.shield = Object.fromEntries([...new Set([...Object.keys(current.equipment.shield ?? {}), ...Object.keys(fresh.shield)])]
    .map((name) => [name, { ...current.equipment.shield?.[name], ...(showcaseActionFilter ? joined(current.equipment.shield?.[name], fresh.shield[name] ?? {}) : fresh.shield[name]) }]));
  // stampShowcaseAssetHashes only counted the new sheets; the totals describe the whole manifest.
  const assets = new Set();
  let references = 0;
  JSON.stringify(current, (key, value) => { if (['src', 'backSrc', 'frontSrc'].includes(key) && typeof value === 'string') { assets.add(value.split('?', 1)[0]); references += 1; } return value; });
  current.assetVersioning = { ...current.assetVersioning, buildEpoch: stamped.buildEpoch, uniqueAssets: assets.size, references };
  writeFileSync(outputManifestPath, `${JSON.stringify(current, null, 2)}\n`);
  writeKeys('showcase', showcaseKeys(current)); // G2 素材完整性：manifest 的鍵快照
  record.files.sort((a, b) => a.path.localeCompare(b.path, 'en'));
  record.fileCount = record.files.length;
  record.totalBytes = record.files.reduce((sum, row) => sum + row.bytes, 0);
  const { files, ...head } = record;
  writeFileSync(recordPath, `${JSON.stringify({ ...head, files }, null, 2)}\n`);
  writeFileSync(coveragePath, `${JSON.stringify(coverage, null, 2)}\n`);
  process.exit(0);
}

// G8L-211 R4 hair colour: RO_SHOWCASE_HAIR_COLORS=<1..8,...> (with RO_CLIENT_FULL_ROOT) bakes every hair style the manifest has under each
// original hair palette into manifest.hairColor[<sex>-<style>][<colour>][<action>] = {src, backSrc, frontSrc}. Legacy loads
// data\palette\머리\머리<style>_<sex>_<colour>.pal (DBManager.js:1662 getHeadPalPath) for colour > 0 and uses the sprite's own palette for 0
// (EntityView.js:696 UpdateHeadPalette); the palette replaces the sprite's last 1024 bytes exactly as build-ro-hair-color-paperdolls.mjs does.
// Same sheets, anchors and cells as the colour-0 hair: only the colours differ. Files are listed in showcase-hair-colors-v1-private-assets.json.
if (process.env.RO_SHOWCASE_HAIR_COLORS) {
  const { clientBodyIndex, readVerified } = await import('./lib/ro-showcase-job-bodies.mjs');
  const { withPalette } = await import('./build-ro-hair-color-paperdolls.mjs');
  if (!process.env.RO_CLIENT_FULL_ROOT) throw new Error('RO_CLIENT_FULL_ROOT required');
  const colors = process.env.RO_SHOWCASE_HAIR_COLORS.split(',').map(Number);
  if (!colors.length || colors.some((color) => !Number.isInteger(color) || color < 1 || color > 8)) throw new Error('RO_SHOWCASE_HAIR_COLORS: integers 1..8');
  const BS = '\\', recordPath = join(repo, 'docs', 'project-control', 'showcase-hair-colors-v1-private-assets.json');
  const hairDir = ['data', 'sprite', '인간족', '머리통'].join(BS), palDir = ['data', 'palette', '머리'].join(BS);
  const hairIndex = clientBodyIndex(process.env.RO_CLIENT_FULL_ROOT, hairDir);
  const palIndex = clientBodyIndex(process.env.RO_CLIENT_FULL_ROOT, palDir);
  const current = JSON.parse(readFileSync(outputManifestPath, 'utf8'));
  const record = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')) : {
    schema: 'showcase-hair-colors-private-assets/1',
    source: 'Authorized RO client hair ACT/SPR (data\\sprite\\인간족\\머리통) under data\\palette\\머리 palettes, rendered by scripts/build-ro-character-showcase.mjs; private bytes, not in Git.',
    nameSource: 'roBrowser src/DB/DBManager.js getHeadPalPath (roBrowserLegacy 00018f7)', runtimeDir: 'public/ro/client/showcase/hair', files: [] };
  const fresh = { hairColor: {}, assetVersioning: current.assetVersioning };
  const tmp = join(tmpdir(), `rohaircolor-${process.pid}`);
  mkdirSync(tmp, { recursive: true });
  const jobs = [];
  for (const [sex, suffix] of Object.entries({ male: '남', female: '여' })) for (let style = 1; style <= 42; style += 1) for (const color of colors) jobs.push({ sex, suffix, style, color });
  record.files = record.files.filter((row) => !colors.includes(row.color));
  await Promise.all(Array.from({ length: Math.min(Number(process.env.RO_SHOWCASE_JOBS) || 8, jobs.length) }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const { sex, suffix, style, color } = job, key = `${sex}-${style}`, base = `${hairDir}${BS}${suffix}${BS}${style}_${suffix}`;
      const act = hairIndex.get(`${base}.act`), spr = hairIndex.get(`${base}.spr`), pal = palIndex.get(`${palDir}${BS}머리${style}_${suffix}_${color}.pal`);
      if (!act || !spr || !pal) throw new Error(`客戶端缺 ${key} 色 ${color} 的髮型或調色盤`);
      readVerified(act);
      const sprPath = join(tmp, `${key}-c${color}.spr`);
      writeFileSync(sprPath, withPalette(readVerified(spr), readVerified(pal)));
      const sheets = {};
      for (const [actionName, actionIndex] of Object.entries(buildActions)) {
        if (!current.hair[key]?.[actionName]) continue; // the colour-0 hair has this action or not: the same here
        const sheet = {};
        for (const part of ['back', 'front']) {
          const built = await buildSheet({ actPath: act.path, sprPath }, join(outputRoot, 'hair'), `${key}-c${color}`, actionName, actionIndex, part);
          sheet[`${part}Src`] = built.src;
          const file = `${key}-c${color}-${part}-${actionName}.png`, bytes = readFileSync(join(outputRoot, 'hair', file));
          record.files.push({ path: file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), sex, style, color, action: actionName, part,
            sources: [act, spr, pal].map((row) => ({ clientPath: row.clientPath, grf: row.source, sha256: row.sha256 })) });
        }
        sheets[actionName] = { src: sheet.frontSrc, backSrc: sheet.backSrc, frontSrc: sheet.frontSrc };
      }
      (fresh.hairColor[key] ??= {})[color] = sheets;
    }
  }));
  rmSync(tmp, { recursive: true, force: true });
  const stamped = stampShowcaseAssetHashes(fresh, repo);
  current.hairColor ??= {};
  for (const [key, byColor] of Object.entries(fresh.hairColor)) current.hairColor[key] = { ...current.hairColor[key], ...byColor };
  const assets = new Set();
  let references = 0;
  JSON.stringify(current, (key, value) => { if (['src', 'backSrc', 'frontSrc'].includes(key) && typeof value === 'string') { assets.add(value.split('?', 1)[0]); references += 1; } return value; });
  current.assetVersioning = { ...current.assetVersioning, buildEpoch: stamped.buildEpoch, uniqueAssets: assets.size, references };
  writeFileSync(outputManifestPath, `${JSON.stringify(current, null, 2)}\n`);
  record.files.sort((a, b) => a.path.localeCompare(b.path, 'en'));
  record.fileCount = record.files.length;
  record.totalBytes = record.files.reduce((sum, row) => sum + row.bytes, 0);
  const { files, ...head } = record;
  writeFileSync(recordPath, `${JSON.stringify({ ...head, files }, null, 2)}\n`);
  console.log(`角色展示台髮色：色 ${colors.join(',')}，${Object.keys(fresh.hairColor).length} 個髮型鍵；共 ${record.fileCount} 張。`);
  process.exit(0);
}

// G8L-211 job-appearance-3rd: RO_CLIENT_FULL_ROOT=<ro-client-full> RO_ROBROWSER_ROOT=<roBrowser snapshot>
// adds every job-table body key the manifest lacks (all actions, each sex the client has), straight from the
// client sprites. Existing manifest entries and files are untouched; only the new URLs are stamped. Re-runnable:
// a second run finds nothing missing. New files are listed in the private-asset record for deployment.
if (process.env.RO_CLIENT_FULL_ROOT) {
  const { jobBodySources, readVerified } = await import('./lib/ro-showcase-job-bodies.mjs');
  const { loadJobTable } = await import('./build-ro-job-table.mjs');
  if (!process.env.RO_ROBROWSER_ROOT) throw new Error('RO_ROBROWSER_ROOT required');
  const recordPath = join(repo, 'docs', 'project-control', 'showcase-job-bodies-v1-private-assets.json');
  const sources = await jobBodySources({ clientRoot: process.env.RO_CLIENT_FULL_ROOT, robrowserRoot: process.env.RO_ROBROWSER_ROOT, jobs: loadJobTable() });
  const current = JSON.parse(readFileSync(outputManifestPath, 'utf8'));
  const record = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')) : {
    schema: 'showcase-job-bodies-private-assets/1',
    source: 'Authorized RO client body ACT/SPR (data\\sprite\\인간족\\몸통) rendered by scripts/build-ro-character-showcase.mjs; private bytes, not in Git.',
    nameSource: 'roBrowser src/DB/Jobs/JobNameTable.js (snapshot b6ee6af5) via scripts/data/ro-job-table.json keys',
    runtimeDir: 'public/ro/client/showcase/body', files: [] };
  // G8L-211 R2: RO_SHOWCASE_BODY_KEYS=<key,...> also gives those existing keys the action groups they lack (their other sheets untouched).
  const fill = new Set(String(process.env.RO_SHOWCASE_BODY_KEYS ?? '').split(',').filter(Boolean));
  const fresh = { body: {} };
  for (const [job, { sprite, sexes }] of sources) for (const [sex, { act, spr }] of Object.entries(sexes)) {
    const key = `${job}-${sex}`;
    if (current.body[key] && !fill.has(key)) continue;
    const missing = Object.entries(groups).filter(([actionName]) => !current.body[key]?.[actionName]);
    if (!missing.length) continue;
    readVerified(act); readVerified(spr);
    fresh.body[key] = {};
    for (const [actionName, actionIndex] of missing) {
      fresh.body[key][actionName] = await buildSheet({ actPath: act.path, sprPath: spr.path }, join(outputRoot, 'body'), key, actionName, actionIndex);
      const file = `${key}-${actionName}.png`, bytes = readFileSync(join(outputRoot, 'body', file));
      record.files.push({ path: file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), job, sex, action: actionName, sprite,
        sources: [act, spr].map((row) => ({ clientPath: row.clientPath, grf: row.source, sha256: row.sha256 })) });
    }
  }
  const added = Object.keys(fresh.body);
  if (added.length) {
    fresh.assetVersioning = current.assetVersioning;
    const stamped = stampShowcaseAssetHashes(fresh, repo);
    for (const key of Object.keys(fresh.body).sort()) current.body[key] = { ...current.body[key], ...fresh.body[key] };
    current.assetVersioning = { ...current.assetVersioning, buildEpoch: stamped.buildEpoch,
      uniqueAssets: current.assetVersioning.uniqueAssets + stamped.uniqueAssets, references: current.assetVersioning.references + stamped.references };
    writeFileSync(outputManifestPath, `${JSON.stringify(current, null, 2)}\n`);
    writeKeys('showcase', showcaseKeys(current)); // G2 素材完整性：manifest 的鍵快照
    record.files.sort((a, b) => a.path.localeCompare(b.path, 'en'));
    record.fileCount = record.files.length;
    record.totalBytes = record.files.reduce((sum, row) => sum + row.bytes, 0);
    const { files, ...head } = record;
    writeFileSync(recordPath, `${JSON.stringify({ ...head, files }, null, 2)}\n`);
  }
  console.log(`角色展示台職業身體：新增或補齊 ${added.length} 組（${added.reduce((sum, key) => sum + Object.keys(fresh.body[key]).length, 0)} 張）；共 ${Object.keys(current.body).length} 組。`);
  process.exit(0);
}

if (!existsSync(bodyRoot)) throw new Error(`找不到身體素材：${bodyRoot}`);
if (!existsSync(hairRoot)) throw new Error(`找不到髮型素材：${hairRoot}`);

if (!preserveManifest) rmSync(outputRoot, { recursive: true, force: true });
mkdirSync(outputRoot, { recursive: true });
const previousManifest =
  preserveManifest && existsSync(outputManifestPath)
    ? JSON.parse(readFileSync(outputManifestPath, 'utf8'))
    : null;
const manifest = {
  frameWidth,
  frameHeight,
  originX,
  originY,
  body: previousManifest?.body ?? {},
  hair: previousManifest?.hair ?? {},
  equipment: previousManifest?.equipment ?? {},
  controls: previousManifest?.controls ?? {},
};

async function buildSplitActions(pair, targetDir, key) {
  const output = {};
  for (const [actionName, actionIndex] of Object.entries(buildActions)) {
    const back = await buildSheet(
      pair,
      targetDir,
      key,
      actionName,
      actionIndex,
      'back',
    );
    const front = await buildSheet(
      pair,
      targetDir,
      key,
      actionName,
      actionIndex,
      'front',
    );
    output[actionName] = {
      ...front,
      backSrc: back.src,
      frontSrc: front.src,
    };
  }
  return output;
}
if (showcaseScope.has('body'))
  for (const [job, sourceName] of Object.entries(bodies)) {
    for (const [sex, suffix] of Object.entries(bodySexes)) {
      const actPath = findAct(
        join(bodyRoot, suffix),
        normalizedBodyLayout ? sourceName : `${sourceName}_${suffix}`,
      );
      if (!actPath) throw new Error(`找不到 ${job} ${sex} ACT/SPR`);
      const key = `${job}-${sex}`;
      manifest.body[key] ??= {};
      for (const [actionName, actionIndex] of Object.entries(buildActions))
        manifest.body[key][actionName] = await buildSheet(
          sourcePair(actPath),
          join(outputRoot, 'body'),
          key,
          actionName,
          actionIndex,
        );
    }
  }

if (showcaseScope.has('hair'))
  for (const [sex, suffix] of Object.entries(sexes)) {
    const sexRoot = join(hairRoot, suffix);
    for (let style = 1; style <= 42; style += 1) {
      const actPath = findAct(sexRoot, `${style}_${suffix}`);
      if (!actPath) throw new Error(`找不到 ${sex} 髮型 ${style}`);
      const key = `${sex}-${style}`;
      manifest.hair[key] = {
        ...(manifest.hair[key] ?? {}),
        ...(await buildSplitActions(
          sourcePair(actPath),
          join(outputRoot, 'hair'),
          key,
        )),
      };
    }
  }

if (showcaseScope.has('controls')) {
  manifest.controls.rotateLeft = await importControlArrow(
    'sysbox_arr_l.bmp',
    'rotate-left.png',
  );
  manifest.controls.rotateRight = await importControlArrow(
    'sysbox_arr_r.bmp',
    'rotate-right.png',
  );
}

mkdirSync(outputRoot, { recursive: true });
stampShowcaseAssetHashes(manifest, repo);
writeFileSync(
  join(outputRoot, 'manifest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
writeKeys('showcase', showcaseKeys(manifest)); // G2 素材完整性：manifest 的鍵快照
console.log(
  `角色展示台完成：${Object.keys(manifest.body).length} 組身體、${Object.keys(manifest.hair).length} 組髮型；scope=${[...showcaseScope].join('+')} actions=${Object.keys(buildActions).join('+') || 'none'}；裝備由中央紙娃娃建置流程接續產生。`,
);
