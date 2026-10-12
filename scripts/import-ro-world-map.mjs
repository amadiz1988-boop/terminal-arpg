import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';

const repo = process.cwd();
const client =
  process.env.RO_CLIENT_DIR ??
  'C:\\Program Files (x86)\\Gravity\\RagnarokOnline';
const grfLibraryCandidates = [
  process.env.GRF_LIBRARY_DIR,
  process.env.GRFCL_EXE ? join(dirname(process.env.GRFCL_EXE), 'Files') : '',
  join(
    process.env.LOCALAPPDATA ?? '',
    'Temp',
    'GRFEditor-src',
    'GrfCL',
    'Files',
  ),
].filter(Boolean);
const grfLibrary = grfLibraryCandidates.find((path) =>
  existsSync(join(path, 'GRF.dll')),
);
if (!existsSync(join(client, 'data.grf')))
  throw new Error(`找不到 RO 客戶端 data.grf：${client}`);
if (!grfLibrary)
  throw new Error('找不到包含 GRF.dll 的 GrfCL Files 資料夾');

const work = mkdtempSync(join(tmpdir(), 'ro-world-map-'));
const output = join(repo, 'public', 'ro', 'client', 'world-map');
const hash = (path) =>
  createHash('sha256').update(readFileSync(path)).digest('hex');

try {
  execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      join(repo, 'scripts', 'extract-ro-world-map.ps1'),
      '-ClientDir',
      client,
      '-GrfLibraryDir',
      grfLibrary,
      '-OutDir',
      work,
    ],
    { stdio: 'inherit' },
  );
  mkdirSync(output, { recursive: true });
  const sourceImage = join(work, 'worldmap_mob.bmp');
  const convertedImage = join(work, 'worldmap_mob.png');
  const imageTarget = join(output, 'world-map.webp');
  const positionSource = join(work, 'positions.json');
  const positionTarget = join(output, 'positions.json');
  const imageInfo = await sharp(convertedImage)
    .webp({ quality: 88, smartSubsample: true })
    .toFile(imageTarget);
  const positions = JSON.parse(readFileSync(positionSource, 'utf8'));
  writeFileSync(positionTarget, `${JSON.stringify(positions, null, 2)}\n`);
  const archivePath = join(client, 'data.grf');
  writeFileSync(
    join(output, 'manifest.json'),
    `${JSON.stringify(
      {
        authorization:
          '使用者於 2026-09-13 授權使用本機 Gravity RagnarokOnline 客戶端素材',
        sourceArchive: 'Gravity RagnarokOnline/data.grf',
        sourceArchiveSha256: hash(archivePath),
        sourceImage:
          'data/texture/유저인터페이스/worldmap_mob.bmp',
        sourceImageSha256: hash(sourceImage),
        sourcePositions:
          'data/luafiles514/lua files/worldviewdata/worldviewdata_table.lub',
        outputImage: 'public/ro/client/world-map/world-map.webp',
        outputImageSha256: hash(imageTarget),
        width: imageInfo.width,
        height: imageInfo.height,
        positionCount: positions.maps.length,
        conversion: 'BMP to WebP quality 88; dimensions and content preserved',
      },
      null,
      2,
    )}\n`,
  );
  console.log(
    `RO_WORLD_MAP_IMPORTED width=${imageInfo.width} height=${imageInfo.height} positions=${positions.maps.length}`,
  );
} finally {
  rmSync(work, { recursive: true, force: true });
}
