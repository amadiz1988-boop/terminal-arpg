// Synthetic lobby assets for browser tests: the private sin films are not in Git, so an 8 s stand-in film, its poster and an
// /api/auction/assets/manifest.json are served through Playwright routes. The film draws a magenta "character" at the manifest
// idleFocus (0 to 5.0 s and after 7.35 s) and at shockFocus (5.0 to 7.35 s), with the clock burnt in. From the hit frame (5.18 s)
// the character follows film.py's camera about shockFocus (punch-in, wobble, shake), and the manifest's pride entry has a
// shockCutout: a transparent frame holding only that character at the neutral camera (the stand-in for pride-shock-cutout.png).
// Needs `sharp` and the ffmpeg that ships with Playwright (FFMPEG overrides the path).
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url), sharp = require('sharp');

export const IDLE = [0.3, 0.55], SHOCK = [0.7, 0.45];
const W = 640, H = 360, FPS = 30;
export const NAMES = ['傲慢', '憤怒', '嫉妒', '貪婪', '色慾', '暴食', '怠惰'];
export const IDS = ['pride', 'wrath', 'envy', 'greed', 'lust', 'gluttony', 'sloth'];
// Taipei weekday: Wednesday 23:59:59 and Sunday 23:59:59 (UTC+8).
export const WEDNESDAY = '2026-10-28T15:59:59Z', SUNDAY = '2026-11-01T15:59:59Z', MONDAY = '2026-10-26T04:00:00Z';
export const CUTOUT_PATH = 'frames/pride-shock-cutout-v3.png';
// The Taipei weekday of each sin (MONDAY + i days).
export const dayOf = id => new Date(Date.parse(MONDAY) + IDS.indexOf(id) * 864e5).toISOString();
// film.py after the hit frame, written out again here as the oracle (u seconds after 5.18; film pixels are 1280 wide, this frame 640).
export const cameraAt = u => {
  const shake = 18 * Math.exp(-4.5 * u);
  return {s: 1 + 0.16 * Math.exp(-7 * u) + 0.008 * Math.sin(5 * u), dx: shake * Math.sin(63 * u) * W / 1280, dy: shake * Math.cos(51 * u) * W / 1280};
};
const characterSvg = (cx, cy) => `<circle cx="${cx}" cy="${cy - 45}" r="22" fill="#ff00ff"/><rect x="${cx - 24}" y="${cy - 20}" width="48" height="90" rx="8" fill="#ff00ff"/>`;

const frameSvg = t => {
  const shock = t >= 5.0 && t < 7.35, [fx, fy] = shock ? SHOCK : IDLE, cx = fx * W, cy = fy * H;
  const cam = shock && t >= 5.18 ? cameraAt(t - 5.18) : null;
  const character = cam ? `<g transform="translate(${cx + cam.dx} ${cy + cam.dy}) scale(${cam.s}) translate(${-cx} ${-cy})">${characterSvg(cx, cy)}</g>` : characterSvg(cx, cy);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="${shock ? '#1d3b2a' : '#1c2433'}"/>` +
    Array.from({length: 15}, (_, i) => `<line x1="${i * 46}" y1="0" x2="${i * 46}" y2="${H}" stroke="#ffffff22"/>`).join('') +
    character +
    `<text x="10" y="24" font-size="20" fill="#fff" font-family="Arial">t=${t.toFixed(2)}</text></svg>`;
};

// Encodes the film once per directory; later runs (the mutation test runs many) reuse the file.
export async function ensureFilm(dir) {
  await fs.mkdir(dir, {recursive: true});
  const file = path.join(dir, 'film-p3.webm');
  const have = await fs.stat(file).then(s => s.size > 0, () => false);
  if (!have) {
    const ffmpeg = process.env.FFMPEG || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright/ffmpeg-1013/ffmpeg-win64.exe');
    const part = file + '.part';
    const proc = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', 'pipe:0', '-c:v', 'libvpx-vp9', '-g', '15', '-b:v', '600k', '-pix_fmt', 'yuv420p', '-f', 'webm', part], {stdio: ['pipe', 'inherit', 'inherit']});
    const closed = new Promise((resolve, reject) => proc.on('close', code => code === 0 ? resolve() : reject(new Error('ffmpeg ' + code))));
    for (let i = 0; i < 8 * FPS; i++) {
      const jpeg = await sharp(Buffer.from(frameSvg(i / FPS))).jpeg({quality: 92}).toBuffer();
      if (!proc.stdin.write(jpeg)) await new Promise(r => proc.stdin.once('drain', r));
    }
    proc.stdin.end(); await closed;
    await fs.rename(part, file);
  }
  const [sx, sy] = SHOCK, cutout = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${characterSvg(sx * W, sy * H)}</svg>`)).png().toBuffer();
  return {film: await fs.readFile(file), poster: await sharp(Buffer.from(frameSvg(0))).jpeg().toBuffer(), cutout};
}

// A portrait stand-in of any size and length (the lobby's new format; the sample is 720x1246, about 19 s): a red square in each corner of the frame, a magenta face at face.idle or face.shock,
// and, until shockAt, a green rectangle on each region. Every mark is read back from screenshot pixels. Encoded once per parameter set; later runs reuse the file.
export const PORTRAIT_TIMELINE = {idleEnd: 6, shockAt: 12, shockHit: 12.2, returnAt: 18.2};
/** @param {string} dir @param {{width?: number, height?: number, seconds?: number, fps?: number, timeline?: typeof PORTRAIT_TIMELINE, face?: {idle: number[], shock: number[]}, regions?: number[][]}} [options] */
export async function ensurePortraitFilm(dir, {width = 720, height = 1246, seconds = 19, fps = 10, timeline = PORTRAIT_TIMELINE, face = {idle: [0.45, 0.3], shock: [0.55, 0.28]}, regions = []} = {}) {
  await fs.mkdir(dir, {recursive: true});
  const key = [width, height, seconds, fps, timeline.shockAt, timeline.returnAt, face.idle, face.shock, regions].join('_').replace(/[^0-9_]/g, '');
  const file = path.join(dir, 'portrait-' + key + '.webm'), corner = Math.round(width * 0.05);
  const svg = t => {
    const shock = t >= timeline.shockAt && t < timeline.returnAt, [fx, fy] = shock ? face.shock : face.idle;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="${shock ? '#1d3b2a' : '#1c2433'}"/>` +
      [[0, 0], [width - corner, 0], [0, height - corner], [width - corner, height - corner]].map(([x, y]) => `<rect x="${x}" y="${y}" width="${corner}" height="${corner}" fill="#ff0000"/>`).join('') +
      (t < timeline.shockAt ? regions.map(([x0, y0, x1, y1]) => `<rect x="${x0 * width}" y="${y0 * height}" width="${(x1 - x0) * width}" height="${(y1 - y0) * height}" fill="#00ff00"/>`).join('') : '') +
      `<circle cx="${fx * width}" cy="${fy * height}" r="${width * 0.05}" fill="#ff00ff"/></svg>`;
  };
  if (!await fs.stat(file).then(s => s.size > 0, () => false)) {
    const ffmpeg = process.env.FFMPEG || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright/ffmpeg-1013/ffmpeg-win64.exe'), part = file + '.part';
    const proc = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', 'pipe:0', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-g', '5', '-b:v', '800k', '-pix_fmt', 'yuv420p', '-f', 'webm', part], {stdio: ['pipe', 'ignore', 'inherit']});
    const closed = new Promise((resolve, reject) => proc.on('close', code => code === 0 ? resolve() : reject(new Error('ffmpeg ' + code))));
    for (let i = 0; i < seconds * fps; i++) {
      const jpeg = await sharp(Buffer.from(svg(i / fps))).jpeg({quality: 90}).toBuffer();
      if (!proc.stdin.write(jpeg)) await new Promise(r => proc.stdin.once('drain', r));
    }
    proc.stdin.end(); await closed;
    await fs.rename(part, file);
  }
  return {film: await fs.readFile(file), poster: await sharp(Buffer.from(svg(0))).jpeg().toBuffer()};
}

const sinEntry = i => ({weekday: i + 1, id: IDS[i], name: NAMES[i], video: `films/sin-${i + 1}-${IDS[i]}.mp4`, poster: `films/sin-${i + 1}-${IDS[i]}-poster.jpg`, idleFocus: IDLE, shockFocus: SHOCK});
export const manifest = (patch = {}) => ({weekdayTimezone: 'Asia/Taipei', timeline: {greetFrom: 1.6, greetTo: 4.1, shockAt: 5, shockHit: 5.18, returnAt: 7.35}, sins: IDS.map((_id, i) => sinEntry(i)), ...patch});

// Range-aware fulfil: a video element seeks with Range requests.
function ranged(route, body, type) {
  const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '');
  if (!range) return route.fulfill({status: 200, headers: {'content-type': type, 'accept-ranges': 'bytes'}, body});
  const start = +range[1], end = range[2] ? Math.min(+range[2], body.length - 1) : body.length - 1;
  return route.fulfill({status: 206, headers: {'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${body.length}`}, body: body.subarray(start, end + 1)});
}

// manifestBody: an object (served as JSON), a string (served raw, for malformed bodies) or null (404).
// cutoutPath: a shockCutout to give every sin in the layout file (null: none for all; undefined: the shipped paths); the rest of the shipped layout file stays as it is.
export async function installLobbyAssets(context, {film, poster, cutout}, {manifestBody = manifest(), cutoutPath} = {}) {
  await context.route('**/lobby-showcase-layout.json', async route => {
    const layout = await (await route.fetch()).json();
    delete layout.films; // stand-in films keep the manifest's names
    // The stand-in face centre is IDLE / SHOCK; the shipped rectangles describe the real artwork.
    const face = ([x, y]) => [x - 0.01, y - 0.01, x + 0.01, y + 0.01];
    for (const id of IDS) {
      Object.assign(layout.sins[id].idle, {face: face(IDLE)}); Object.assign(layout.sins[id].shock, {face: face(SHOCK)});
      if (cutoutPath === null) delete layout.sins[id].shockCutout; else if (cutoutPath !== undefined) layout.sins[id].shockCutout = cutoutPath;
    }
    await route.fulfill({contentType: 'application/json', body: JSON.stringify(layout)});
  });
  await context.route('**/api/auction/assets/manifest.json', route => manifestBody === null ? route.fulfill({status: 404, body: ''})
    : route.fulfill({contentType: 'application/json', body: typeof manifestBody === 'string' ? manifestBody : JSON.stringify(manifestBody)}));
  await context.route('**/api/auction/assets/films/*', route => /\.mp4$/.test(route.request().url()) ? ranged(route, film, 'video/webm') : route.fulfill({contentType: 'image/jpeg', body: poster}));
  await context.route('**/api/auction/assets/frames/*', route => /missing/.test(route.request().url()) ? route.fulfill({status: 404, body: ''}) : route.fulfill({contentType: 'image/png', body: cutout}));
  // The Valkyrie NPC showcase plays through the same stand-in.
  await context.route('**/assets/ui-themes/valkyrie/*', route => /\.mp4$/.test(route.request().url()) ? ranged(route, film, 'video/webm') : route.fulfill({contentType: 'image/jpeg', body: poster}));
}
