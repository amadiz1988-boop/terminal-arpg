// Refine-only extraction of the accepted forge prototype. Production transport remains blocked.
import { TOWN_SERVICE_ICONS, SERVICE_INTENT_STATUS, advanceServiceIntent, closeServiceIntent, createServiceIntent, hasTownMinimapMarks, isTownServiceMap, markersForMap, serviceById, townForMap } from './refine-service-zones.mjs';
import { createRefineSession, unavailableRefineAdapter } from './refine-session.mjs';
const localHost = ['127.0.0.1', 'localhost'].includes(location.hostname);
const enabled = document.documentElement.dataset.townServicePreview === '1' ||
  (localHost && new URLSearchParams(location.search).get('townServicePreview') === '1');

const state = {
  intent: null,
  position: null,
  surface: null,
};
const $ = (selector, root = document) => root.querySelector(selector);
const create = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const repaint = () => window.requestMinimapPaint?.();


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
  surface?.querySelector('.refine-scene')?.refineCleanup?.();
  for (const video of surface?.querySelectorAll('video') ?? []) {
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

function refineSurface(service) {
  // Only the isolated loopback harness supplies a fixture adapter.
  const adapter = localHost && document.documentElement.dataset.refineFixture === '1'
    ? window.GhostIslandRefineFixture : unavailableRefineAdapter;
  const session = createRefineSession(adapter);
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
  const riskText = create('span');
  risk.append(riskIcon, riskText);
  const slot = create('span', 'forge-slot forge-slot-item');
  slot.title = '精煉中的裝備';
  const material = create('span', 'forge-slot forge-slot-material');
  const blessing = create('span', 'forge-slot forge-slot-blessing');
  blessing.title = '鐵匠的祝福（預留位置）';
  const result = create('span', 'forge-result');
  const actions = create('div', 'forge-actions');
  const button = create('button', 'refine-button');
  button.type = 'button';
  button.setAttribute('aria-label', '精煉');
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

  let items = [];
  let selection = null;
  let alive = true;
  const timers = new Set();
  const sounds = new Set();
  let selected = null;
  scene.refineCleanup = () => {
    alive = false;
    session.dispose();
    for (const timer of timers) clearTimeout(timer);
    for (const audio of sounds) audio.pause();
    sounds.clear();
  };
  const refresh = async () => {
    try {
      const snapshot = await session.refresh();
      if (!alive) return;
      items = snapshot.items;
      selected = null;
      selection = null;
      notice.textContent = session.available ? '隔離測試資料，未連接正式角色。' : '精煉服務尚未開放。';
      paint();
    } catch { if (alive) { notice.textContent = '裝備資料讀取失敗，請重新開啟。'; paint(); } }
  };
  const paint = () => {
    const phase = stage.dataset.phase;
    const busy = phase === 'process' || phase.startsWith('result');
    plate.textContent = selected ? `+${selected.refine} ${selected.name}` : '請選擇要精煉的裝備';
    plate.classList.toggle('empty', !selected);
    slot.replaceChildren(...(selected ? [itemIcon(selected)] : []));
    material.replaceChildren(...(selected ? [itemIcon(selected.material)] : []));
    material.title = selected ? `精煉材料：${selected.material.name}` : '精煉材料';
    material.classList.toggle('filled', Boolean(selected));
    riskText.textContent = selected?.riskText ?? '';
    risk.hidden = !selected?.riskText || busy;
    button.disabled = !selected || busy || !session.available || session.pending;
    button.dataset.state = button.disabled ? 'disable' : 'normal';
    cost.textContent = selected ? Number(selected.cost).toLocaleString('en-US') : '';
    list.replaceChildren(...items.map((item) => {
      const row = create('button', 'forge-list-row');
      row.type = 'button';
      row.disabled = busy;
      row.classList.toggle('selected', item === selected);
      row.append(itemIcon(item), create('span', '', `+${item.refine} ${item.name}`));
      row.addEventListener('click', () => {
        selected = item;
        selection = session.select(item);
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
    sounds.add(audio);
    audio.addEventListener('ended', () => sounds.delete(audio), { once: true });
    audio.volume = Math.min(1, forgeVolume() / 0.7);
    void audio.play().catch(() => {});
  };
  const showResult = (response, before) => {
    const success = response.refineResult === 0;
    items = response.snapshot.items;
    selected = response.item;
    selection = selected ? session.select(selected) : null;
    setPhase(success ? 'result-success' : 'result-fail');
    video.pause();
    reaction.src = FORGE_REACTION[success ? 'success' : 'fail'];
    stage.querySelector('.forge-sparks')?.remove();
    if (success) {
      stage.append(forgeSparks(28));
      result.textContent = selected ? '精煉成功！ +' + selected.refine + ' ' + selected.name : '精煉成功，請核對裝備。';
    } else {
      result.textContent = selected ? '精煉失敗… +' + selected.refine + ' ' + selected.name : '精煉失敗… ' + before.name + ' 已不在背包';
    }
    forgeQuake(stage, !success);
    playRefineSound(REFINE_SOUND[success ? 'success' : 'fail']);
    notice.textContent = '隔離測試結果；裝備與資源已重新讀取。';
    paint();
  };
  const reset = () => {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    stage.querySelector('.forge-sparks')?.remove();
    setPhase(selected ? 'ready' : 'wait');
    result.textContent = '';
    void video.play().catch(() => {});
    paint();
  };
  button.addEventListener('pointerdown', () => { if (!button.disabled) button.dataset.state = 'press'; });
  button.addEventListener('pointerup', () => { if (!button.disabled) button.dataset.state = 'normal'; });
  button.addEventListener('pointerleave', () => { if (!button.disabled) button.dataset.state = 'normal'; });
  button.addEventListener('click', async () => {
    if (!selected || button.disabled || session.pending) return;
    const before = { ...selected };
    setPhase('process');
    paint();
    [0, 420, 840].forEach((at, index) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (!alive) return;
        forgeQuake(stage, index === 2);
        playRefineSound(REFINE_SOUND.strike[index]);
      }, at);
      timers.add(timer);
    });
    const response = await session.submit(selection);
    if (!alive) return;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    if (response.state === 'EXECUTED') showResult(response, before);
    else {
      setPhase('wait');
      selected = null;
      selection = null;
      items = response.snapshot?.items ?? items;
      notice.textContent = response.reason ?? '精煉要求未執行。';
      paint();
    }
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
  void refresh();
  return scene;
}

function openSurface(service) {
  const wrap = surfaceHost();
  if (!wrap || !service) return;
  stopSurfaceMedia(state.surface);
  state.surface?.remove();
  const builders = { REFINERY: refineSurface };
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
  }),
});

if (enabled) {
  document.documentElement.classList.add('town-service-enabled');
}
