// Synthetic sin films for the lobby subject-framing checks (the private films are not in Git). Each of the seven films draws a magenta
// "body" exactly on the layout body box, a yellow "face" on the layout face rectangle and a cyan dot on the face centre, so where the character really is on the screen is
// read back from screenshot pixels, not from the implementation. The numbers are the ones measured on the real stills
// (lobby-showcase-layout.json; REPORT.md of g211-lobby-focus).
// The shock segment burns in film.py's own camera (film.py, private asset folder, function frame(): after the hit frame the shock image
// is scaled about the shockFocus pivot by 1+0.16*exp(-7u)+0.008*sin(5u) and shaken by 18*exp(-4.5u) along (sin 63u, cos 51u), in
// 1280-wide pixels), written here again from film.py so the expectation does not depend on the product's copy of it.
// Timeline = the manifest's: windup shockAt 5.0 shows the idle image, hit 5.18, return 7.35, then film.py's ease crossfade to 8.0 s.
// Needs `sharp` and the ffmpeg that ships with Playwright (FFMPEG overrides the path).
import fs from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {IDS, NAMES} from './lobby-film-fixture.mjs';
const require = createRequire(import.meta.url), sharp = require('sharp');

// Where the characters are: the product's own layout file (so the real numbers are what gets drawn and checked; the face rectangle is the subject, its middle is where the lobby holds the screen middle). The focus points are the
// manifest's (the camera pivot of the shock segment); they are the test's own here.
export const LAYOUT = JSON.parse(readFileSync(new URL('../../ops/ro-stack/dashboard/lobby-showcase-layout.json', import.meta.url), 'utf8'));
const FOCUS = {
  pride: {idleFocus: [0.62, 0.38], shockFocus: [0.43, 0.12]},
  wrath: {idleFocus: [0.62, 0.4], shockFocus: [0.35, 0.68]},
  envy: {idleFocus: [0.6, 0.4], shockFocus: [0.45, 0.15]},
  greed: {idleFocus: [0.65, 0.4], shockFocus: [0.45, 0.22]},
  lust: {idleFocus: [0.6, 0.4], shockFocus: [0.4, 0.15]},
  gluttony: {idleFocus: [0.62, 0.4], shockFocus: [0.35, 0.15]},
  sloth: {idleFocus: [0.7, 0.45], shockFocus: [0.42, 0.22]},
};
export const SUBJECTS = Object.fromEntries(Object.entries(FOCUS).map(([id, focus]) => {
  const {idle, shock} = LAYOUT.sins[id];
  return [id, {...focus, idleFace: idle.face, idleSubjectBox: idle.box, shockFace: shock.face, shockSubjectBox: shock.box}];
}));
export const TIMELINE = {greetFrom: 1.6, greetTo: 4.1, shockAt: 5, shockHit: 5.18, returnAt: 7.35};
const W = 640, H = 360, FPS = 10, DUR = 8;
const ease = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

function layer(box, face, camera, fill, opacity) {
  const [x0, y0, x1, y1] = box.map((v, i) => v * (i % 2 ? H : W)), [fx0, fy0, fx1, fy1] = face.map((v, i) => v * (i % 2 ? H : W)), [px, py] = [(fx0 + fx1) / 2, (fy0 + fy1) / 2];
  const transform = camera ? `translate(${camera.cx + camera.dx} ${camera.cy + camera.dy}) scale(${camera.s}) translate(${-camera.cx} ${-camera.cy})` : '';
  return `<g opacity="${opacity}" transform="${transform}"><rect width="${W}" height="${H}" fill="${fill}"/>` +
    `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="#ff00ff"/><rect x="${fx0}" y="${fy0}" width="${fx1 - fx0}" height="${fy1 - fy0}" fill="#ffff00"/><circle cx="${px}" cy="${py}" r="3" fill="#00ffff"/></g>`;
}
// Optional subject data lets NPCs use this exact renderer/camera, without changing the sin fixture.
export function frameSvg(sin, t, subjects = SUBJECTS) {
  const s = subjects[sin], timeline = s.timeline || TIMELINE, pivot = [s.shockFocus[0] * W, s.shockFocus[1] * H];
  const idle = o => layer(s.idleSubjectBox, s.idleFace, null, '#1c2433', o);
  let body;
  if (t < timeline.shockHit) body = idle(1);
  else {
    const u = t - timeline.shockHit, shake = 18 * Math.exp(-4.5 * u) * W / 1280;
    const camera = {cx: pivot[0], cy: pivot[1], s: 1 + 0.16 * Math.exp(-7 * u) + 0.008 * Math.sin(5 * u), dx: shake * Math.sin(63 * u), dy: shake * Math.cos(51 * u)};
    const shock = o => layer(s.shockSubjectBox, s.shockFace, camera, '#1d3b2a', o);
    if (t < timeline.returnAt) body = shock(1);
    else { const w = ease((t - timeline.returnAt) / (DUR - timeline.returnAt)); body = shock(1) + idle(w); }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${body}</svg>`;
}

// Encodes each film once per directory; later runs (the mutation test runs many) reuse the files.
async function encode(sin, file, subjects = SUBJECTS) {
  const ffmpeg = process.env.FFMPEG || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright/ffmpeg-1013/ffmpeg-win64.exe');
  const part = file + '.part';
  const proc = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', 'pipe:0', '-c:v', 'libvpx-vp9', '-g', '5', '-b:v', '500k', '-pix_fmt', 'yuv420p', '-f', 'webm', part], {stdio: ['pipe', 'inherit', 'inherit']});
  const closed = new Promise((resolve, reject) => proc.on('close', code => code === 0 ? resolve() : reject(new Error('ffmpeg ' + code))));
  for (let i = 0; i < DUR * FPS; i++) {
    const jpeg = await sharp(Buffer.from(frameSvg(sin, i / FPS, subjects))).jpeg({quality: 95}).toBuffer();
    if (!proc.stdin.write(jpeg)) await new Promise(r => proc.stdin.once('drain', r));
  }
  proc.stdin.end(); await closed;
  await fs.rename(part, file);
}
export async function ensureSubjectFilms(dir, {subjects = SUBJECTS, ids = Object.keys(subjects)} = {}) {
  await fs.mkdir(dir, {recursive: true});
  const films = {};
  for (const sin of ids) {
    const file = path.join(dir, `subject-${sin.replace(/[^a-z0-9_-]/gi, '_')}-${createHash('sha1').update(frameSvg(sin, 0, subjects) + frameSvg(sin, 6, subjects)).digest('hex').slice(0, 10)}.webm`);   // the layout is part of the name: a moved face never reuses an old film
    if (!(await fs.stat(file).then(s => s.size > 0, () => false))) await encode(sin, file, subjects);
    films[sin] = {film: await fs.readFile(file), poster: await sharp(Buffer.from(frameSvg(sin, 0, subjects))).jpeg().toBuffer()};
  }
  return films;
}

// The manifest is the user's asset: focus only, no subject fields (they live in the layout file).
export const subjectManifest = ({patch = {}} = {}) => ({
  weekdayTimezone: 'Asia/Taipei', timeline: TIMELINE,
  sins: IDS.map((id, i) => {
    const {idleFocus, shockFocus} = FOCUS[id];
    return {weekday: i + 1, id, name: NAMES[i], video: `films/sin-${i + 1}-${id}.mp4`, poster: `films/sin-${i + 1}-${id}-poster.jpg`, idleFocus, shockFocus, ...patch};
  }),
});

function ranged(route, body, type) {
  const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '');
  if (!range) return route.fulfill({status: 200, headers: {'content-type': type, 'accept-ranges': 'bytes'}, body});
  const start = +range[1], end = range[2] ? Math.min(+range[2], body.length - 1) : body.length - 1;
  return route.fulfill({status: 206, headers: {'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${body.length}`}, body: body.subarray(start, end + 1)});
}
/**
 * @param {import('playwright').BrowserContext} context
 * @param {Awaited<ReturnType<typeof ensureSubjectFilms>>} films
 * @param {{manifestBody?: ReturnType<typeof subjectManifest>, npcManifest?: typeof import('./draconia-check.mjs').NPC_MANIFEST | null}} [options]
 */
export async function installSubjectAssets(context, films, {manifestBody = subjectManifest(), npcManifest = null} = {}) {
  await context.route('**/api/auction/assets/manifest.json', route => route.fulfill({contentType: 'application/json', body: JSON.stringify(manifestBody)}));
  await context.route('**/api/auction/assets/films/*', route => {
    const url = route.request().url(), sin = IDS.find(id => url.includes(`-${id}`));
    if (!films[sin] && npcManifest) return route.fallback();
    return /\.mp4$/.test(url) ? ranged(route, films[sin].film, 'video/webm') : route.fulfill({contentType: 'image/jpeg', body: films[sin].poster});
  });
  if (npcManifest) await context.route('**/api/auction/assets/npcs/**', route => {
    const pathname = new URL(route.request().url()).pathname, root = '/api/auction/assets/';
    if (pathname === root + 'npcs/draconia-manifest.json') return route.fulfill({contentType: 'application/json', body: JSON.stringify(npcManifest)});
    const item = npcManifest.npcs.find(npc => pathname === root + npc.video || pathname === root + npc.poster), media = item && films[item.id];
    if (!media) return route.fallback();
    return pathname === root + item.video ? ranged(route, media.film, 'video/webm') : route.fulfill({contentType: 'image/jpeg', body: media.poster});
  });
}
