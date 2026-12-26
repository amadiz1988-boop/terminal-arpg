// 世界樹七個服務共用的框（使用者 12/24）：上半角色影片，下半一塊霧面玻璃板；標題列、收合、關閉、分頁、音樂鈕的位置都只在這裡定。
// 只有一層模糊（板子）、一支影片、沒有玻璃畫布。內容由各服務自己放進 body／foot。樣式在 liquid-glass.css 檔尾「服務外殼」。
import {audioControl} from './service-audio.mjs';

const make = (tag, className = '', text) => { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; };
const button = (className, label) => { const b = make('button', className); b.type = 'button'; b.setAttribute('aria-label', label); return b; };

// tabs: [{id, label}]；onClose：×。回傳的節點由服務自己填。
// stage(film)：影片有自己演出的服務（精煉、合成、轉職）自己把影片放進 film，它放進去的音量鈕會移到板子上方的固定位置。
// quiet：沒有影片也沒有聲音鈕，只有板子（隨身倉庫、隨身商店：掛機中開，不下載影片、不換音樂）。
// play：上方大半是可以拖曳的整頁畫面（附魔的機關），板子縮到內容高。那一塊的手勢都歸它，瀏覽器不捲動也不縮放；只有板子上的 − 和 × 會收合、關閉。
export function createServiceShell({title, tabs = [], onTab = () => {}, onClose = () => {}, canFold = () => true, stage = null, play = false, quiet = false} = {}) {
  const root = make('div', play ? 'svc svc-short svc-play' : quiet ? 'svc svc-quiet' : 'svc'), film = make('div', 'svc-film'), video = stage || quiet ? null : make('video');
  if (video) { Object.assign(video, {muted: true, loop: true, playsInline: true, preload: 'auto'}); film.append(video); }
  const own = stage?.(film);
  const cap = make('div', 'svc-cap'), plate = make('div', 'svc-plate lg-rim'), song = make('small', 'svc-song');
  plate.hidden = true;
  const ownSound = film.querySelector('.service-audio'), sound = ownSound || quiet ? {node: ownSound ?? make('span'), dispose() {}} : audioControl();
  sound.node.classList.add('svc-sound');
  cap.append(plate, song, sound.node);
  const board = make('section', 'svc-board lg-panel'); board.setAttribute('aria-label', title);
  const head = make('header', 'svc-head'), heading = make('h2', '', title), aside = make('div', 'svc-aside');
  const fold = button('svc-round svc-min lg-rim', '收合'), close = button('svc-round svc-x lg-rim', '關閉');
  head.append(heading, aside, fold, close);
  const nav = make('nav', 'svc-seg lg-rim'), body = make('div', 'svc-body'), foot = make('div', 'svc-foot');
  nav.setAttribute('role', 'tablist'); nav.hidden = !tabs.length;
  for (const {id, label} of tabs) {
    const b = make('button', '', label); b.type = 'button'; b.dataset.view = id; b.setAttribute('role', 'tab');
    b.onclick = () => onTab(id); nav.append(b);
  }
  board.append(head, nav, body, foot);
  root.append(...(quiet ? [] : [film, cap]), board);
  // 手機擋自動播放時，第一次點畫面要補播音樂；film 本身點不到，由外殼轉過去。
  if (stage && !play) root.addEventListener('pointerdown', () => film.dispatchEvent(new Event('pointerdown')));
  fold.onclick = () => {
    if (!canFold()) return;
    const folded = root.classList.toggle('svc-folded');
    fold.setAttribute('aria-label', folded ? '展開' : '收合'); fold.setAttribute('aria-expanded', String(!folded));
    aim();
  };
  close.onclick = () => onClose();

  // 影片裁切：把人物的位置（focus，影片內 0～1）放到看得到的那一塊正中間；震撼段（shock.at～shock.until）換看另一點。
  let focus = null, shock = null;
  const at = (box, size, point, target) => box === size ? 50 : Math.min(100, Math.max(0, (target - point * size) / (box - size) * 100));
  function aim() {
    const w = film.clientWidth, h = film.clientHeight;
    if (!focus || !w || !h) return;
    const k = Math.max(w / 1280, h / 720), side = board.offsetWidth < w * 0.7 && !root.classList.contains('svc-folded'); // 寬螢幕：板子在左邊
    const t = video.currentTime, point = shock && t >= shock.at - 0.2 && t < shock.until ? shock.focus : focus;
    const position = at(w, 1280 * k, point[0], side ? (board.offsetWidth + w) / 2 : w / 2).toFixed(1) + '% ' + at(h, 720 * k, point[1], h * 0.42).toFixed(1) + '%';
    if (video.style.objectPosition !== position) video.style.objectPosition = position;
  }
  video?.addEventListener('timeupdate', aim); video?.addEventListener('loadedmetadata', aim);
  const resize = video && globalThis.ResizeObserver ? new ResizeObserver(aim) : null; resize?.observe(film);
  function setFilm(next) {
    if (video.getAttribute('src') === next.src) return;
    ({focus, shock = null} = next);
    video.poster = next.poster ?? ''; video.src = next.src; aim();
    video.play().catch(() => {});
  }
  return {root, film, stage: own, video, plate, song, board, heading, aside, nav, body, foot, fold, close, setFilm,
    setPlate(text, small = '') { plate.textContent = text; if (small) plate.append(make('small', '', small)); plate.hidden = !text; },
    // 蓋住板子的畫面（開獎）：在原來的位置放同一顆 ×。
    cover(over) {
      const at = close.getBoundingClientRect(), x = button('svc-round svc-x svc-over', '關閉');
      x.style.left = at.left + 'px'; x.style.top = at.top + 'px'; x.onclick = () => close.click(); over.append(x);
    },
    selectTab(id) { for (const b of nav.children) b.setAttribute('aria-selected', String(b.dataset.view === id)); },
    dispose() {
      resize?.disconnect(); sound.dispose();
      if (video) { video.pause(); video.removeAttribute('src'); video.removeAttribute('poster'); video.load(); } // 影片解碼器要真的放掉
      root.remove();
    }};
}

// 外殼裡的確認小視窗：Esc、返回都只關掉它自己。onSubmit 回 false 表示還不能關。
export function serviceDialog(scene, {title, label = title, okText, cancelText = '返回', className = '', onSubmit, onCancel = () => {}}) {
  scene.querySelector('.svc-dialog')?.remove();
  const over = make('div', 'svc-dialog town-service-quantity'), form = make('form', 'svc-sheet lg-rim ' + className), body = make('div', 'svc-sheet-body');
  form.setAttribute('role', 'dialog'); form.setAttribute('aria-modal', 'true'); form.setAttribute('aria-label', label);
  const actions = make('div', 'svc-sheet-actions'), cancel = make('button', 'svc-plain', cancelText), ok = make('button', 'svc-key primary', okText);
  cancel.type = 'button'; ok.type = 'submit'; actions.append(cancel, ok);
  form.append(make('h3', '', title), body, actions); over.append(form);
  const close = () => over.remove();
  cancel.addEventListener('click', () => { close(); onCancel(); });
  form.addEventListener('submit', event => { event.preventDefault(); if (onSubmit() !== false) close(); });
  form.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); cancel.click(); } });
  scene.append(over);
  return {body, ok, cancel, close};
}

// 原本自己一頁的程式（轉蛋、拍賣）搬進遊戲頁：查元素只查自己的容器；監聽和影格都登記在 signal 上，dispose 一次全收。
export function mountScope(root) {
  const life = new AbortController(), {signal} = life;
  const on = target => (type, fn, options) => target.addEventListener(type, fn, {...(typeof options === 'object' ? options : {capture: options === true}), signal});
  return {signal, window: {addEventListener: on(window), dispatchEvent: event => window.dispatchEvent(event), get roAssetResolver() { return window.roAssetResolver; }},
    document: {querySelector: s => root.querySelector(s), querySelectorAll: s => root.querySelectorAll(s),
      getElementById: id => root.querySelector('#' + CSS.escape(id)), createElement: tag => document.createElement(tag),
      addEventListener: on(document), removeEventListener: (...args) => document.removeEventListener(...args), get activeElement() { return document.activeElement; }, get hidden() { return document.hidden; }},
    dispose() { life.abort(); }};
}

// 和 service-push.mjs 的 connectServicePush 同樣的呼叫方式，但不另開連線：吃遊戲頁那一條已經收到的（app.js 發的 native:* 事件）。
// 斷線鎖定、30 秒回登入都由遊戲頁自己處理。被別台接手：遊戲頁收掉所有指令觀察（CommandTracking.cancelAll），這裡跟著叫 onTaken，送出中的那一次不再接著播。
export function connectPagePush({characterId, onMail = () => {}, onService = () => {}, onReenter = () => {}, onPosition = () => {}, onState = () => {}, onTaken = () => {}} = {}) {
  const life = new AbortController(), listen = (type, fn) => window.addEventListener(type, ({detail}) => fn(detail), {signal: life.signal});
  const own = state => Number(state?.character?.charId) === characterId;
  listen('native:mail', onMail);
  listen('native:service', onService);
  listen('native:state', state => {
    if (!own(state)) return;
    const map = state.derived?.map ?? state.character?.map;
    if (map) onPosition({map, x: state.derived?.playerX, y: state.derived?.playerY});
    onState(state);
  });
  listen('native:reenter', () => onReenter({reason: 'reconnect'}));
  const watchTaken = () => globalThis.CommandTracking.scope(life.signal).signal.addEventListener('abort', () => {
    if (!life.signal.aborted) { watchTaken(); onTaken(); }
  }, {once: true});
  watchTaken();
  return {stop: () => life.abort(), isLocked: () => false};
}

// 一個服務自己的樣式：第一次打開才載入，之後留著。
const styles = new Map();
export function loadStyle(href) {
  if (!styles.has(href)) styles.set(href, new Promise(done => {
    const link = Object.assign(document.createElement('link'), {rel: 'stylesheet', href, onload: done, onerror: done});
    document.body.append(link); // 頁面自己的樣式在 body（index.html），接在它們後面才蓋得過
  }));
  return styles.get(href);
}
