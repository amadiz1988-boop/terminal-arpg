// G8L-211 P2-C: the lobby's stage shell. While the lobby is the shown page (and the player is in the game) it holds the
// showcase film, the controls (mode, 換展示 list, eye) and nothing else; leaving the page disposes the film and releases its
// src, coming back mounts again. The film list and playback come from lobby-npc-registry.mjs (listShowcases/pick); this file
// only owns the saved choice, the controls and the body classes the CSS reads:
//   lobby-live       the lobby is mounted (scopes the transitions)
//   lobby-eye-off    the eye is closed: top bar, chat icon, bottom bar and right rail are hidden
//   lobby-shock-back a sin film is inside its shock segment (shockAt to returnAt, the video's own clock): the UI steps back
// No audio: background music follows the map (setMusicContext), the lobby never touches it.
import { listShowcases, pick } from './lobby-npc-registry.mjs';

const KEY = 'ghost-island.lobby-showcase.v1';
const MODES = ['npc', 'background'];
const DEFAULT_CHOICE = Object.freeze({ mode: 'npc', sin: 'rotate' });
const MODE_BUTTONS = [['npc', '展示'], ['background', '背景'], ['character', '我的角色']];
const EYE_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';

// The saved choice is {mode, sin}: mode 'npc' (a film) or 'background' (empty stage); sin is the showcase id
// ('rotate', a sin id or an NPC id). Anything unreadable, malformed or throwing gives the default (today's rotation).
export function readChoice(storage) {
  try {
    const saved = JSON.parse((storage ?? localStorage).getItem(KEY));
    if (MODES.includes(saved?.mode) && typeof saved.sin === 'string' && saved.sin) return { mode: saved.mode, sin: saved.sin };
  } catch { /* storage unavailable or not JSON: use the default */ }
  return { ...DEFAULT_CHOICE };
}
export function saveChoice(choice, storage) {
  try { (storage ?? localStorage).setItem(KEY, JSON.stringify(choice)); } catch { /* storage unavailable: the choice lasts this page only */ }
}

const el = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });

function buildControls() {
  const bar = el('div', 'lobby-controls');
  const modes = el('div', 'lobby-modes glass-pane');
  modes.setAttribute('role', 'group'); modes.setAttribute('aria-label', '大廳模式');
  for (const [mode, label] of MODE_BUTTONS) {
    const button = el('button', 'lobby-mode-btn', label);
    button.type = 'button'; button.dataset.lobbyModeBtn = mode;
    if (mode === 'character') button.setAttribute('aria-disabled', 'true'); // P2-D: announced only
    modes.append(button);
  }
  const change = el('button', 'lobby-switch glass-pane', '換展示');
  change.type = 'button'; change.setAttribute('aria-haspopup', 'true'); change.setAttribute('aria-expanded', 'false');
  const menu = el('div', 'lobby-menu glass-pane'); menu.hidden = true;
  const eye = el('button', 'lobby-eye glass-pane'); eye.type = 'button'; eye.innerHTML = EYE_ICON;
  eye.setAttribute('aria-label', '隱藏介面'); eye.setAttribute('aria-pressed', 'false');
  const hint = el('p', 'lobby-hint glass-pane'); hint.setAttribute('role', 'status');
  bar.append(modes, change, menu, eye, hint);
  return { bar, modes, change, menu, eye, hint };
}

export function mountLobbyStage(panel) {
  const game = panel.closest('#game') ?? document.getElementById('game');
  const body = document.body;
  let choice = readChoice(), stage = null, ui = null, handle = null, run = 0;

  const releaseFilm = () => { run++; handle?.dispose(); handle = null; body.classList.remove('lobby-shock-back'); };
  const effectiveId = list => (list.some(item => item.id === choice.sin) ? choice.sin : 'rotate');

  // A fresh stage node per film: everything a film stage left on the old node (classes, style, children) leaves with it.
  const showFilm = async () => {
    releaseFilm();
    const mine = run, scene = el('div', 'lobby-stage');
    scene.dataset.lobbyMode = choice.mode;
    stage.replaceWith(scene); stage = scene;
    if (choice.mode !== 'npc') return;
    const show = await pick(effectiveId(await listShowcases()));
    const next = show ? await show.mount(scene, { onShockWindow: active => { if (scene === stage) body.classList.toggle('lobby-shock-back', active); } }).catch(() => null) : null;
    if (mine === run) handle = next; else next?.dispose();
  };

  const syncControls = () => {
    for (const button of ui.modes.children) button.classList.toggle('is-on', button.dataset.lobbyModeBtn === choice.mode);
    ui.change.hidden = choice.mode !== 'npc';
    if (choice.mode !== 'npc') closeMenu();
  };
  const closeMenu = () => { ui.menu.hidden = true; ui.change.setAttribute('aria-expanded', 'false'); };
  const openMenu = async () => {
    const list = await listShowcases(), current = effectiveId(list);
    ui.menu.replaceChildren(...list.map(item => {
      const button = el('button', 'lobby-menu-item', item.label);
      button.type = 'button'; button.dataset.show = item.id;
      if (item.id === current) button.setAttribute('aria-current', 'true');
      return button;
    }));
    ui.menu.hidden = false; ui.change.setAttribute('aria-expanded', 'true');
  };
  const announce = text => {
    ui.hint.textContent = text; ui.hint.classList.remove('show');
    void ui.hint.offsetWidth; // restart the CSS fade when tapped again
    ui.hint.classList.add('show');
  };

  const onClick = event => {
    const target = event.target;
    const modeButton = target.closest?.('.lobby-mode-btn'), item = target.closest?.('.lobby-menu-item');
    if (modeButton?.getAttribute('aria-disabled') === 'true') { announce(modeButton.textContent + '即將開放'); return; }
    if (modeButton) {
      choice = { ...choice, mode: modeButton.dataset.lobbyModeBtn }; saveChoice(choice);
      syncControls(); void showFilm();
    } else if (item) {
      choice = { mode: 'npc', sin: item.dataset.show }; saveChoice(choice);
      closeMenu(); syncControls(); void showFilm();
    } else if (target.closest?.('.lobby-switch')) {
      if (ui.menu.hidden) void openMenu(); else closeMenu();
    } else if (target.closest?.('.lobby-eye')) {
      const off = body.classList.toggle('lobby-eye-off');
      ui.eye.setAttribute('aria-pressed', String(off)); ui.eye.setAttribute('aria-label', off ? '顯示介面' : '隱藏介面');
    }
  };

  const mount = () => {
    stage = el('div', 'lobby-stage'); ui = buildControls();
    ui.bar.addEventListener('click', onClick);
    panel.prepend(stage, ui.bar); // the side rail (P1-D) lives in the same panel
    body.classList.add('lobby-live');
    syncControls(); void showFilm();
  };
  const unmount = () => {
    releaseFilm();
    stage.remove(); ui.bar.remove(); stage = ui = null;
    body.classList.remove('lobby-live', 'lobby-eye-off');
  };

  // The lobby is up only while its panel is the active one and the game (not the login screens) is shown.
  const visible = () => panel.classList.contains('active') && !game?.classList.contains('hidden');
  const sync = () => { if (visible() !== Boolean(stage)) (visible() ? mount : unmount)(); };
  const watcher = new MutationObserver(sync);
  watcher.observe(panel, { attributes: true, attributeFilter: ['class'] });
  if (game) watcher.observe(game, { attributes: true, attributeFilter: ['class'] });
  sync();
  return { get stage() { return stage; }, dispose: () => { watcher.disconnect(); if (stage) unmount(); } };
}
const panel = typeof document === 'undefined' ? null : document.getElementById('lobby');
if (panel) mountLobbyStage(panel);
