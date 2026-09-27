// Visual helpers extracted from the frozen Merchant/Refine handoff.
// Provenance and exact source hashes: docs/project-control/ci824-krm-ui-restoration-v1.md.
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
export function openSurface(scene){
  closeSurface();
  document.querySelector('[data-tab="hunt"]:not(.active)')?.click();
  const host=document.querySelector('.map-window .minimap-wrap');
  if(!host)throw Error('SERVICE_SURFACE_UNAVAILABLE');
  const surface=create('div','town-service-surface');surface.append(scene);
  host.classList.add('town-service-open');host.append(surface);activeSurface={surface,scene,host};
  surface.scrollIntoView({block:'nearest'});
  requestAnimationFrame(()=>{
    if(activeSurface?.surface!==surface)return;
    const nav=document.querySelector('#game > nav.tabs');
    if(!nav||getComputedStyle(nav).position!=='fixed')return;
    // The restored IA ends with the map. Keep enough scrollable space below
    // its service surface for the actual fixed navigation; restore on close.
    const panel=host.closest('.panel');
    if(panel){activeSurface.paddingPanel=panel;activeSurface.previousPadding=panel.style.paddingBottom;
      panel.style.paddingBottom=`${Math.max(parseFloat(getComputedStyle(panel).paddingBottom)||0,nav.getBoundingClientRect().height+8)}px`;}
    const overlap=scene.getBoundingClientRect().bottom-nav.getBoundingClientRect().top+8;
    if(overlap>0)window.scrollBy({top:overlap,behavior:'instant'});
  });
  return surface;
}
if(typeof document!=='undefined'){
 document.querySelectorAll('[data-tab]').forEach(tab=>tab.addEventListener('click',()=>{if(tab.dataset.tab!=='hunt')closeSurface();}));
 document.addEventListener('visibilitychange',()=>{if(document.hidden)closeSurface();});
 window.addEventListener('pagehide',closeSurface);
}
export function displayItem(row){
 const resolved=window.roAssetResolver?.resolveItemAsset(row);
 return {...row,name:resolved?.displayName||resolved?.name||row.name||`物品 #${row.itemId}`,icon:refineAssets[resolved?.asset?.webPath]||resolved?.asset?.webPath||row.icon||'',refine:row.currentRefine??row.refine??row.itemIdentity?.refine??0};
}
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
  Object.assign(video, { loop: true, playsInline: true, preload: 'auto', poster: refineAssets[FORGE_FILM.poster] || FORGE_FILM.poster });
  video.setAttribute('playsinline', '');
  video.setAttribute('disablepictureinpicture', '');
  video.src = refineAssets[FORGE_FILM.src] || FORGE_FILM.src;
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
  close.addEventListener('click', closeSurface);
  bar.append(close);
  frame.append(bar);
  return frame;
}

function itemIcon(item) {
  const holder = create('span', 'town-service-item-icon');
  const image = create('img');
  image.src = refineAssets[item.icon] || item.icon || ''; if (!item.icon) image.hidden = true;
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

function previewBagWindow(items, onActivate, hint = () => '雙擊存入倉庫') {
  const frame = roWindow('道具欄', '');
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


export {FORGE_REACTION,REFINE_UI,REFINE_SOUND,forgeFilm,forgeSoundAllowed,forgeVolume,forgeQuake,forgeSparks,forgeSoundToggle,merchantFilm,merchantCheer,roWindow,itemIcon,tabs,quantityDialog,previewBagWindow};
