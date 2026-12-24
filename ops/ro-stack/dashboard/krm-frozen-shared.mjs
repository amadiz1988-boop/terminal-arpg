// Visual helpers extracted from the frozen Merchant/Refine handoff.
import {audioControl, minimizeButton, audioPrefs as readAudioPrefs} from './service-audio.mjs';
// Provenance and exact source hashes: docs/project-control/ci824-krm-ui-restoration-v1.md.
import {itemNameOf} from './item-name.mjs';
import {refineAssets} from './refine-assets.mjs';
export const create=(tag,className='',text)=>{const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;};
const $=(selector,root=document)=>root.querySelector(selector);
export const zeny=value=>`${Number(value).toLocaleString('en-US')} Zeny`;
let activeSurface=null;
export function closeSurface(){
  if(!activeSurface)return;
  activeSurface.scene.dispose?.();
  for(const media of activeSurface.surface.querySelectorAll('video,audio')){
    media.merchantCleanup?.();media.pause();media.removeAttribute('src');media.load();
  }
  if(activeSurface.paddingPanel)activeSurface.paddingPanel.style.paddingBottom=activeSurface.previousPadding;
  activeSurface.surface.remove();activeSurface.host.classList.remove('town-service-open');activeSurface=null;
  window.requestMinimapPaint?.();
}
export function openSurface(scene, host){
  closeSurface();
  if(!host?.isConnected || !host.classList.contains('service-entry-host'))throw Error('SERVICE_SURFACE_UNAVAILABLE');
  const shell=scene.classList.contains('svc'); // the shared shell places itself (service-shell.mjs)
  const surface=shell?scene:create('div','town-service-surface');if(!shell)surface.append(scene);
  if(!shell)host.classList.add('town-service-open');host.append(surface);activeSurface={surface,scene,host};
  if(!shell)surface.scrollIntoView({block:'nearest'});
  return surface;
}
export function displayItem(row){
 window.roAssetResolver?.resolveItemAsset(row);
 return {...row,name:itemNameOf(row),refine:row.currentRefine??row.refine??row.itemIdentity?.refine??0};
}
const FORGE_FILM = Object.freeze({
  src: refineAssets.forgeLoop,
  poster: refineAssets.forgePoster,
  // Heavy strike inside the 7.2 s loop; the forge stage shakes with it.
  heavyStrikes: [5.85],
});
const FORGE_REACTION = Object.freeze({
  success: refineAssets.forgeSuccess,
  fail: refineAssets.forgeFail,
});
const REFINE_UI = '/ro/client/town-service';
// Renewal refine UI sounds: data0.grf data/wav/effect/refine/ (town-service-assets.json).
const REFINE_SOUND = Object.freeze({
  strike: [`${REFINE_UI}/bs_refine_1.wav`, `${REFINE_UI}/bs_refine_2.wav`, `${REFINE_UI}/bs_refine_1.wav`],
  success: `${REFINE_UI}/bs_refine_success.wav`,
  fail: `${REFINE_UI}/bs_refine_failed.wav`,
});
function forgeSoundAllowed() {
  const prefs = readAudioPrefs();
  return prefs.soundEnabled && !prefs.muted && prefs.soundVolume > 0 && (prefs.masterVolume ?? 100) > 0;
}
function forgeVolume() {
  const prefs = readAudioPrefs();
  return Math.max(0, Math.min(1, prefs.soundVolume / 100 * (prefs.masterVolume ?? 100) / 100)) * 0.7;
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

// Shared World Tree speaker: global volume bar and mute; this film or voice follows them.
function forgeSoundToggle(video) {
  return audioControl({media: video, className: 'forge-sound'}).node;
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
// SHA256 prefix of the private bytes (not in Git). Same 16-hex filename rule as Valkyrie.
const MERCHANT_HASH = Object.freeze({
  loop: '53c10ee702ce0778', poster: '730388401eb4220e', voice: '705d17b9933f8217',
});
const MERCHANT_ROOT = '/assets/ui-themes/merchant-trump/';
const MERCHANT_FILM = Object.freeze({
  src: MERCHANT_ROOT + 'merchant-loop.' + MERCHANT_HASH.loop + '.mp4',
  poster: MERCHANT_ROOT + 'merchant-poster.' + MERCHANT_HASH.poster + '.jpg',
  shoutAt: 4.9,
  shoutEnd: 6.7,
});
// Original client coin sound (docs/ro-ui-sound-index.json ui.notification.coin).
const MERCHANT_COIN = '/ro/client/sfx/official/get_coin.wav';
// Optional voice line supplied by the project owner. Missing file = silent.
const MERCHANT_VOICE = MERCHANT_ROOT + 'merchant-voice.' + MERCHANT_HASH.voice + '.mp3';
const phoneLayout = () => window.matchMedia('(max-width: 520px)').matches;
// A film that may not shock keeps playing and turns back this long before its shock frames: one timeupdate gap (251-277 ms measured in Chrome) plus a little slack.
const SHOCK_GUARD_SECONDS = 0.3;
export const nearShock = (video, shockAt) => video.currentTime >= shockAt - SHOCK_GUARD_SECONDS;

function playMerchantVoice(video) {
  const voice = video.voice;
  if (!voice) return;
  voice.volume = Math.min(1, forgeVolume() / 0.7);
  if (video.muted || voice.ended || !voice.paused) return;
  void voice.play().catch(() => {});
}

function merchantFilm({ music = true, shockPolicy } = {}) {
  const video = create('video', 'merchant-film');
  Object.assign(video, { loop: true, playsInline: true, preload: 'auto', poster: MERCHANT_FILM.poster });
  video.setAttribute('playsinline', '');
  video.setAttribute('disablepictureinpicture', '');
  video.src = MERCHANT_FILM.src;
  if (music) { video.voice = new Audio(MERCHANT_VOICE); video.voice.preload = 'auto'; video.voice.hidden = true; }
  video.muted = !music || !forgeSoundAllowed();
  video.volume = forgeVolume();
  const syncSound = () => {
    if (video.muted) video.voice?.pause();
    else playMerchantVoice(video);
  };
  video.addEventListener('volumechange', syncSound);
  video.addEventListener('playing', syncSound);
  // One complete voice line per visit; the ambient film loops independently.
  // Size the close-up to the same cover crop used by the original mobile view.
  const resize = new ResizeObserver(() => {
    const scene = video.parentElement;
    if (scene) video.style.setProperty('--merchant-closeup-scale',
      String(Math.max(1, scene.clientHeight / (scene.clientWidth * 9 / 16))));
  });
  let frameId, hiddenPaused = false;
  video.syncPlayback = () => {
    const allowed = shockPolicy?.(video.currentTime) ?? true;
    // The lobby's film stops with the page, as every other lobby film does; the lobby syncs it when the page hides or returns.
    if (shockPolicy && document.hidden) { hiddenPaused = true; video.pause(); }
    else if (hiddenPaused) { hiddenPaused = false; void video.play().catch(() => {}); }
    if (!allowed && nearShock(video, MERCHANT_FILM.shoutAt - 0.2)) { video.currentTime = 0; video.classList.remove('merchant-zoom'); }
    return allowed;
  };
  video.syncPlayback();
  void video.play().catch(() => {
    video.muted = true;
    return video.play();
  }).catch(() => {});
  if (shockPolicy) video.addEventListener('timeupdate', video.syncPlayback);
  const sync = () => {
    if (!video.isConnected) return;
    video.syncPlayback();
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
    if (video.voice) { video.voice.pause(); video.voice.removeAttribute('src'); video.voice.load(); }
    for (const sound of video.merchantEffects ?? []) { sound.pause(); sound.removeAttribute('src'); sound.load(); }
    video.merchantEffects?.clear();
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
  video.merchantEffects ??= new Set();
  video.merchantEffects.add(coin);
  coin.addEventListener('ended', () => video.merchantEffects.delete(coin), { once: true });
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
  close.addEventListener('click', () => { closeSurface(); window.ServiceEntryContext?.close(); });
  bar.append(minimizeButton(frame), close);
  frame.append(bar);
  return frame;
}

function itemIcon(item) {
  const holder = create('span', 'town-service-item-icon');
  // Legacy NpcStore.js:805 draws the selected item's resource, not a URL supplied by the row.
  const source = window.roAssetResolver?.resolveItemIcon?.(item.itemId);
  if (!source) return holder;
  const image = create('img');
  image.src = source;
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

// G8L-211 U3/U4: one confirm window for a trade without a quantity step (Legacy NpcStore.js:1022 moves a single or
// non-stackable item without InputBox); lines = [{item, quantity, unitPrice}], the total is their sum.
function tradeConfirmDialog(scene, verb, lines, onConfirm) {
  $('.town-service-quantity', scene)?.remove();
  const overlay = create('div', 'town-service-quantity');
  const form = create('form', 'window town-service-quantity-window town-service-trade-confirm');
  form.setAttribute('role', 'dialog');
  form.setAttribute('aria-modal', 'true');
  form.setAttribute('aria-label', `確認${verb}`);
  form.append(create('div', 'titlebar', `確認${verb}`));
  const body = create('div', 'town-service-quantity-body');
  for (const { item, quantity, unitPrice } of lines) {
    const row = create('div', 'town-service-confirm-row');
    row.append(itemIcon(item), create('span', '', `${item.name} ×${quantity}`), create('span', 'town-service-price', zeny(quantity * unitPrice)));
    body.append(row);
  }
  const total = create('p', 'town-service-total', '合計 ');
  total.append(create('b', '', zeny(lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0))));
  body.append(total);
  const actions = create('div', 'town-service-quantity-actions');
  const cancel = create('button', '', '取消');
  cancel.type = 'button';
  cancel.addEventListener('click', () => overlay.remove());
  const confirm = create('button', 'primary', `確定${verb}`);
  confirm.type = 'submit';
  actions.append(cancel, confirm);
  form.append(body, actions);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    overlay.remove();
    onConfirm();
  });
  form.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); cancel.click(); } });
  overlay.append(form);
  scene.append(overlay);
  confirm.focus();
}

// select (optional, U3 multi-sell): {active(), has(item), toggle(item)}; while active a tap toggles the slot instead of activating it.
function previewBagWindow(items, onActivate, hint = () => '雙擊存入倉庫', { categories = false, select = null } = {}) {
  const frame = roWindow('道具欄', '');
  frame.classList.add('town-service-bag-window');
  const grid = create('div', 'town-service-bag-grid');
  let category = 'all';
  const foot = create('div', 'town-service-foot');
  const render = () => {
    const filtered = category === 'all' ? items : items.filter((item) => {
      const kind = item.category || window.roAssetResolver?.resolveItemAsset(item)?.category || 'etc';
      return kind === category;
    });
    grid.replaceChildren(...filtered.map((item) => {
      const slot = create('button', 'town-service-slot');
      slot.type = 'button';
      slot.title = `${item.refine ? `+${item.refine} ` : ''}${item.name} ×${item.amount}`;
      slot.setAttribute('aria-label', `背包 ${item.name} ${item.amount} 個，${hint(item)}`);
      slot.append(itemIcon(item), create('b', '', item.amount > 1 ? String(item.amount) : ''));
      if (select?.active()) {
        slot.classList.toggle('selected', select.has(item));
        slot.setAttribute('aria-pressed', String(select.has(item)));
        slot.addEventListener('click', () => { select.toggle(item); render(); });
      } else if (onActivate) bindDoubleActivate(slot, () => onActivate(item));
      return slot;
    }));
    if (categories && !filtered.length) grid.append(create('span', 'town-service-empty', '此分類目前沒有道具'));
    foot.textContent = category === 'all' ? `道具 ${items.length} 種` : `顯示 ${filtered.length} / ${items.length} 種`;
  };
  if (categories) {
    const bar = tabs([['all', '全部'], ['consumable', '消耗品'], ['equipment', '裝備'], ['card', '卡片'], ['etc', '其他']], (id) => {
      category = id;
      render();
      grid.scrollTop = 0;
    });
    bar.setAttribute('aria-label', '道具分類');
    frame.append(bar);
  }
  frame.append(grid, foot);
  render();
  return { frame, render };
}


export {MERCHANT_FILM,FORGE_REACTION,REFINE_UI,REFINE_SOUND,forgeFilm,forgeSoundAllowed,forgeVolume,forgeQuake,forgeSparks,forgeSoundToggle,merchantFilm,merchantCheer,roWindow,itemIcon,tabs,quantityDialog,tradeConfirmDialog,bindDoubleActivate,previewBagWindow};
