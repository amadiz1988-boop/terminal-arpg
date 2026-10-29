// Synthetic sin films for the lobby subject-framing checks (the private films are not in Git). Each of the seven films draws a magenta
// "body" exactly on the manifest subject box and a cyan dot on the subject point, so where the character really is on the screen is
// read back from screenshot pixels, not from the implementation. The numbers are the ones measured on the real stills
// (private manifest, E:/codex-task-data/g211-lobby-focus/REPORT.md).
// The shock segment burns in film.py's own camera (film.py, private asset folder, function frame(): after the hit frame the shock image
// is scaled about the shockFocus pivot by 1+0.16*exp(-7u)+0.008*sin(5u) and shaken by 18*exp(-4.5u) along (sin 63u, cos 51u), in
// 1280-wide pixels), written here again from film.py so the expectation does not depend on the product's copy of it.
// Timeline = the manifest's: windup shockAt 5.0 shows the idle image, hit 5.18, return 7.35, then film.py's ease crossfade to 8.0 s.
// Needs `sharp` and the ffmpeg that ships with Playwright (FFMPEG overrides the path).
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {IDS, NAMES} from './lobby-film-fixture.mjs';
const require = createRequire(import.meta.url), sharp = require('sharp');

export const SUBJECTS = {
  pride: {idleFocus: [0.62, 0.38], shockFocus: [0.43, 0.12], idleSubject: [0.669, 0.303], idleSubjectBox: [0.58, 0.056, 0.818, 1], shockSubject: [0.537, 0.324], shockSubjectBox: [0.437, 0.022, 0.762, 1]},
  wrath: {idleFocus: [0.62, 0.4], shockFocus: [0.35, 0.68], idleSubject: [0.617, 0.283], idleSubjectBox: [0.505, 0.063, 0.743, 1], shockSubject: [0.647, 0.199], shockSubjectBox: [0.522, 0.039, 0.781, 0.712]},
  envy: {idleFocus: [0.6, 0.4], shockFocus: [0.45, 0.15], idleSubject: [0.6, 0.26], idleSubjectBox: [0.516, 0.054, 0.681, 1], shockSubject: [0.55, 0.471], shockSubjectBox: [0.44, 0.3, 0.711, 1]},
  greed: {idleFocus: [0.65, 0.4], shockFocus: [0.45, 0.22], idleSubject: [0.62, 0.25], idleSubjectBox: [0.5, 0.005, 0.78, 1], shockSubject: [0.601, 0.378], shockSubjectBox: [0.478, 0.192, 0.699, 0.999]},
  lust: {idleFocus: [0.6, 0.4], shockFocus: [0.4, 0.15], idleSubject: [0.639, 0.283], idleSubjectBox: [0.553, 0.074, 0.739, 1], shockSubject: [0.583, 0.394], shockSubjectBox: [0.398, 0.205, 0.679, 1]},
  gluttony: {idleFocus: [0.62, 0.4], shockFocus: [0.35, 0.15], idleSubject: [0.65, 0.259], idleSubjectBox: [0.547, 0.044, 0.796, 1], shockSubject: [0.682, 0.342], shockSubjectBox: [0.557, 0.101, 0.818, 1]},
  sloth: {idleFocus: [0.7, 0.45], shockFocus: [0.42, 0.22], idleSubject: [0.62, 0.35], idleSubjectBox: [0.28, 0.07, 0.95, 1], shockSubject: [0.682, 0.362], shockSubjectBox: [0.448, 0.125, 0.879, 1]},
};
export const TIMELINE = {greetFrom: 1.6, greetTo: 4.1, shockAt: 5, shockHit: 5.18, returnAt: 7.35};
const W = 640, H = 360, FPS = 10, DUR = 8;
const ease = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

function layer(box, point, camera, fill, opacity) {
  const [x0, y0, x1, y1] = box.map((v, i) => v * (i % 2 ? H : W)), [px, py] = [point[0] * W, point[1] * H];
  const transform = camera ? `translate(${camera.cx + camera.dx} ${camera.cy + camera.dy}) scale(${camera.s}) translate(${-camera.cx} ${-camera.cy})` : '';
  return `<g opacity="${opacity}" transform="${transform}"><rect width="${W}" height="${H}" fill="${fill}"/>` +
    `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="#ff00ff"/><circle cx="${px}" cy="${py}" r="5" fill="#00ffff"/></g>`;
}
export function frameSvg(sin, t) {
  const s = SUBJECTS[sin], pivot = [s.shockFocus[0] * W, s.shockFocus[1] * H];
  const idle = o => layer(s.idleSubjectBox, s.idleSubject, null, '#1c2433', o);
  let body;
  if (t < TIMELINE.shockHit) body = idle(1);
  else {
    const u = t - TIMELINE.shockHit, shake = 18 * Math.exp(-4.5 * u) * W / 1280;
    const camera = {cx: pivot[0], cy: pivot[1], s: 1 + 0.16 * Math.exp(-7 * u) + 0.008 * Math.sin(5 * u), dx: shake * Math.sin(63 * u), dy: shake * Math.cos(51 * u)};
    const shock = o => layer(s.shockSubjectBox, s.shockSubject, camera, '#1d3b2a', o);
    if (t < TIMELINE.returnAt) body = shock(1);
    else { const w = ease((t - TIMELINE.returnAt) / (DUR - TIMELINE.returnAt)); body = shock(1) + idle(w); }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${body}</svg>`;
}

// Encodes each film once per directory; later runs (the mutation test runs many) reuse the files.
async function encode(sin, file) {
  const ffmpeg = process.env.FFMPEG || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright/ffmpeg-1013/ffmpeg-win64.exe');
  const part = file + '.part';
  const proc = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', 'pipe:0', '-c:v', 'libvpx-vp9', '-g', '5', '-b:v', '500k', '-pix_fmt', 'yuv420p', '-f', 'webm', part], {stdio: ['pipe', 'inherit', 'inherit']});
  const closed = new Promise((resolve, reject) => proc.on('close', code => code === 0 ? resolve() : reject(new Error('ffmpeg ' + code))));
  for (let i = 0; i < DUR * FPS; i++) {
    const jpeg = await sharp(Buffer.from(frameSvg(sin, i / FPS))).jpeg({quality: 95}).toBuffer();
    if (!proc.stdin.write(jpeg)) await new Promise(r => proc.stdin.once('drain', r));
  }
  proc.stdin.end(); await closed;
  await fs.rename(part, file);
}
export async function ensureSubjectFilms(dir) {
  await fs.mkdir(dir, {recursive: true});
  const films = {};
  for (const sin of IDS) {
    const file = path.join(dir, `subject-${sin}.webm`);
    if (!(await fs.stat(file).then(s => s.size > 0, () => false))) await encode(sin, file);
    films[sin] = {film: await fs.readFile(file), poster: await sharp(Buffer.from(frameSvg(sin, 0))).jpeg().toBuffer()};
  }
  return films;
}

export const subjectManifest = ({subject = true, patch = {}} = {}) => ({
  weekdayTimezone: 'Asia/Taipei', timeline: TIMELINE,
  sins: IDS.map((id, i) => {
    const {idleFocus, shockFocus, ...rest} = SUBJECTS[id];
    return {weekday: i + 1, id, name: NAMES[i], video: `films/sin-${i + 1}-${id}.mp4`, poster: `films/sin-${i + 1}-${id}-poster.jpg`, idleFocus, shockFocus, ...(subject ? rest : {}), ...patch};
  }),
});

function ranged(route, body, type) {
  const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '');
  if (!range) return route.fulfill({status: 200, headers: {'content-type': type, 'accept-ranges': 'bytes'}, body});
  const start = +range[1], end = range[2] ? Math.min(+range[2], body.length - 1) : body.length - 1;
  return route.fulfill({status: 206, headers: {'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${body.length}`}, body: body.subarray(start, end + 1)});
}
export async function installSubjectAssets(context, films, {manifestBody = subjectManifest()} = {}) {
  await context.route('**/api/auction/assets/manifest.json', route => route.fulfill({contentType: 'application/json', body: JSON.stringify(manifestBody)}));
  await context.route('**/api/auction/assets/films/*', route => {
    const url = route.request().url(), sin = IDS.find(id => url.includes(`-${id}`));
    return /\.mp4$/.test(url) ? ranged(route, films[sin].film, 'video/webm') : route.fulfill({contentType: 'image/jpeg', body: films[sin].poster});
  });
}
