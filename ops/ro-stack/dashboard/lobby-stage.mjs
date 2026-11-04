// G8L-211 P2-C: the lobby's stage shell. While the lobby is the shown page (and the player is in the game) it holds the
// showcase film, the controls (眾神殿 key, eye key and the flyout they open) and nothing else; leaving the page disposes the film and
// releases its src, coming back mounts again. The versions and playback come from lobby-npc-registry.mjs (listGroups/pick); this file
// only owns the saved choice, the controls and the body classes the CSS reads:
//   lobby-live       the lobby is mounted (scopes the transitions)
//   lobby-eye-off    the eye is closed: top bar, chat icon, bottom bar and right rail are hidden
//   lobby-shock-back a sin film is inside its shock segment (shockAt to returnAt, the video's own clock): the UI steps back
// Controls: two keys on the left, 眾神殿 and 隱藏 (the eye), drawn like the bottom bar's keys (mobile-nav.css .ui-key). 眾神殿 opens a glass
// panel to its right with one button (清單); 清單 opens a glass list under it: the first layer is the groups, the next layer shows subfolders or
// a group's versions (返回 goes up one level); each version has a thumbnail. The version the player taps is the current guardian: it is
// saved, shown at once, and read back by currentGuardian() (the one source other pages use). A switch needs a 1 second pause after the
// last one (SWITCH_COOLDOWN_MS); a faster tap is ignored and says so. A tap outside, or 眾神殿 again, folds it all.
// No audio: background music follows the map (setMusicContext), the lobby never touches it.
import { canonicalId, listGroups, pick } from './lobby-npc-registry.mjs';
import {lobbyEye} from './lobby-eye.mjs';
import { watchLobbyRotation } from './lobby-rotate-diag.mjs';

const KEY = 'ghost-island.lobby-showcase.v1';
const DEFAULT = 'rotate'; // nothing chosen: the registry's own default (pick('rotate'))
const DEFAULT_CHOICE = Object.freeze({ sin: DEFAULT });
export const SWITCH_COOLDOWN_MS = 1000;
const icon = name => globalThis.UiIcons?.svg(name) ?? '';
// 貢獻 (UI frame only, user 11/03): the same gacha coin picture as the gacha page; nothing is spent, sent or saved yet. The level / exp fields are
// placeholders the guardian system will fill from the server later.
const COIN_URL = '/api/gacha/assets/gods/item-icons/gacha-currency.png';
export const GUARDIAN_PROGRESS = Object.freeze({ level: 1, exp: 0, expMax: 100 });
export const CONTRIBUTE_NOTICE = '尚未開放';
const CONTRIBUTE_DIGITS = 4;

// The saved choice is {sin}: 'rotate' (nothing chosen, the default) or a version id: the current guardian. An older value ({mode, sin, off},
// with 'random' or 'background') keeps its sin; a sin that is not in the list reads as the default when the film is picked.
// Anything unreadable, malformed or throwing gives the default.
export function readChoice(storage) {
  try {
    const saved = JSON.parse((storage ?? localStorage).getItem(KEY));
    if (typeof saved?.sin === 'string' && saved.sin) return { sin: canonicalId(saved.sin) };
  } catch { /* storage unavailable or not JSON: use the default */ }
  return { ...DEFAULT_CHOICE };
}
export function saveChoice(choice, storage) {
  try { (storage ?? localStorage).setItem(KEY, JSON.stringify(choice)); } catch { /* storage unavailable: the choice lasts this page only */ }
}
// The current guardian's version id, or null while nothing is chosen (or the saved value is the old random pick): the single source for pages that follow the lobby's choice.
export const currentGuardian = storage => { const { sin } = readChoice(storage); return sin === DEFAULT || sin === 'random' ? null : sin; };

const versionIds = groups => groups.flatMap(group => group.versions.map(version => version.id));
const warmed = new Map(); // thumbnail URL -> its Image (kept for the page's life)
let lastSwitch = -Infinity; // when the current guardian last changed (kept across lobby visits)

const el = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });
const key = (className, name, label) => {
  const button = el('button', `ui-key ui-swap ${className}`);
  button.type = 'button';
  button.innerHTML = `<span class="nav-ico">${icon(name)}</span><span class="nav-lbl">${label}</span>`;
  return button;
};
const contributeButton = () => {
  const button = el('button', 'lobby-contrib');
  button.type = 'button'; button.dataset.lobbyContribute = ''; button.setAttribute('aria-label', '貢獻');
  const coin = el('img', 'lobby-contrib-coin'); coin.alt = ''; coin.width = 16; coin.height = 16;
  coin.addEventListener('error', () => coin.remove(), { once: true });
  coin.src = COIN_URL;
  button.append(coin, el('span', 'lobby-contrib-lbl', '貢獻'));
  return button;
};
const coinImg = () => {
  const coin = el('img', 'lobby-dialog-coin'); coin.alt = '轉蛋代幣'; coin.width = 18; coin.height = 18;
  coin.addEventListener('error', () => coin.remove(), { once: true });
  coin.src = COIN_URL;
  return coin;
};
const calcKey = (act, label, className = '') => {
  const button = el('button', `lobby-calc-key ${className}`.trim(), label);
  button.type = 'button'; button.dataset.calc = act;
  return button;
};
// The built-in number pad (no <input>, so a phone never raises its keyboard): up to CONTRIBUTE_DIGITS digits, then a confirm step.
// Nothing here spends a coin, sends a request or saves a value; confirming only says 尚未開放.
const calcPad = () => {
  const pad = el('div', 'lobby-calc');
  const display = el('div', 'lobby-calc-display is-empty'); display.setAttribute('role', 'status'); display.setAttribute('aria-label', '貢獻數量');
  const keys = el('div', 'lobby-calc-keys');
  keys.append(...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => calcKey(String(n), String(n))), calcKey('clear', '清除', 'is-fn'), calcKey('0', '0'), calcKey('back', '←', 'is-fn'));
  const actions = el('div', 'lobby-calc-actions');
  actions.append(calcKey('cancel', '取消', 'is-fn'), calcKey('ok', '確定', 'is-ok'));
  pad.append(el('div', 'lobby-calc-title', '要貢獻多少個？'), display, keys, actions);
  return pad;
};
const confirmBox = () => {
  const box = el('div', 'lobby-confirm'); box.setAttribute('role', 'alertdialog');
  const text = el('div', 'lobby-confirm-text');
  const actions = el('div', 'lobby-calc-actions');
  const back = el('button', 'lobby-calc-key is-fn', '取消'), ok = el('button', 'lobby-calc-key is-ok', '確定');
  back.type = ok.type = 'button'; back.dataset.confirm = 'cancel'; ok.dataset.confirm = 'ok';
  actions.append(back, ok); box.append(text, actions);
  return box;
};
// The level bar under a guardian's name: Lv on the left, the fill is exp / expMax.
const levelBar = () => {
  const { level, exp, expMax } = GUARDIAN_PROGRESS, bar = el('div', 'lobby-level');
  const track = el('div', 'lobby-level-track'), fill = el('div', 'lobby-level-fill');
  fill.style.width = `${Math.min(100, Math.round(exp / expMax * 100))}%`;
  track.append(fill);
  bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', '守護神等級');
  bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', String(expMax)); bar.setAttribute('aria-valuenow', String(exp));
  bar.append(el('span', 'lobby-level-lv', `Lv${level}`), track);
  return bar;
};
const paneButton =(mode, name, label) => {
  const button = el('button', 'lobby-pane-btn ui-swap');
  button.type = 'button'; button.dataset.lobbyModeBtn = mode;
  button.innerHTML = `<span class="lobby-pane-ico">${icon(name)}</span><span class="lobby-pane-lbl">${label}</span>`;
  return button;
};

function buildControls() {
  const bar = el('div', 'lobby-controls');
  const show = key('lobby-show', 'pantheon', '眾神殿');
  show.setAttribute('aria-haspopup', 'true'); show.setAttribute('aria-expanded', 'false');
  const eye = key('lobby-eye', 'eye', '隱藏');
  eye.setAttribute('aria-label', '隱藏介面'); eye.setAttribute('aria-pressed', 'false');
  const flyout = el('div', 'lobby-flyout'); flyout.hidden = true;
  const modes = el('div', 'lobby-modes lobby-panel glass-pane');
  modes.setAttribute('role', 'group'); modes.setAttribute('aria-label', '眾神殿');
  modes.append(paneButton('npc', 'list', '清單'));
  const card = el('div', 'lobby-card lobby-panel glass-pane'); card.hidden = true; // the current guardian: name, 貢獻, level bar
  const dialog = el('div', 'lobby-dialog lobby-panel glass-pane'); dialog.hidden = true; // 貢獻: the number pad, then the confirm step
  const pad = calcPad(), confirm = confirmBox(); confirm.hidden = true;
  dialog.append(pad, confirm);
  const list = el('div', 'lobby-list glass-pane'); list.hidden = true;
  flyout.append(card, dialog, modes, list);
  const hint = el('p', 'lobby-hint glass-pane'); hint.setAttribute('role', 'status');
  bar.append(show, eye, flyout, hint);
  return { bar, show, eye, flyout, card, dialog, pad, confirm, modes, list, hint };
}

const LOBBY_WINDOWS = '.lobby-flyout,.lobby-list,.lobby-dialog,#topBarCharacter,#topBarMenu,[role="dialog"],[role="alertdialog"],dialog,#worldMapOverlay,#worldMapDetail,#worldMapDetailBackdrop,#worldMapConfirm,#worldMapTravelCinematic,#cardArtPreview,#cardMergeDialog,#characterResetConfirm,#connectionLock,#stateStreamTakenDialog,#chatChannelSettings,.service-entry-cinematic,.world-tree-travel-overlay,.town-service-surface,.town-service-quantity,.hs-sheet,.csr-stage,.service-audio-open,.odin-eye-open';
const IDLE_ROOTS = '.panel,#game,#chatDock,' + LOBBY_WINDOWS;
const WINDOW_CLASSES = new Set([...IDLE_ROOTS.matchAll(/\.([\w-]+)/g)].map(match => match[1]));

// One DOM policy for every lobby player. Hidden ancestors do not count as open windows; the eye only hides chrome and is deliberately allowed.
export function isLobbyIdle(panel) {
  const doc = panel.ownerDocument, game = panel.closest('#game');
  if (!panel.classList.contains('active') || game?.classList.contains('hidden') || game?.inert || doc.hidden) return false;
  if (doc.querySelector('.panel.active:not(#lobby)') || doc.querySelector('#chatDock[data-dock="open"]')) return false;
  return ![...doc.querySelectorAll(LOBBY_WINDOWS)].some(node => {
    if (node.closest('[hidden],.hidden') || node.matches('dialog:not([open])')) return false;
    const style = doc.defaultView.getComputedStyle(node);
    return style.display !== 'none' && style.visibility !== 'hidden' && node.getClientRects().length > 0;
  });
}

// The film is not a CSS colour: sample its cover crop only while the list is open. This tiny canvas chooses ink,
// not an exact reconstruction of the glass compositor; the opposite opaque glyph halo protects local detail (WCAG G18).
function watchListContrast(list, getStage) {
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', {willReadFrequently: true});
  let video = null, frame = null, queued = null, disposed = false;
  const rgb = value => (value.match(/[\d.]+/g) ?? []).map(Number);
  const luminance = colour => colour.slice(0, 3).reduce((sum, c, i) => {
    const s = c / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
  }, 0);
  const update = () => {
    if (disposed || !list.getClientRects().length) return;
    const rows = [...list.querySelectorAll('.lobby-item, .lobby-back')];
    let pixels = null;
    const scale = 96 / innerWidth;
    if (ctx && video?.readyState >= 2) {
      canvas.width = 96; canvas.height = Math.ceil(innerHeight * scale);
      const box = video.getBoundingClientRect(), style = getComputedStyle(video);
      const k = Math.max(box.width / video.videoWidth, box.height / video.videoHeight);
      const w = video.videoWidth * k, h = video.videoHeight * k;
      const position = style.objectPosition.split(/\s+/).map(parseFloat);
      try {
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.filter = `blur(${24 * scale}px) saturate(190%)`;
        ctx.drawImage(video, (box.left + (box.width - w) * position[0] / 100) * scale,
          (box.top + (box.height - h) * position[1] / 100) * scale, w * scale, h * scale);
        ctx.filter = 'none'; ctx.fillStyle = getComputedStyle(list).backgroundColor;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      } catch { /* Missing / cross-origin media: keep the halo-backed light fallback. */ }
    }
    const ink = getComputedStyle(list).getPropertyValue('--glass-ink').trim() || '#1c2a3a';
    const dark = luminance(ink.startsWith('#') ? ink.slice(1).match(/../g).map(c => parseInt(c, 16)) : rgb(ink));
    for (const row of rows) {
      const label = row.querySelector('.lobby-item-label, .lobby-back-name') ?? row, box = label.getBoundingClientRect();
      const x = Math.max(0, Math.min(95, Math.floor((box.left + box.width / 2) * scale)));
      const y = Math.max(0, Math.min(canvas.height - 1, Math.floor((box.top + box.height / 2) * scale)));
      let contrast = 0;
      if (pixels) {
        const bg = Array.from(pixels.subarray((y * 96 + x) * 4, (y * 96 + x) * 4 + 3)), overlay = rgb(getComputedStyle(row).backgroundColor);
        const alpha = overlay[3] ?? 1;
        const light = luminance(bg.map((c, i) => c * (1 - alpha) + overlay[i] * alpha));
        contrast = (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05);
      }
      row.style.setProperty('--lobby-list-ink', contrast >= 4.5 ? ink : '#fff');
      row.style.setProperty('--lobby-list-halo', contrast >= 4.5 ? '#fff' : '#000');
    }
  };
  const schedule = () => { if (!disposed && queued === null) queued = requestAnimationFrame(() => { queued = null; update(); }); };
  const events = ['loadeddata', 'seeked', 'timeupdate', 'resize'];
  const onFrame = () => {
    frame = null; update();
    if (!disposed && video && list.getClientRects().length) frame = video.requestVideoFrameCallback(onFrame);
  };
  const sync = () => {
    if (frame !== null) { video?.cancelVideoFrameCallback(frame); frame = null; }
    const scene = getStage();
    const next = scene?.querySelector('video.lobby-film-reaction.is-on') ?? scene?.querySelector('video:not(.lobby-film-reaction)') ?? null;
    if (next !== video) {
      for (const event of events) video?.removeEventListener(event, schedule);
      video = next;
      for (const event of events) video?.addEventListener(event, schedule);
    }
    schedule();
    if (list.getClientRects().length && video?.requestVideoFrameCallback) frame = video.requestVideoFrameCallback(onFrame);
  };
  const observer = new MutationObserver(sync);
  observer.observe(getStage().parentElement, {childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class']});
  const resize = new ResizeObserver(schedule); resize.observe(list);
  list.addEventListener('scroll', schedule, {passive: true}); window.addEventListener('resize', schedule);
  sync();
  return () => {
    disposed = true; observer.disconnect(); resize.disconnect();
    if (frame !== null) video?.cancelVideoFrameCallback(frame);
    if (queued !== null) cancelAnimationFrame(queued);
    for (const event of events) video?.removeEventListener(event, schedule);
    list.removeEventListener('scroll', schedule); window.removeEventListener('resize', schedule);
  };
}

export function mountLobbyStage(panel) {
  const game = panel.closest('#game') ?? document.getElementById('game');
  const body = document.body;
  const rotateDiag = watchLobbyRotation(panel);
  let choice = readChoice(), stage = null, ui = null, handle = null, run = 0, groups = null, view = [], stopContrast = null, eye = null;
  let idle = isLobbyIdle(panel);
  const canShock = () => idle; // rAF / rVFC / media events only read the cached answer.
  const containsWindow = node => node.nodeType === 1 && (node.matches(IDLE_ROOTS) || Boolean(node.querySelector(IDLE_ROOTS)));
  const affectsIdle = record => {
    if (record.type === 'childList') return [...record.addedNodes, ...record.removedNodes].some(containsWindow);
    // Only open-state attributes are observed. Class / hidden also occur on every presented film frame;
    // those matter only on a window or an ancestor of one, including a class that was just removed.
    if (record.attributeName !== 'class' && record.attributeName !== 'hidden') return true;
    if (record.target === body && record.attributeName === 'class') {
      const chrome = value => (value ?? '').split(/\s+/).filter(name => name && !['lobby-live', 'lobby-eye-off', 'lobby-shock-back'].includes(name)).sort().join(' ');
      if (chrome(record.oldValue) === chrome(body.className)) return false;
    }
    return containsWindow(record.target) || record.attributeName === 'class' && (record.oldValue ?? '').split(/\s+/).some(name => WINDOW_CLASSES.has(name));
  };

  const releaseFilm = () => { run++; handle?.dispose(); handle = null; body.classList.remove('lobby-shock-back'); };

  const waitingGroups = nodes => nodes.flatMap(group => group.ready ? [group] : group.groups ? waitingGroups(group.groups) : []);
  const settleGroup = (nodes, waiting, ready) => {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const group = nodes[i];
      if (group === waiting) { nodes.splice(i, 1, ...(ready ? [{...ready, id: group.id}] : [])); continue; }
      if (!group.groups) continue;
      settleGroup(group.groups, waiting, ready);
      group.versions = group.groups.flatMap(child => child.versions);
      group.pending = group.groups.some(child => child.pending);
      if (!group.versions.length && !group.pending) nodes.splice(i, 1);
    }
  };
  const loadGroups = async () => {
    const owner = ui, next = await listGroups(undefined, {deferKafra: true});
    groups = next;
    for (const waiting of waitingGroups(next)) void waiting.ready.then(ready => {
      if (groups !== next || !ui || ui !== owner) return;
      settleGroup(next, waiting, ready);
      if (!ui.list.hidden) { warmThumbs(next); renderList(); }
    });
    return next;
  };

  // The version to show: the current guardian, or (nothing chosen / a version that is gone) the registry's default.
  const resolveId = async () => {
    await loadGroups();
    // Pending member IDs preserve a saved choice, never an unvalidated playable version.
    const waiting = waitingGroups(groups).find(group => group.pendingMembers?.includes(choice.sin));
    if (waiting) {
      const saved = choice.sin, ready = await waiting.ready;
      return ready?.versions.some(version => version.id === saved) ? saved : DEFAULT;
    }
    if (waitingGroups(groups).some(group => choice.sin.startsWith(group.id + ':'))) return choice.sin;
    return versionIds(groups).includes(choice.sin) ? choice.sin : DEFAULT;
  };

  // A fresh stage node per film: everything a film stage left on the old node (classes, style, children) leaves with it.
  const showFilm = async () => {
    releaseFilm();
    const mine = run, scene = el('div', 'lobby-stage');
    scene.dataset.lobbyMode = 'npc';
    stage.replaceWith(scene); stage = scene;
    const show = await pick(await resolveId());
    if (mine !== run) return;
    const next = show ? await show.mount(scene, { canShock, onShockWindow: active => { if (scene === stage) body.classList.toggle('lobby-shock-back', active); }, onClickOutcome: outcome => eye?.onClickOutcome(outcome), }).catch(() => null) : null;
    if (mine === run) handle = next; else next?.dispose();
  };

  const syncControls = () => {
    for (const button of ui.modes.querySelectorAll('[data-lobby-mode-btn]')) button.classList.add('is-on');
  };
  // 貢獻 number pad: the typed digits live here only (never stored); the dialog is closed with the flyout.
  let entry = '';
  const syncPad = () => {
    const display = ui.pad.querySelector('.lobby-calc-display');
    display.textContent = entry; display.classList.toggle('is-empty', !entry);
    ui.pad.querySelector('[data-calc="ok"]').disabled = !entry || Number(entry) <= 0;
  };
  const closeDialog = () => { entry = ''; ui.dialog.hidden = true; ui.confirm.hidden = true; ui.pad.hidden = false; ui.flyout.classList.remove('is-dialog'); };
  const openDialog = () => { entry = ''; ui.dialog.hidden = false; ui.confirm.hidden = true; ui.pad.hidden = false; ui.flyout.classList.add('is-dialog'); syncPad(); };
  const askConfirm = () => {
    const text = ui.confirm.querySelector('.lobby-confirm-text');
    text.replaceChildren(`你確定要貢獻 ${Number(entry)} 個 `, coinImg(), ' ？');
    ui.pad.hidden = true; ui.confirm.hidden = false;
  };
  const onCalc = act => {
    if (/^\d$/.test(act)) { if (entry.length < CONTRIBUTE_DIGITS && !(act === '0' && !entry)) entry += act; }
    else if (act === 'back') entry = entry.slice(0, -1);
    else if (act === 'clear') entry = '';
    else if (act === 'cancel') { closeDialog(); return; }
    else if (act === 'ok' && entry && Number(entry) > 0) { askConfirm(); return; }
    syncPad();
  };
  const closeFlyout = () => { closeDialog(); ui.flyout.hidden = true; ui.list.hidden = true; view = []; ui.show.setAttribute('aria-expanded', 'false'); };
  const openFlyout = () => { ui.flyout.hidden = false; ui.show.setAttribute('aria-expanded', 'true'); void renderCard(); };
  const announce = text => {
    ui.hint.textContent = text; ui.hint.classList.remove('show');
    void ui.hint.offsetWidth; // restart the CSS fade when tapped again
    ui.hint.classList.add('show');
  };

  // The current guardian's card at the top of the flyout (hidden while nothing is chosen).
  const renderCard = async () => {
    const owner = ui, next = await loadGroups();
    if (ui !== owner) return;
    const found = next.flatMap(group => group.versions ?? []).find(version => version.id === choice.sin);
    if (!found) { ui.card.hidden = true; return; }
    const title = el('div', 'lobby-card-title');
    title.append(el('span', 'lobby-card-name', found.label), contributeButton());
    ui.card.replaceChildren(title, levelBar()); ui.card.hidden = false;
  };

  // --- the list ---
  const thumb = version => {
    const img = el('img', 'lobby-thumb');
    img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.width = 44; img.height = 28;
    // The list shows the small derived picture; the 1280 px poster is only the fallback (far too heavy for a 44 px row).
    const source = version.thumb || version.poster;
    if (source) img.src = source;
    return img;
  };
  // Opening 清單 asks for every small thumbnail at once (about 57 KB in all), before any group is entered, so a row that scrolls into a
  // group already has its picture; the rows stay lazy. The Image objects are kept so the browser keeps the loaded pictures.
  const warmThumbs = nodes => {
    for (const { thumb: url } of nodes.flatMap(group => group.versions ?? [])) {
      if (!url || warmed.has(url)) continue;
      const img = new Image(); img.decoding = 'async'; img.src = url;
      warmed.set(url, img);
    }
  };
  const visibleGroups = () => view.at(-1)?.groups ?? groups;
  const renderList = () => {
    const rows = [], current = choice.sin, group = view.at(-1);
    if (group) {
      const back = el('button', 'lobby-back'); back.type = 'button'; back.dataset.lobbyBack = '';
      back.append(el('span', 'lobby-back-arrow', '‹ 返回'), el('span', 'lobby-back-name', group.label));
      rows.push(back);
    }
    if (group && !group.groups) {
      for (const version of group.versions) {
        const row = el('div', 'lobby-row'), item = el('button', 'lobby-item'); item.type = 'button'; item.dataset.show = version.id;
        item.append(thumb(version), el('span', 'lobby-item-label', version.label));
        if (version.id === current) { item.setAttribute('aria-current', 'true'); item.append(el('span', 'lobby-item-now', '目前')); }
        row.append(item);
        rows.push(row);
      }
    } else {
      for (const item of visibleGroups()) {
        const line = el('div', 'lobby-row'), name = el('button', 'lobby-item'); name.type = 'button';
        name.dataset.group = item.id;
        name.disabled = Boolean(item.ready);
        if (item.pending) name.setAttribute('aria-busy', 'true');
        name.append(el('span', 'lobby-item-label', item.label));
        if (item.versions.some(version => version.id === current)) { name.setAttribute('aria-current', 'true'); name.append(el('span', 'lobby-item-now', '目前在這群')); }
        name.append(el('span', 'lobby-item-more', '›'));
        line.append(name);
        rows.push(line);
      }
    }
    const scroll = ui.list.scrollTop;
    ui.list.replaceChildren(...rows); ui.list.scrollTop = scroll;
  };
  const openList = async () => {
    await loadGroups(); warmThumbs(groups); view = []; ui.list.hidden = false; renderList();
  };
  const choose = patch => {
    choice = { ...choice, ...patch };
    saveChoice(choice);
  };

  const onClick = event => {
    const target = event.target;
    const paneBtn = target.closest?.('.lobby-pane-btn'), item = target.closest?.('.lobby-item');
    const calc = target.closest?.('[data-calc]'), sure = target.closest?.('[data-confirm]');
    if (target.closest?.('[data-lobby-contribute]')) {
      openDialog();
    } else if (calc) {
      if (!calc.disabled) onCalc(calc.dataset.calc);
    } else if (sure) { // confirming only says 尚未開放: no coin is spent, nothing is sent or saved. Cancel goes back to the pad with the number kept.
      if (sure.dataset.confirm === 'ok') { closeDialog(); announce(CONTRIBUTE_NOTICE); }
      else { ui.confirm.hidden = true; ui.pad.hidden = false; }
    } else if (target.closest?.('.lobby-show')) {
      if (ui.flyout.hidden) openFlyout(); else closeFlyout();
    } else if (paneBtn) { // 清單: a second tap folds the list
      if (!ui.list.hidden) { ui.list.hidden = true; view = []; } else void openList();
    } else if (target.closest?.('[data-lobby-back]')) {
      view.pop(); renderList();
    } else if (item?.dataset.group) {
      view.push(visibleGroups().find(group => group.id === item.dataset.group)); renderList(); ui.list.scrollTop = 0;
    } else if (item) { // a character version: it becomes the current guardian (saved), and the flyout folds
      if (item.dataset.show === choice.sin) { closeFlyout(); return; }
      const now = Date.now();
      if (now - lastSwitch < SWITCH_COOLDOWN_MS) { announce('切換太快了，請等一秒再換'); return; }
      lastSwitch = now;
      choose({ sin: item.dataset.show }); closeFlyout(); void showFilm();
    } else if (target.closest?.('.lobby-eye')) {
      const off = body.classList.toggle('lobby-eye-off');
      eye.toggle(off);
      ui.eye.setAttribute('aria-pressed', String(off)); ui.eye.setAttribute('aria-label', off ? '顯示介面' : '隱藏介面');
      ui.eye.querySelector('.nav-lbl').textContent = off ? '顯示' : '隱藏';
    }
  };
  // A tap outside the keys and the flyout folds it. composedPath() is read at dispatch, so a tap on a list that re-renders under the finger is still inside.
  const onOutside = event => {
    if (!ui || ui.flyout.hidden) return;
    const path = event.composedPath();
    if (!path.includes(ui.flyout) && !path.includes(ui.show)) closeFlyout();
  };

  const mount = () => {
    stage = el('div', 'lobby-stage'); ui = buildControls(); eye = lobbyEye(ui.eye, panel);
    ui.bar.addEventListener('click', onClick);
    document.addEventListener('click', onOutside);
    panel.prepend(stage, ui.bar); // the side rail (P1-D) lives in the same panel
    stopContrast = watchListContrast(ui.list, () => stage);
    body.classList.add('lobby-live');
    syncControls(); void showFilm();
  };
  const unmount = () => {
    releaseFilm();
    eye?.dispose(); eye = null;
    rotateDiag.clear();
    stopContrast?.(); stopContrast = null;
    document.removeEventListener('click', onOutside);
    stage.remove(); ui.bar.remove(); stage = ui = null; view = [];
    body.classList.remove('lobby-live', 'lobby-eye-off');
  };

  // The lobby is up only while its panel is the active one and the game (not the login screens) is shown.
  const visible = () => panel.classList.contains('active') && !game?.classList.contains('hidden');
  const sync = records => {
    if (Array.isArray(records) && !records.some(affectsIdle)) return;
    idle = isLobbyIdle(panel);
    if (visible() !== Boolean(stage)) (visible() ? mount : unmount)();
    handle?.syncPlayback?.();
  };
  const watcher = new MutationObserver(sync);
  watcher.observe(body, {subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: ['class', 'hidden', 'open', 'inert', 'data-dock', 'role']});
  document.addEventListener('visibilitychange', sync);
  sync();
  return { get stage() { return stage; }, dispose: () => { rotateDiag.dispose(); watcher.disconnect(); document.removeEventListener('visibilitychange', sync); if (stage) unmount(); } };
}
const panel = typeof document === 'undefined' ? null : document.getElementById('lobby');
if (panel) mountLobbyStage(panel);
