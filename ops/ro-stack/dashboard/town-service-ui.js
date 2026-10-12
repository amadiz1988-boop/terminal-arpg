// Town service entry on the original RO minimap: Kafra Storage, Shop and
// Refinery. The minimap stays the only map engine; this module adds original
// client markers, a PLAYER_SERVICE_INTENT, and service surfaces that replace
// the minimap once the character stands inside the service zone.
// V1 is a local prototype: it only runs when town-service preview is enabled
// and its surfaces use isolated preview data (no server mutation).
import {
  TOWN_SERVICE_ICONS, SERVICE_INTENT_STATUS, advanceServiceIntent, closeServiceIntent,
  createServiceIntent, hasTownMinimapMarks, isTownServiceMap, markersForMap, serviceById, townForMap,
} from '/town-service-zones.mjs';
import { TOWN_SERVICE_PREVIEW } from '/town-service-fixtures.mjs';
import {
  KAFRA_ROTATION_STORAGE_KEY, KAFRA_THEME_STORAGE_KEY, kafraImageUrl, kafraThemes,
  resetKafraRotation, resolveKafraTheme, takeKafraImage,
} from '/kafra-themes.mjs';

const localHost = ['127.0.0.1', 'localhost'].includes(location.hostname);
const enabled = document.documentElement.dataset.townServicePreview === '1' ||
  (localHost && new URLSearchParams(location.search).get('townServicePreview') === '1');

const state = {
  intent: null,
  position: null,
  surface: null,
  kafraManifest: null,
  kafraTheme: null,
};
const $ = (selector, root = document) => root.querySelector(selector);
const create = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const repaint = () => window.requestMinimapPaint?.();
const zeny = (value) => `${Number(value).toLocaleString('en-US')} Zeny`;

function readJson(storage, key) {
  try { return JSON.parse(storage.getItem(key) ?? 'null'); } catch { return null; }
}

// ---------- Kafra theme (系統設定 → 介面／主題 → 卡普拉主題) ----------
async function loadKafraManifest() {
  if (state.kafraManifest) return state.kafraManifest;
  const response = await fetch('/kafra-themes-manifest.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('kafra manifest unavailable');
  state.kafraManifest = await response.json();
  state.kafraTheme = resolveKafraTheme(state.kafraManifest, localStorage.getItem(KAFRA_THEME_STORAGE_KEY));
  return state.kafraManifest;
}

function selectKafraTheme(themeId) {
  const manifest = state.kafraManifest;
  const next = resolveKafraTheme(manifest, themeId);
  if (!next) return;
  state.kafraTheme = next;
  localStorage.setItem(KAFRA_THEME_STORAGE_KEY, next);
  sessionStorage.setItem(KAFRA_ROTATION_STORAGE_KEY, JSON.stringify(resetKafraRotation(next)));
  renderKafraThemeOptions();
}

function renderKafraThemeOptions() {
  const host = $('#kafraTheme');
  if (!host || !state.kafraManifest) return;
  host.replaceChildren(...kafraThemes(state.kafraManifest).map((theme) => {
    const option = create('button', 'kafra-theme-option');
    option.type = 'button';
    option.setAttribute('role', 'radio');
    option.dataset.kafraTheme = theme.id;
    const selected = theme.id === state.kafraTheme;
    option.setAttribute('aria-checked', String(selected));
    option.classList.toggle('selected', selected);
    const thumb = create('span', 'kafra-theme-thumb');
    const image = create('img');
    image.alt = '';
    image.loading = 'lazy';
    image.src = kafraImageUrl(state.kafraManifest, theme.id, theme.images[0]);
    thumb.append(image);
    const label = create('span', 'kafra-theme-label',
      theme.id === state.kafraManifest.defaultTheme ? `${theme.label}（預設）` : theme.label);
    const count = create('small', 'kafra-theme-count', `${theme.images.length} 張`);
    option.append(thumb, label, count);
    option.addEventListener('click', () => selectKafraTheme(theme.id));
    return option;
  }));
}

function nextKafraImage() {
  const manifest = state.kafraManifest;
  if (!manifest) return null;
  const pick = takeKafraImage(manifest, state.kafraTheme,
    readJson(sessionStorage, KAFRA_ROTATION_STORAGE_KEY));
  if (pick) sessionStorage.setItem(KAFRA_ROTATION_STORAGE_KEY, JSON.stringify(pick.rotation));
  return pick;
}

// ---------- Minimap markers ----------
function markerLayer() {
  const wrap = $('.map-window .minimap-wrap');
  if (!wrap) return null;
  let layer = $('.town-service-markers', wrap);
  if (!layer) {
    layer = create('div', 'town-service-markers');
    wrap.append(layer);
  }
  return layer;
}

function statusLine() {
  const wrap = $('.map-window .minimap-wrap');
  if (!wrap) return null;
  let line = $('.town-service-status', wrap);
  if (!line) {
    line = create('div', 'town-service-status');
    line.setAttribute('aria-live', 'polite');
    wrap.append(line);
  }
  return line;
}

function renderStatus() {
  const line = statusLine();
  if (!line) return;
  const layer = markerLayer();
  if (layer) {
    layer.dataset.intent = state.intent?.status ?? '';
    layer.dataset.intentService = state.intent?.serviceId ?? '';
  }
  const service = state.intent && serviceById(state.intent.serviceId);
  if (!service || state.intent.status !== SERVICE_INTENT_STATUS.NAVIGATING) {
    line.hidden = true;
    line.replaceChildren();
    return;
  }
  line.hidden = false;
  const cancel = create('button', 'town-service-cancel', '×');
  cancel.type = 'button';
  cancel.title = '取消前往';
  cancel.setAttribute('aria-label', '取消前往');
  cancel.addEventListener('click', cancelIntent);
  line.replaceChildren(create('span', '', `前往 ${service.npcName}・${service.serviceName}`), cancel);
}

function renderMarkers({ map, projected, canvas }) {
  const layer = markerLayer();
  if (!layer) return;
  const markers = !state.surface && hasTownMinimapMarks(map) ? markersForMap(map) : [];
  // Map canvas pixels to the layer using the canvas' painted box, so markers
  // stay on the same spot as everything drawn on the canvas.
  const canvasBox = canvas.getBoundingClientRect?.() ?? { left: 0, top: 0, width: 1, height: 1 };
  const layerBox = layer.getBoundingClientRect();
  const scaleX = canvasBox.width / (canvas.width || 1);
  const scaleY = canvasBox.height / (canvas.height || 1);
  const offsetX = canvasBox.left - layerBox.left;
  const offsetY = canvasBox.top - layerBox.top;
  const existing = new Map([...layer.children].map((node) => [node.dataset.key, node]));
  const keep = new Set();
  for (const marker of markers) {
    const key = `${marker.serviceId}:${marker.map}:${marker.x}:${marker.y}`;
    keep.add(key);
    let button = existing.get(key);
    if (!button) {
      button = create('button', 'town-service-marker');
      button.type = 'button';
      button.dataset.key = key;
      if (marker.serviceId) {
        button.dataset.serviceId = marker.serviceId;
        button.dataset.serviceType = marker.type;
      } else {
        // Original minimap mark without a player service: name only.
        button.classList.add('info-only');
      }
      button.setAttribute('aria-label', marker.label);
      const icon = create('img');
      icon.src = TOWN_SERVICE_ICONS[marker.icon];
      icon.alt = '';
      icon.draggable = false;
      icon.addEventListener('error', () => { button.dataset.iconStatus = 'missing'; icon.remove(); });
      button.append(icon, create('span', 'town-service-tooltip', marker.label));
      button.addEventListener('click', () => {
        if (marker.serviceId) startIntent(marker.serviceId);
      });
      layer.append(button);
    }
    const pixel = projected(marker.x, marker.y);
    button.style.left = `${offsetX + pixel.x * scaleX}px`;
    button.style.top = `${offsetY + pixel.y * scaleY}px`;
    button.classList.toggle('targeted', state.intent?.serviceId === marker.serviceId &&
      state.intent.status === SERVICE_INTENT_STATUS.NAVIGATING);
  }
  for (const [key, node] of existing) if (!keep.has(key)) node.remove();
}

// ---------- Intent ----------
function startIntent(serviceId) {
  const layer = markerLayer();
  if (!state.position) {
    if (layer) layer.dataset.intentError = 'NO_POSITION';
    return;
  }
  const service = serviceById(serviceId);
  try {
    state.intent = createServiceIntent(serviceId, state.position);
  } catch (error) {
    if (layer) layer.dataset.intentError = error.message;
    return;
  }
  if (layer) layer.dataset.intentError = '';
  renderStatus();
  const opened = advance();
  if (!opened) window.GhostIslandTownServiceNavigation?.navigate({
    service, route: service.route, exits: townForMap(state.position.map)?.exits ?? [] });
  repaint();
}

function cancelIntent() {
  window.GhostIslandTownServiceNavigation?.cancel?.();
  state.intent = closeServiceIntent(state.intent);
  renderStatus();
  repaint();
}

function advance() {
  if (!state.intent || state.intent.status !== SERVICE_INTENT_STATUS.NAVIGATING) return false;
  const next = advanceServiceIntent(state.intent, state.position);
  if (next === state.intent) return false;
  state.intent = next;
  renderStatus();
  window.GhostIslandTownServiceNavigation?.arrived?.();
  openSurface(serviceById(next.serviceId));
  return true;
}

// ---------- Service surfaces ----------
function surfaceHost() {
  return $('.map-window .minimap-wrap');
}

function closeSurface() {
  const wrap = surfaceHost();
  stopSurfaceMedia(state.surface);
  state.surface?.remove();
  state.surface = null;
  wrap?.classList.remove('town-service-open');
  state.intent = closeServiceIntent(state.intent);
  renderStatus();
  repaint();
}

// Media keeps playing after its element leaves the page, so every surface
// change pauses the forge film explicitly.
function stopSurfaceMedia(surface) {
  for (const video of surface?.querySelectorAll('video') ?? []) {
    video.merchantCleanup?.();
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
}

// ---------- Refinery: Sindri & Brok forge stage ----------
// The forge film replaces the original refine board background. Slot
// positions are measured on the 1672x941 keyframes and projected through the
// film camera (x * 0.6086 - 28.8, y * 0.6083 - 24.2 on a 960x540 frame).
const FORGE_ART = '/assets/ui-themes/forge-brothers';
const FORGE_FILM = Object.freeze({
  src: `${FORGE_ART}/forge-loop.mp4`,
  poster: `${FORGE_ART}/forge-poster.jpg`,
  // Heavy strike inside the 7.2 s loop; the forge stage shakes with it.
  heavyStrikes: [5.85],
});
const FORGE_REACTION = Object.freeze({
  success: `${FORGE_ART}/forge-success.jpg`,
  fail: `${FORGE_ART}/forge-fail.jpg`,
});
const REFINE_UI = '/ro/client/town-service';
// Renewal refine UI sounds: data0.grf data/wav/effect/refine/ (town-service-assets.json).
const REFINE_SOUND = Object.freeze({
  strike: [`${REFINE_UI}/bs_refine_1.wav`, `${REFINE_UI}/bs_refine_2.wav`, `${REFINE_UI}/bs_refine_1.wav`],
  success: `${REFINE_UI}/bs_refine_success.wav`,
  fail: `${REFINE_UI}/bs_refine_failed.wav`,
});
// rAthena renewal safe limits: level 1 weapons +7, armour +4.
const refineSafeLimit = (item) => (item.kind === 'weapon' ? 7 : 4);

function forgeSoundAllowed() {
  try {
    // audioPrefs is the Dashboard's global sound setting (app.js).
    // eslint-disable-next-line no-undef
    return audioPrefs.soundEnabled && !audioPrefs.muted && audioPrefs.soundVolume > 0;
  } catch { return true; }
}
function forgeVolume() {
  // eslint-disable-next-line no-undef
  try { return Math.max(0, Math.min(1, audioPrefs.soundVolume / 100)) * 0.7; } catch { return 0.5; }
}

function forgeQuake(target, strong = false) {
  target.classList.remove('forge-quake', 'forge-quake-strong');
  void target.offsetWidth;
  target.classList.add(strong ? 'forge-quake-strong' : 'forge-quake');
}

function forgeFilm(shakeTarget) {
  const video = create('video', 'forge-film');
  Object.assign(video, { loop: true, playsInline: true, preload: 'auto', poster: FORGE_FILM.poster });
  video.setAttribute('playsinline', '');
  video.setAttribute('disablepictureinpicture', '');
  video.src = FORGE_FILM.src;
  // Try with sound first; browsers without a recent gesture fall back to muted.
  video.muted = !forgeSoundAllowed();
  video.volume = forgeVolume();
  void video.play().catch(() => {
    video.muted = true;
    return video.play();
  }).catch(() => {});
  let last = 0;
  video.addEventListener('timeupdate', () => {
    const now = video.currentTime;
    for (const at of FORGE_FILM.heavyStrikes) {
      const crossed = last <= now ? last < at && now >= at : now >= at || last < at;
      if (crossed && now - at <= 0.3) forgeQuake(shakeTarget);
    }
    last = now;
  });
  shakeTarget.addEventListener('animationend', (event) => {
    if (event.target === shakeTarget) shakeTarget.classList.remove('forge-quake', 'forge-quake-strong');
  });
  return video;
}

function forgeSoundToggle(video, label = '鍛造聲') {
  const sound = create('button', 'forge-sound');
  sound.type = 'button';
  const paint = () => {
    sound.textContent = video.muted ? '🔇' : '🔊';
    sound.title = video.muted ? `開啟${label}` : `關閉${label}`;
    sound.setAttribute('aria-label', sound.title);
  };
  sound.addEventListener('click', () => {
    video.muted = !video.muted;
    video.volume = forgeVolume();
    const phase = video.closest('.forge-stage')?.dataset.phase ?? '';
    if (video.paused && !phase.startsWith('result')) void video.play().catch(() => {});
  });
  video.addEventListener('volumechange', paint);
  paint();
  return sound;
}

function forgeSparks(count) {
  const layer = create('span', 'forge-sparks');
  for (let index = 0; index < count; index += 1) {
    const spark = create('i');
    const angle = (Math.PI * 2 * index) / count + Math.random() * 0.5;
    const reach = 60 + Math.random() * 130;
    spark.style.setProperty('--dx', `${(Math.cos(angle) * reach).toFixed(0)}px`);
    spark.style.setProperty('--dy', `${(Math.sin(angle) * reach - 50).toFixed(0)}px`);
    spark.style.animationDelay = `${(Math.random() * 0.2).toFixed(2)}s`;
    layer.append(spark);
  }
  return layer;
}

function roWindow(title, subtitle) {
  return roWindowFrame(title, subtitle);
}

// ---------- Item shop: merchant film ----------
// 8 s loop: idle, a welcoming wave at 1.8 s and a sales shout at 4.9 s.
const MERCHANT_FILM = Object.freeze({
  src: '/assets/ui-themes/merchant-trump/merchant-loop.mp4',
  poster: '/assets/ui-themes/merchant-trump/merchant-poster.jpg',
  shoutAt: 4.9,
  shoutEnd: 6.7,
});
// Original client coin sound (docs/ro-ui-sound-index.json ui.notification.coin).
const MERCHANT_COIN = '/ro/client/sfx/official/get_coin.wav';
// Optional voice line supplied by the project owner. Missing file = silent.
const MERCHANT_VOICE = '/assets/ui-themes/merchant-trump/merchant-voice.mp3';
const phoneLayout = () => window.matchMedia('(max-width: 520px)').matches;

function playMerchantVoice(video) {
  const voice = video.voice;
  if (!voice || video.muted || voice.ended || !voice.paused) return;
  voice.volume = Math.min(1, forgeVolume() / 0.7);
  void voice.play().catch(() => {});
}

function merchantFilm() {
  const video = create('video', 'merchant-film');
  Object.assign(video, { loop: true, playsInline: true, preload: 'auto', poster: MERCHANT_FILM.poster });
  video.setAttribute('playsinline', '');
  video.setAttribute('disablepictureinpicture', '');
  video.src = MERCHANT_FILM.src;
  video.voice = new Audio(MERCHANT_VOICE);
  video.voice.preload = 'auto';
  video.voice.hidden = true;
  video.muted = !forgeSoundAllowed();
  video.volume = forgeVolume();
  const syncSound = () => {
    if (video.muted) video.voice.pause();
    else playMerchantVoice(video);
  };
  video.addEventListener('volumechange', syncSound);
  video.addEventListener('playing', syncSound);
  void video.play().catch(() => {
    video.muted = true;
    return video.play();
  }).catch(() => {});
  // One complete voice line per visit; the ambient film loops independently.
  // Size the close-up to the same cover crop used by the original mobile view.
  const resize = new ResizeObserver(() => {
    const scene = video.parentElement;
    if (scene) video.style.setProperty('--merchant-closeup-scale',
      String(Math.max(1, scene.clientHeight / (scene.clientWidth * 9 / 16))));
  });
  let frameId;
  const sync = () => {
    if (!video.isConnected) return;
    const now = video.currentTime;
    video.classList.toggle('merchant-zoom', phoneLayout() &&
      now >= MERCHANT_FILM.shoutAt && now < MERCHANT_FILM.shoutEnd);
    frameId = requestAnimationFrame(sync);
  };
  frameId = requestAnimationFrame(() => {
    if (video.parentElement) resize.observe(video.parentElement);
    sync();
  });
  video.merchantCleanup = () => {
    cancelAnimationFrame(frameId);
    resize.disconnect();
    video.removeEventListener('volumechange', syncSound);
    video.removeEventListener('playing', syncSound);
    video.voice.pause();
    video.voice.removeAttribute('src');
    video.voice.load();
  };
  return video;
}

// A confirmed deal cues the merchant's shout and a coin jingle.
function merchantCheer(video) {
  video.currentTime = MERCHANT_FILM.shoutAt - 0.2;
  void video.play().catch(() => {});
  playMerchantVoice(video);
  if (video.muted || !forgeSoundAllowed()) return;
  const coin = new Audio(MERCHANT_COIN);
  coin.volume = Math.min(1, forgeVolume() / 0.7);
  void coin.play().catch(() => {});
}

function roWindowFrame(title, subtitle) {
  const frame = create('section', 'window town-service-window');
  const bar = create('div', 'titlebar');
  bar.append(create('span', '', title), create('span', 'town-service-preview-tag', subtitle));
  const close = create('button', 'town-service-close', '×');
  close.type = 'button';
  close.title = '關閉';
  close.setAttribute('aria-label', '關閉');
  close.addEventListener('click', closeSurface);
  bar.append(close);
  frame.append(bar);
  return frame;
}

function itemIcon(item) {
  const holder = create('span', 'town-service-item-icon');
  const image = create('img');
  image.src = item.icon;
  image.alt = '';
  image.addEventListener('error', () => { holder.dataset.iconStatus = 'missing'; image.remove(); });
  holder.append(image);
  return holder;
}

function tabs(labels, onSelect) {
  const bar = create('div', 'ro-subtabs town-service-tabs');
  bar.setAttribute('role', 'tablist');
  labels.forEach(([id, label], index) => {
    const button = create('button', index === 0 ? 'active' : '', label);
    button.type = 'button';
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', String(index === 0));
    button.addEventListener('click', () => {
      for (const other of bar.children) {
        other.classList.toggle('active', other === button);
        other.setAttribute('aria-selected', String(other === button));
      }
      onSelect(id);
    });
    bar.append(button);
  });
  return bar;
}

const storageCategories = Object.freeze([
  ['item', '消耗'], ['cash', '商城'], ['armor', '防具'], ['weapon', '武器'],
  ['costume', '服飾'], ['throwable', '投擲'], ['card', '卡片'], ['etc', '其他'],
]);

function storageCategory(item) {
  if (item.tab !== 'equip') return item.tab;
  return [1102, 1201].includes(item.itemId) ? 'weapon' : 'armor';
}

function bindDoubleActivate(button, activate) {
  let lastTouch = 0;
  let lastActivation = 0;
  const fire = () => {
    const now = Date.now();
    if (now - lastActivation < 500) return;
    lastActivation = now;
    activate();
  };
  button.addEventListener('dblclick', fire);
  button.addEventListener('pointerup', (event) => {
    if (event.pointerType !== 'touch') return;
    const now = Date.now();
    if (now - lastTouch < 450) { lastTouch = 0; fire(); }
    else lastTouch = now;
  });
  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') fire();
  });
}

function quantityDialog(scene, verb, item, onConfirm) {
  $('.town-service-quantity', scene)?.remove();
  const overlay = create('div', 'town-service-quantity');
  const form = create('form', 'window town-service-quantity-window');
  form.setAttribute('role', 'dialog');
  form.setAttribute('aria-modal', 'true');
  form.setAttribute('aria-label', `${verb}${item.name}`);
  form.append(create('div', 'titlebar', `${verb}道具`));
  const body = create('div', 'town-service-quantity-body');
  body.append(itemIcon(item), create('span', '', item.name));
  const input = create('input');
  input.type = 'number';
  input.min = '1';
  input.max = String(item.amount);
  input.value = String(item.amount);
  input.inputMode = 'numeric';
  input.setAttribute('aria-label', '數量');
  body.append(input);
  const actions = create('div', 'town-service-quantity-actions');
  const cancel = create('button', '', '取消');
  cancel.type = 'button';
  cancel.addEventListener('click', () => overlay.remove());
  const confirm = create('button', 'primary', '確定');
  confirm.type = 'submit';
  actions.append(cancel, confirm);
  form.append(body, actions);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const count = Number(input.value);
    if (!Number.isInteger(count) || count < 1 || count > item.amount) {
      input.setCustomValidity(`請輸入 1 到 ${item.amount} 之間的數量`);
      input.reportValidity();
      return;
    }
    onConfirm(count);
    overlay.remove();
  });
  input.addEventListener('input', () => input.setCustomValidity(''));
  overlay.append(form);
  scene.append(overlay);
  input.focus();
}

function previewBagWindow(items, onActivate, hint = () => '雙擊存入倉庫') {
  const frame = roWindow('道具欄', '預覽');
  frame.classList.add('town-service-bag-window');
  const grid = create('div', 'town-service-bag-grid');
  const render = () => {
    grid.replaceChildren(...items.map((item) => {
      const slot = create('button', 'town-service-slot');
      slot.type = 'button';
      slot.title = `${item.refine ? `+${item.refine} ` : ''}${item.name} ×${item.amount}`;
      slot.setAttribute('aria-label', `背包 ${item.name} ${item.amount} 個，${hint(item)}`);
      slot.append(itemIcon(item), create('b', '', item.amount > 1 ? String(item.amount) : ''));
      if (onActivate) bindDoubleActivate(slot, () => onActivate(item));
      return slot;
    }));
  };
  const foot = create('div', 'town-service-foot', `道具 ${items.length} 種`);
  frame.append(grid, foot);
  render();
  return { frame, render };
}

function storageSurface(service) {
  const scene = create('div', 'town-service-scene kafra-scene');
  const pick = nextKafraImage();
  if (pick) {
    const backdrop = create('img', 'kafra-backdrop');
    backdrop.src = pick.url;
    backdrop.alt = '';
    scene.append(backdrop);
    const art = create('img', 'kafra-art');
    art.src = pick.url;
    art.alt = '';
    art.dataset.kafraTheme = pick.theme;
    art.dataset.kafraIndex = String(pick.index + 1);
    scene.dataset.kafraImage = `${pick.theme}/${pick.image.file}`;
    scene.append(art);
  }
  const frame = roWindow('倉庫', service.npcName);
  frame.classList.add('town-service-storage-window');
  const storage = TOWN_SERVICE_PREVIEW.storage.map((item) => ({ ...item }));
  const bag = TOWN_SERVICE_PREVIEW.bag.map((item) => ({ ...item }));
  let category = 'item';
  const body = create('div', 'town-service-storage-body');
  const categoryTabs = create('div', 'town-service-storage-tabs');
  categoryTabs.setAttribute('role', 'tablist');
  const list = create('div', 'town-service-storage-list');
  const foot = create('div', 'town-service-foot');
  const count = create('span');
  const notice = create('p', 'town-service-notice');
  foot.append(count);
  const transfer = (from, to, item, amount, verb) => {
    if (!from.includes(item) || amount > item.amount) return;
    const target = to.find((candidate) => candidate.itemId === item.itemId && candidate.refine === item.refine);
    if (to === storage && !target && storage.length >= TOWN_SERVICE_PREVIEW.storageCapacity) {
      notice.textContent = '倉庫已滿。';
      return;
    }
    if (target) target.amount += amount;
    else to.push({ ...item, amount });
    item.amount -= amount;
    if (item.amount === 0) from.splice(from.indexOf(item), 1);
    notice.textContent = `預覽：${verb} ${item.name} ×${amount}，未送出伺服器。`;
    render();
  };
  const bagWindow = previewBagWindow(bag, (item) => {
    const move = (amount) => transfer(bag, storage, item, amount, '存入');
    if (item.amount > 1) quantityDialog(scene, '存入', item, move);
    else move(1);
  });
  const render = () => {
    const selected = storageCategories.findIndex(([id]) => id === category) + 1;
    categoryTabs.style.backgroundImage = `url('/ro/client/town-service/tab_item_0${selected}.png')`;
    for (const tab of categoryTabs.children) {
      tab.setAttribute('aria-selected', String(tab.dataset.category === category));
    }
    const filtered = storage.filter((item) => storageCategory(item) === category);
    list.replaceChildren(...filtered.map((item) => {
      const row = create('button', 'town-service-storage-row');
      row.type = 'button';
      row.title = `雙擊取出 ${item.name}`;
      row.append(itemIcon(item), create('span', 'town-service-storage-name',
        `${item.refine ? `+${item.refine} ` : ''}${item.name}`),
        create('b', '', item.amount > 1 ? String(item.amount) : ''));
      bindDoubleActivate(row, () => {
        const move = (amount) => transfer(storage, bag, item, amount, '取出');
        if (item.amount > 1) quantityDialog(scene, '取出', item, move);
        else move(1);
      });
      return row;
    }));
    if (!filtered.length) list.append(create('span', 'town-service-empty', '此分類沒有道具'));
    count.textContent = `數量 ${storage.length} / ${TOWN_SERVICE_PREVIEW.storageCapacity}`;
    bagWindow.render();
  };
  storageCategories.forEach(([id, label], index) => {
    const tab = create('button');
    tab.type = 'button';
    tab.dataset.category = id;
    tab.title = label;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-label', label);
    tab.style.top = `${index * 12.5}%`;
    tab.addEventListener('click', () => { category = id; render(); });
    categoryTabs.append(tab);
  });
  body.append(categoryTabs, list);
  frame.append(body, foot, notice);
  render();
  scene.append(frame, bagWindow.frame);
  return scene;
}

function shopSurface(service) {
  const scene = create('div', 'town-service-scene shop-scene');
  const film = merchantFilm();
  scene.append(film, film.voice, forgeSoundToggle(film, '商人聲'));
  const frame = roWindow('商店', service.npcName);
  const list = create('div', 'town-service-trade-list');
  const total = create('b');
  const notice = create('p', 'town-service-notice');
  let mode = 'buy';
  const quantities = new Map();
  const bag = TOWN_SERVICE_PREVIEW.bag.map((item) => ({ ...item }));
  const rows = () => (mode === 'buy' ? TOWN_SERVICE_PREVIEW.shop : TOWN_SERVICE_PREVIEW.sellable);
  const update = () => {
    const sum = rows().reduce((acc, item) => acc + (quantities.get(item.itemId) ?? 0) * item.price, 0);
    total.textContent = zeny(sum);
  };
  const render = () => {
    quantities.clear();
    notice.textContent = '';
    list.replaceChildren(...rows().map((item) => {
      const row = create('label', 'town-service-trade-row');
      const qty = create('input');
      qty.type = 'number';
      qty.dataset.itemId = String(item.itemId);
      qty.min = '0';
      qty.max = String(mode === 'buy' ? 99 : item.amount);
      qty.value = '0';
      qty.inputMode = 'numeric';
      qty.setAttribute('aria-label', `${item.name} 數量`);
      qty.addEventListener('input', () => {
        const value = Math.max(0, Math.min(Number(qty.max), Math.floor(Number(qty.value) || 0)));
        quantities.set(item.itemId, value);
        update();
      });
      const detail = create('span', 'town-service-trade-name', item.name);
      const owned = mode === 'sell' ? create('small', '', `持有 ${item.amount}`) : null;
      row.append(itemIcon(item), detail, ...(owned ? [owned] : []),
        create('span', 'town-service-price', zeny(item.price)), qty);
      return row;
    }));
    update();
  };
  const foot = create('div', 'town-service-foot');
  const confirm = create('button', 'primary', '確定');
  confirm.type = 'button';
  confirm.addEventListener('click', () => {
    notice.textContent = '預覽模式：交易尚未連接伺服器。';
    const sum = rows().reduce((acc, item) => acc + (quantities.get(item.itemId) ?? 0) * item.price, 0);
    if (sum > 0) merchantCheer(film);
  });
  const wallet = create('span', '', `持有 ${zeny(TOWN_SERVICE_PREVIEW.zeny)}`);
  const sum = create('span', 'town-service-total', '合計 ');
  sum.append(total);
  foot.append(wallet, sum, confirm);
  frame.append(tabs([['buy', '購買'], ['sell', '販賣']], (id) => {
    mode = id;
    render();
    bagWindow.render();
  }), list, foot, notice);
  render();
  const bagWindow = previewBagWindow(bag, (item) => {
    if (mode !== 'sell') return;
    const sellable = TOWN_SERVICE_PREVIEW.sellable.find((entry) => entry.itemId === item.itemId);
    if (!sellable) return;
    quantityDialog(scene, '販賣', item, (amount) => {
      const qty = list.querySelector(`input[data-item-id="${item.itemId}"]`);
      if (!qty) return;
      qty.value = String(Math.min(amount, sellable.amount));
      qty.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }, (item) => mode === 'sell' && TOWN_SERVICE_PREVIEW.sellable.some((entry) => entry.itemId === item.itemId)
    ? '雙擊選擇販賣數量' : '道具預覽');
  scene.append(frame, bagWindow.frame);
  return scene;
}

function refineSurface(service) {
  const scene = create('div', 'town-service-scene refine-scene');
  const frame = roWindow('精煉', '辛德里與布羅克');
  frame.classList.add('forge-window');
  const stage = create('div', 'forge-stage');
  const video = forgeFilm(stage);
  const reaction = create('img', 'forge-reaction');
  reaction.alt = '';
  const flash = create('span', 'forge-flash');
  const plate = create('span', 'forge-plate');
  const risk = create('span', 'forge-risk');
  const riskIcon = create('img');
  riskIcon.src = `${REFINE_UI}/ico_notice.png`;
  riskIcon.alt = '';
  risk.append(riskIcon, create('span', '', '超過安全精煉值，失敗時裝備會消失'));
  const slot = create('span', 'forge-slot forge-slot-item');
  slot.title = '精煉中的裝備';
  const material = create('span', 'forge-slot forge-slot-material');
  const blessing = create('span', 'forge-slot forge-slot-blessing');
  blessing.title = '鐵匠的祝福（預留位置）';
  const result = create('span', 'forge-result');
  const actions = create('div', 'forge-actions');
  const button = create('button', 'refine-button');
  button.type = 'button';
  const cost = create('span', 'refine-cost');
  button.append(cost);
  const again = create('button', 'forge-result-button forge-again', '再次精煉');
  const back = create('button', 'forge-result-button forge-return', '返回');
  again.type = 'button';
  back.type = 'button';
  actions.append(button, again, back);
  const listPanel = create('div', 'forge-list');
  const listToggle = create('button', 'forge-list-toggle', '可精煉裝備');
  listToggle.type = 'button';
  listToggle.setAttribute('aria-expanded', 'true');
  const list = create('div', 'forge-list-rows');
  listPanel.append(listToggle, list);
  const notice = create('p', 'town-service-notice');
  stage.append(video, reaction, flash, plate, risk, material, blessing, slot, result,
    forgeSoundToggle(video));
  const body = create('div', 'forge-refine');
  body.append(stage, actions, listPanel);
  // Stage and action bar share one phase so the result buttons follow the film.
  const setPhase = (phase) => { stage.dataset.phase = phase; body.dataset.phase = phase; };
  setPhase('wait');

  const items = TOWN_SERVICE_PREVIEW.refine.map((item) => ({ ...item }));
  let selected = null;
  let timer = 0;
  const paint = () => {
    const phase = stage.dataset.phase;
    const busy = phase === 'process' || phase.startsWith('result');
    plate.textContent = selected ? `+${selected.refine} ${selected.name}` : '請選擇要精煉的裝備';
    plate.classList.toggle('empty', !selected);
    slot.replaceChildren(...(selected ? [itemIcon(selected)] : []));
    material.replaceChildren(...(selected ? [itemIcon(selected.material)] : []));
    material.title = selected ? `精煉材料：${selected.material.name}` : '精煉材料';
    material.classList.toggle('filled', Boolean(selected));
    risk.hidden = !selected || busy || selected.refine < refineSafeLimit(selected);
    button.disabled = !selected || busy;
    button.dataset.state = selected && !busy ? 'normal' : 'disable';
    cost.textContent = selected ? Number(selected.cost).toLocaleString('en-US') : '';
    list.replaceChildren(...items.map((item) => {
      const row = create('button', 'forge-list-row');
      row.type = 'button';
      row.disabled = busy;
      row.classList.toggle('selected', item === selected);
      row.append(itemIcon(item), create('span', '', `+${item.refine} ${item.name}`));
      row.addEventListener('click', () => {
        selected = item;
        notice.textContent = '';
        setPhase('ready');
        paint();
      });
      return row;
    }));
    if (!items.length) list.append(create('span', 'town-service-empty', '沒有可精煉的裝備'));
  };
  const playRefineSound = (src) => {
    if (video.muted || !forgeSoundAllowed()) return;
    const audio = new Audio(src);
    audio.volume = Math.min(1, forgeVolume() / 0.7);
    void audio.play().catch(() => {});
  };
  const showResult = (success) => {
    const item = selected;
    setPhase(success ? 'result-success' : 'result-fail');
    video.pause();
    reaction.src = FORGE_REACTION[success ? 'success' : 'fail'];
    stage.querySelector('.forge-sparks')?.remove();
    if (success) {
      item.refine += 1;
      stage.append(forgeSparks(28));
      result.textContent = `精煉成功！ +${item.refine} ${item.name}`;
    } else {
      items.splice(items.indexOf(item), 1);
      selected = null;
      result.textContent = `精煉失敗… +${item.refine} ${item.name} 已損毀`;
    }
    forgeQuake(stage, !success);
    playRefineSound(REFINE_SOUND[success ? 'success' : 'fail']);
    notice.textContent = '預覽模式：精煉結果為模擬，尚未連接伺服器。';
    paint();
  };
  const reset = () => {
    clearTimeout(timer);
    stage.querySelector('.forge-sparks')?.remove();
    setPhase(selected ? 'ready' : 'wait');
    result.textContent = '';
    void video.play().catch(() => {});
    paint();
  };
  button.addEventListener('pointerdown', () => { if (!button.disabled) button.dataset.state = 'press'; });
  button.addEventListener('pointerup', () => { if (!button.disabled) button.dataset.state = 'normal'; });
  button.addEventListener('pointerleave', () => { if (!button.disabled) button.dataset.state = 'normal'; });
  button.addEventListener('click', () => {
    if (!selected || button.disabled) return;
    setPhase('process');
    paint();
    // Three hammer blows build up to the result.
    [0, 420, 840].forEach((at, index) => setTimeout(() => {
      forgeQuake(stage, index === 2);
      playRefineSound(REFINE_SOUND.strike[index]);
    }, at));
    const chance = selected.refine < refineSafeLimit(selected) ? 1 : 0.5;
    timer = setTimeout(() => showResult(Math.random() < chance), 1400);
  });
  again.addEventListener('click', () => {
    reset();
    if (selected) button.click();
  });
  back.addEventListener('click', reset);
  listToggle.addEventListener('click', () => {
    const collapsed = listPanel.classList.toggle('collapsed');
    listToggle.setAttribute('aria-expanded', String(!collapsed));
  });
  frame.append(body, notice);
  paint();
  scene.append(frame);
  return scene;
}

function openSurface(service) {
  const wrap = surfaceHost();
  if (!wrap || !service) return;
  stopSurfaceMedia(state.surface);
  state.surface?.remove();
  const builders = { KAFRA_STORAGE: storageSurface, SHOP: shopSurface, REFINERY: refineSurface };
  const surface = create('div', 'town-service-surface');
  surface.dataset.serviceId = service.id;
  surface.dataset.serviceType = service.type;
  surface.append(builders[service.type](service));
  wrap.classList.add('town-service-open');
  wrap.append(surface);
  state.surface = surface;
  surface.scrollIntoView({ block: 'nearest' });
}

// ---------- Minimap hook (called by app.js paintMinimap) ----------
function paintMinimap({ map, projected, canvas, self }) {
  if (!enabled) return;
  state.position = map && self ? { map, x: Math.round(self.x), y: Math.round(self.y) } : null;
  const layer = markerLayer();
  if (layer) layer.dataset.position = state.position ? `${map}:${state.position.x},${state.position.y}` : '';
  renderMarkers({ map, projected, canvas });
  if (state.position && !state.surface) queueMicrotask(advance);
}

function isTownIdleMap(map) {
  return isTownServiceMap(map);
}

window.GhostIslandTownService = Object.freeze({
  enabled,
  paintMinimap,
  isTownServiceMap: isTownIdleMap,
  state: () => ({
    intent: state.intent ? { ...state.intent } : null,
    position: state.position ? { ...state.position } : null,
    surface: state.surface?.dataset.serviceType ?? null,
    kafraTheme: state.kafraTheme,
    kafraImage: state.surface?.querySelector('.kafra-scene')?.dataset.kafraImage ?? null,
  }),
});

if (enabled) {
  document.documentElement.classList.add('town-service-enabled');
  for (const node of document.querySelectorAll('.town-service-gated')) node.classList.add('town-service-live');
  loadKafraManifest().then(renderKafraThemeOptions).catch(() => {});
}
