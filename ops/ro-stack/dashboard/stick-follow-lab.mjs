// G8L-211 搖桿帶動鏡頭的試玩頁（stick-follow-lab.html；遊戲頁不載）：免登入、沒有遊戲素材、不發任何請求。
// 搖桿就是遊戲那一支（odin-explore.mjs），轉鏡頭就是遊戲那一套（odin-stick-follow.mjs）；伺服器換成這裡的假人偶：收到方向就一直往那邊走，跟 Native 一樣。
// 鏡頭照原廠：俯角 50 度、鏡片 15 度、每格追上目標的那條算式（vendor/rbl/Renderer/Camera.js update）；拖曳一個畫面寬轉 720 度、連點兩下回正（:322、:384）。
import { createOdinExplore } from './odin-explore.mjs';
import { createTurn } from './odin-stick-follow.mjs';

const $ = id => document.getElementById(id), canvas = $('floor'), pen = canvas.getContext('2d'), RAD = Math.PI / 180;
const NAMES = ['北', '西北', '西', '西南', '南', '東南', '東', '東北'], SPEEDS = { slow: { max: 60, gain: 180 }, mid: {}, fast: { max: 140, gain: 500 } };
const DIST = 62.5, TILT = 50 * RAD, CELLS = 1 / 0.15; // 原廠縮放 125 的距離；人物每 150 毫秒走一格
const cam = { yaw: 0, final: 0 }, hero = { x: 0, y: 0, dir: null, face: 4, step: 0 };
let mode = 'mid', turn = createTurn(), sent = 0, last = 0, finger = null, tapped = { t: -1e9, x: 0, y: 0 };

document.documentElement.classList.add('odin-fs'); // 全螢幕探索：只有這時鏡頭能轉
const direction = () => Math.floor((cam.yaw + 22.5) / 45) % 8;
const stick = createOdinExplore({ win: $('win'), charId: () => 1, viewerToken: () => 'lab', camera: direction, nav: () => null, storage: { getItem: () => '1', setItem() {} },
  post: (_id, body) => { sent += 1; hero.dir = body.dir ?? null; if (hero.dir !== null) hero.face = hero.dir; return Promise.resolve({}); },
  look: (x, y) => {
    if (x === null) { finger = null; return; }
    if (finger) { cam.final -= ((x - finger.x) / innerWidth) * 720; finger = { x, y }; return; }
    const t = performance.now(); if (t - tapped.t < 500 && Math.hypot(x - tapped.x, y - tapped.y) < 10) cam.final = 0;
    finger = { x, y }; tapped = { t, x, y };
  },
  follow: { on: () => mode !== 'off', yaw: () => cam.yaw, turn: (dir, held) => turn.aim(dir, held) } });
stick.update({ allowed: true, dir: null, near: [] });
$('speed').addEventListener('change', event => { mode = event.target.value; turn = createTurn(SPEEDS[mode]); });

// 地面上的一點（世界格子，z 往上）→ 畫面 [x, y, 遠近]
let wide = 0, high = 0, lens = 0, sin = 0, cos = 1;
function at(x, y, z = 0) {
  const dx = x - hero.x, dy = y - hero.y, side = dx * cos + dy * sin, ahead = dy * cos - dx * sin, far = DIST + ahead * Math.cos(TILT) - z * Math.sin(TILT);
  return [wide / 2 + (lens * side) / far, high * 0.52 - (lens * (ahead * Math.sin(TILT) + z * Math.cos(TILT))) / far, far];
}
function shape(points, fill) { pen.beginPath(); for (const [x, y] of points) pen.lineTo(x, y); pen.closePath(); pen.fillStyle = fill; pen.fill(); }
function dot(x, y, r, fill) { pen.beginPath(); pen.arc(x, y, r, 0, 7); pen.fillStyle = fill; pen.fill(); }
const stone = (x, y) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) % 37 === 0; }; // 固定位置的石柱，看得出人在走、畫面在轉

function draw() {
  const dpr = Math.min(2, devicePixelRatio || 1);
  if (canvas.width !== Math.round(innerWidth * dpr) || canvas.height !== Math.round(innerHeight * dpr)) { canvas.width = Math.round(innerWidth * dpr); canvas.height = Math.round(innerHeight * dpr); }
  wide = innerWidth; high = innerHeight; lens = high / 2 / Math.tan(7.5 * RAD); sin = Math.sin(cam.yaw * RAD); cos = Math.cos(cam.yaw * RAD);
  pen.setTransform(dpr, 0, 0, dpr, 0, 0); pen.fillStyle = '#5b8f63'; pen.fillRect(0, 0, wide, high);
  const R = 15, X = Math.floor(hero.x), Y = Math.floor(hero.y), posts = [];
  for (let y = Y - R; y <= Y + R; y++) for (let x = X - R; x <= X + R; x++) {
    if ((x + y) & 1) shape([at(x, y), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1)], '#4d7f58');
    if (stone(x, y)) posts.push([x + 0.5, y + 0.5]);
  }
  pen.textAlign = 'center'; pen.textBaseline = 'middle'; pen.font = '700 22px system-ui, sans-serif';
  for (const [name, x, y, color] of [['北', 0, 1, '#e4572e'], ['西', -1, 0, '#2e6fe4'], ['南', 0, -1, '#444'], ['東', 1, 0, '#8a4fd0']]) {
    const [sx, sy] = at(hero.x + x * 3, hero.y + y * 3); dot(sx, sy, 19, '#fff'); dot(sx, sy, 17, color); pen.fillStyle = '#fff'; pen.fillText(name, sx, sy + 1);
  }
  const tall = posts.map(([x, y]) => ({ far: at(x, y)[2], paint: () => { const [a, b] = at(x, y), [c, d] = at(x, y, 1.4); pen.strokeStyle = '#8d8578'; pen.lineWidth = 12; pen.lineCap = 'round'; pen.beginPath(); pen.moveTo(a, b); pen.lineTo(c, d); pen.stroke(); } }));
  tall.push({ far: DIST, paint: doll });
  for (const t of tall.sort((a, b) => b.far - a.far)) t.paint();
}
// 人偶：走路時腳前後擺；看得到臉＝面向玩家
function doll() {
  const turned = (hero.face * 45 - cam.yaw) * RAD, away = Math.cos(turned), side = -Math.sin(turned), [x, y] = at(hero.x, hero.y), u = lens / DIST, swing = hero.dir === null ? 0 : Math.sin(hero.step * 9) * 0.22;
  pen.globalAlpha = 0.3; pen.beginPath(); pen.ellipse(x, y, u * 0.5, u * 0.34, 0, 0, 7); pen.fillStyle = '#000'; pen.fill(); pen.globalAlpha = 1;
  pen.lineCap = 'round'; pen.lineWidth = u * 0.2; pen.strokeStyle = '#33415c';
  for (const s of [-1, 1]) { pen.beginPath(); pen.moveTo(x + s * u * 0.13, y - u * 0.5); pen.lineTo(x + s * u * 0.13 + s * swing * u * side, y - u * 0.06 - Math.max(0, s * swing) * u * 0.6); pen.stroke(); }
  pen.lineWidth = u * 0.52; pen.strokeStyle = '#d1495b'; pen.beginPath(); pen.moveTo(x, y - u * 0.62); pen.lineTo(x, y - u * 0.95); pen.stroke();
  dot(x, y - u * 1.5, u * 0.36, away > 0.3 ? '#5a3825' : '#f3c9a5'); if (away <= 0.3) { pen.beginPath(); pen.arc(x, y - u * 1.54, u * 0.37, Math.PI, 0); pen.fillStyle = '#5a3825'; pen.fill(); }
  if (away <= 0.3) for (const s of [-1, 1]) dot(x + u * (side * 0.2 + s * 0.13 * Math.max(0.3, -away)), y - u * 1.44, u * 0.05, '#222');
}
const say = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };
function tick(ts) {
  const dt = last ? Math.min(0.25, (ts - last) / 1000) : 0; last = ts;
  const to = turn.frame(dt, cam.yaw, cam.final, finger !== null); if (to !== null) cam.final = to;
  if (Math.abs(cam.final) > 270) { const lap = Math.sign(cam.final) * 360; cam.final -= lap; cam.yaw -= lap; }
  cam.yaw += (cam.final - cam.yaw) * Math.min(1, dt * 6) * 2;
  if (hero.dir !== null) { const a = hero.dir * 45 * RAD; hero.x -= Math.sin(a) * CELLS * dt; hero.y += Math.cos(a) * CELLS * dt; hero.step += dt; }
  draw();
  say('going', hero.dir === null ? '停' : NAMES[hero.dir]); say('facing', NAMES[((Math.round(cam.yaw / 45) % 8) + 8) % 8]); say('count', String(sent));
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
