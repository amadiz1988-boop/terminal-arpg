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
const groups = {
  stand: 0,
  walk: 8,
  sit: 16,
  attack: 32,
  bowAttack: 80,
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

async function transformLayer(frame, layer) {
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
  return {
    input: rendered.data,
    left: Math.round(originX + layer.offsetX - rendered.info.width / 2),
    top: Math.round(originY + layer.offsetY - rendered.info.height / 2),
  };
}

async function renderFrame(spr, frame, part = 'full') {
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
    const rendered = await transformLayer(spr.frames[absoluteIndex], layer);
    if (rendered) composites.push(rendered);
  }
  return sharp({
    create: {
      width: frameWidth,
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
) {
  const act = decodeAct(readFileSync(pair.actPath));
  const spr = decodeSpr(readFileSync(pair.sprPath));
  const directions = act.actions.slice(baseAction, baseAction + 8);
  if (directions.length !== 8)
    throw new Error(`${targetKey} 缺少 ${actionName} 八方向動作`);
  const frameCounts = directions.map((action) => action.frames.length);
  const columns = Math.max(...frameCounts);
  const tiles = [];
  for (let direction = 0; direction < 8; direction += 1) {
    for (let frame = 0; frame < frameCounts[direction]; frame += 1) {
      tiles.push({
        input: await renderFrame(
          spr,
          directions[direction].frames[frame],
          part,
        ),
        left: frame * frameWidth,
        top: direction * frameHeight,
      });
    }
  }
  mkdirSync(targetDir, { recursive: true });
  const fileName = `${targetKey}${part === 'full' ? '' : `-${part}`}-${actionName}.png`;
  await sharp({
    create: {
      width: columns * frameWidth,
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
if (process.env.RO_SHOWCASE_WEAPON_VIEW) {
  const { weaponViewSources, readVerified } = await import('./lib/ro-showcase-job-bodies.mjs');
  const { loadJobTable } = await import('./build-ro-job-table.mjs');
  if (!process.env.RO_CLIENT_FULL_ROOT || !process.env.RO_ROBROWSER_ROOT) throw new Error('RO_CLIENT_FULL_ROOT and RO_ROBROWSER_ROOT required');
  const view = Number(process.env.RO_SHOWCASE_WEAPON_VIEW);
  const recordPath = join(repo, 'docs', 'project-control', 'showcase-weapon-views-v1-private-assets.json');
  const sources = await weaponViewSources({ clientRoot: process.env.RO_CLIENT_FULL_ROOT, robrowserRoot: process.env.RO_ROBROWSER_ROOT, jobs: loadJobTable(), view });
  const current = JSON.parse(readFileSync(outputManifestPath, 'utf8'));
  const record = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')) : {
    schema: 'showcase-weapon-views-private-assets/1',
    source: 'Authorized RO client weapon ACT/SPR (data\\sprite\\인간족\\<WeaponJobTable>) rendered by scripts/build-ro-character-showcase.mjs; private bytes, not in Git.',
    nameSource: 'roBrowser src/DB/Jobs/WeaponJobTable.js + src/DB/Items/WeaponTable.js (roBrowserLegacy 00018f7)',
    runtimeDir: 'public/ro/client/showcase/equipment', files: [] };
  record.files = record.files.filter((row) => row.view !== view);
  const fresh = { weaponByView: { [view]: {} }, assetVersioning: current.assetVersioning };
  for (const [sprite, { sexes, keys }] of sources) for (const [sex, { act, spr }] of Object.entries(sexes)) {
    readVerified(act); readVerified(spr);
    const name = `view-${view}-weapon-${keys[sex][0]}-${sex}`, sheets = {};
    for (const [actionName, actionIndex] of Object.entries(groups)) {
      const sheet = await buildSheet({ actPath: act.path, sprPath: spr.path }, join(outputRoot, 'equipment'), name, actionName, actionIndex);
      sheets[actionName] = { ...sheet, anchors: sheet.anchors.map((frames) => frames.map(() => null)) };
      const file = `${name}-${actionName}.png`, bytes = readFileSync(join(outputRoot, 'equipment', file));
      record.files.push({ path: file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), view, sex, action: actionName, sprite,
        sources: [act, spr].map((row) => ({ clientPath: row.clientPath, grf: row.source, sha256: row.sha256 })) });
    }
    for (const key of keys[sex]) if (current.body[`${key}-${sex}`]) fresh.weaponByView[view][`${key}-${sex}`] = sheets;
  }
  const stamped = stampShowcaseAssetHashes(fresh, repo);
  current.equipment.weaponByView = { ...current.equipment.weaponByView, [view]: fresh.weaponByView[view] };
  current.assetVersioning = { ...current.assetVersioning, buildEpoch: stamped.buildEpoch };
  writeFileSync(outputManifestPath, `${JSON.stringify(current, null, 2)}\n`);
  record.files.sort((a, b) => a.path.localeCompare(b.path, 'en'));
  record.fileCount = record.files.length;
  record.totalBytes = record.files.reduce((sum, row) => sum + row.bytes, 0);
  const { files, ...head } = record;
  writeFileSync(recordPath, `${JSON.stringify({ ...head, files }, null, 2)}\n`);
  console.log(`角色展示台武器 view ${view}：${Object.keys(fresh.weaponByView[view]).length} 個職業鍵、${record.files.filter((row) => row.view === view).length} 張。`);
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
  const fresh = { body: {} };
  for (const [job, { sprite, sexes }] of sources) for (const [sex, { act, spr }] of Object.entries(sexes)) {
    const key = `${job}-${sex}`;
    if (current.body[key]) continue;
    readVerified(act); readVerified(spr);
    fresh.body[key] = {};
    for (const [actionName, actionIndex] of Object.entries(groups)) {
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
    for (const key of Object.keys(fresh.body).sort()) current.body[key] = fresh.body[key];
    current.assetVersioning = { ...current.assetVersioning, buildEpoch: stamped.buildEpoch,
      uniqueAssets: current.assetVersioning.uniqueAssets + stamped.uniqueAssets, references: current.assetVersioning.references + stamped.references };
    writeFileSync(outputManifestPath, `${JSON.stringify(current, null, 2)}\n`);
    record.files.sort((a, b) => a.path.localeCompare(b.path, 'en'));
    record.fileCount = record.files.length;
    record.totalBytes = record.files.reduce((sum, row) => sum + row.bytes, 0);
    const { files, ...head } = record;
    writeFileSync(recordPath, `${JSON.stringify({ ...head, files }, null, 2)}\n`);
  }
  console.log(`角色展示台職業身體：新增 ${added.length} 組（${added.length * Object.keys(groups).length} 張）；共 ${Object.keys(current.body).length} 組。`);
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
console.log(
  `角色展示台完成：${Object.keys(manifest.body).length} 組身體、${Object.keys(manifest.hair).length} 組髮型；scope=${[...showcaseScope].join('+')} actions=${Object.keys(buildActions).join('+') || 'none'}；裝備由中央紙娃娃建置流程接續產生。`,
);
