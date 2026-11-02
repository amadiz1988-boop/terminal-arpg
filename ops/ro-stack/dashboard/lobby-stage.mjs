// G8L-211 P2-C: the lobby's stage shell. While the lobby is the shown page (and the player is in the game) it holds the
// showcase film, the controls (展示 key, eye key and the flyout they open) and nothing else; leaving the page disposes the film and
// releases its src, coming back mounts again. The versions and playback come from lobby-npc-registry.mjs (listGroups/pick); this file
// only owns the saved choice, the controls and the body classes the CSS reads:
//   lobby-live       the lobby is mounted (scopes the transitions)
//   lobby-eye-off    the eye is closed: top bar, chat icon, bottom bar and right rail are hidden
//   lobby-shock-back a sin film is inside its shock segment (shockAt to returnAt, the video's own clock): the UI steps back
// Controls (r3c): two keys on the left, 展示 and 隱藏 (the eye), drawn like the bottom bar's keys (mobile-nav.css .ui-key). 展示 opens a glass
// panel to its right with three buttons (清單, 我的角色, 背景); 清單 opens a glass list under it: the first layer is 隨機 and the groups, the
// next layer shows subfolders or a group's versions (返回 goes up one level); each version has a thumbnail. Every row has a check ring: a checked version is in the random
// pool, an unchecked one is not (at least one stays checked). A tap outside, or 展示 again, folds it all.
// No audio: background music follows the map (setMusicContext), the lobby never touches it.
import { listGroups, pick } from './lobby-npc-registry.mjs';

const KEY = 'ghost-island.lobby-showcase.v1';
const MODES = ['npc', 'background'];
const DEFAULT = 'rotate'; // nothing chosen: the sin of today's Taipei weekday (registry pick('rotate'))
const RANDOM = 'random';
const DEFAULT_CHOICE = Object.freeze({ mode: 'npc', sin: DEFAULT });
const icon = name => globalThis.UiIcons?.svg(name) ?? '';

// The saved choice is {mode, sin, off}: mode 'npc' (a film) or 'background' (empty stage); sin is 'rotate' (nothing chosen, the default), 'random'
// or a version id; off (only present when not empty) lists the versions left out of the random pool, so a new version is in the pool until
// the player unchecks it.
// An old value ({mode, sin} with 'rotate' or a sin id) reads the same way. Anything unreadable, malformed or throwing gives the default.
export function readChoice(storage) {
  try {
    const saved = JSON.parse((storage ?? localStorage).getItem(KEY));
    if (MODES.includes(saved?.mode) && typeof saved.sin === 'string' && saved.sin) {
      const off = Array.isArray(saved.off) ? saved.off.filter(id => typeof id === 'string') : [];
      return { mode: saved.mode, sin: saved.sin, ...(off.length ? { off } : {}) };
    }
  } catch { /* storage unavailable or not JSON: use the default */ }
  return { ...DEFAULT_CHOICE };
}
export function saveChoice(choice, storage) {
  try { (storage ?? localStorage).setItem(KEY, JSON.stringify(choice)); } catch { /* storage unavailable: the choice lasts this page only */ }
}

// The versions the random pick may take: every version of every group except the unchecked ones. The pick avoids `last` when it has another.
export const versionIds = groups => groups.flatMap(group => group.versions.map(version => version.id));
export const poolOf = (groups, off = []) => versionIds(groups).filter(id => !off.includes(id));
export function chooseRandom(pool, last, random = Math.random) {
  const options = pool.length > 1 ? pool.filter(id => id !== last) : pool;
  return options[Math.min(options.length - 1, Math.floor(random() * options.length))] ?? null;
}
// A group's check ring: every version checked, some, or none.
export const ringState = (group, off = []) => {
  const checked = group.versions.filter(version => !off.includes(version.id)).length;
  return checked === group.versions.length ? 'all' : checked ? 'some' : 'none';
};
let lastRandom = null; // the previous random pick (kept across lobby visits so the next visit changes)

const el = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });
const key = (className, name, label) => {
  const button = el('button', `ui-key ui-swap ${className}`);
  button.type = 'button';
  button.innerHTML = `<span class="nav-ico">${icon(name)}</span><span class="nav-lbl">${label}</span>`;
  return button;
};
const paneButton = (mode, name, label) => {
  const button = el('button', 'lobby-pane-btn ui-swap');
  button.type = 'button'; button.dataset.lobbyModeBtn = mode;
  button.innerHTML = `<span class="lobby-pane-ico">${icon(name)}</span><span class="lobby-pane-lbl">${label}</span>`;
  if (mode === 'character') button.setAttribute('aria-disabled', 'true'); // P2-D: announced only
  return button;
};

function buildControls() {
  const bar = el('div', 'lobby-controls');
  const show = key('lobby-show', 'show', '展示');
  show.setAttribute('aria-haspopup', 'true'); show.setAttribute('aria-expanded', 'false');
  const eye = key('lobby-eye', 'eye', '隱藏');
  eye.setAttribute('aria-label', '隱藏介面'); eye.setAttribute('aria-pressed', 'false');
  const flyout = el('div', 'lobby-flyout'); flyout.hidden = true;
  const modes = el('div', 'lobby-modes lobby-panel glass-pane');
  modes.setAttribute('role', 'group'); modes.setAttribute('aria-label', '大廳模式');
  modes.append(paneButton('npc', 'list', '清單'), paneButton('character', 'character', '我的角色'), paneButton('background', 'background', '背景'));
  const list = el('div', 'lobby-list glass-pane'); list.hidden = true;
  flyout.append(modes, list);
  const hint = el('p', 'lobby-hint glass-pane'); hint.setAttribute('role', 'status');
  bar.append(show, eye, flyout, hint);
  return { bar, show, eye, flyout, modes, list, hint };
}

export function mountLobbyStage(panel) {
  const game = panel.closest('#game') ?? document.getElementById('game');
  const body = document.body;
  let choice = readChoice(), stage = null, ui = null, handle = null, run = 0, rolled = null, groups = null, view = [];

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
      if (!ui.list.hidden) renderList();
    });
    return next;
  };

  // The version to show: the random pick of this visit, the chosen one, or (nothing chosen / a version that is gone) today's sin.
  const resolveId = async () => {
    await loadGroups();
    if (waitingGroups(groups).some(group => choice.sin.startsWith(group.id + ':'))) return choice.sin;
    if (choice.sin === RANDOM) {
      rolled ??= chooseRandom(poolOf(groups, choice.off), lastRandom);
      lastRandom = rolled;
      return rolled ?? DEFAULT;
    }
    return versionIds(groups).includes(choice.sin) ? choice.sin : DEFAULT;
  };

  // A fresh stage node per film: everything a film stage left on the old node (classes, style, children) leaves with it.
  const showFilm = async () => {
    releaseFilm();
    const mine = run, scene = el('div', 'lobby-stage');
    scene.dataset.lobbyMode = choice.mode;
    stage.replaceWith(scene); stage = scene;
    if (choice.mode !== 'npc') return;
    const show = await pick(await resolveId());
    if (mine !== run) return;
    const next = show ? await show.mount(scene, { onShockWindow: active => { if (scene === stage) body.classList.toggle('lobby-shock-back', active); } }).catch(() => null) : null;
    if (mine === run) handle = next; else next?.dispose();
  };

  const syncControls = () => {
    for (const button of ui.modes.querySelectorAll('[data-lobby-mode-btn]')) button.classList.toggle('is-on', button.dataset.lobbyModeBtn === choice.mode);
  };
  const closeFlyout = () => { ui.flyout.hidden = true; ui.list.hidden = true; view = []; ui.show.setAttribute('aria-expanded', 'false'); };
  const openFlyout = () => { ui.flyout.hidden = false; ui.show.setAttribute('aria-expanded', 'true'); };
  const announce = text => {
    ui.hint.textContent = text; ui.hint.classList.remove('show');
    void ui.hint.offsetWidth; // restart the CSS fade when tapped again
    ui.hint.classList.add('show');
  };

  // --- the list ---
  const ring = (state, label, attribute, value) => {
    const button = el('button', 'lobby-check'); button.type = 'button';
    button.dataset[attribute] = value; button.dataset.state = state;
    button.setAttribute('aria-pressed', String(state === 'all')); button.setAttribute('aria-label', label);
    return button;
  };
  const thumb = version => {
    const img = el('img', 'lobby-thumb');
    img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.width = 44; img.height = 28;
    if (version.poster) img.src = version.poster;
    return img;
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
        row.append(item, ring(choice.off?.includes(version.id) ? 'none' : 'all', `${version.label} 放進隨機`, 'check', version.id));
        rows.push(row);
      }
    } else {
      if (!group) {
        const row = el('div', 'lobby-row'), random = el('button', 'lobby-item lobby-random'); random.type = 'button'; random.dataset.show = RANDOM;
        random.append(el('span', 'lobby-item-label', '隨機'));
        if (current === RANDOM) { random.setAttribute('aria-current', 'true'); random.append(el('span', 'lobby-item-now', '目前')); }
        row.append(random); rows.push(row, el('p', 'lobby-note', '勾選＝放進隨機；點名稱＝固定看這支'));
      }
      for (const item of visibleGroups()) {
        const line = el('div', 'lobby-row'), name = el('button', 'lobby-item'); name.type = 'button';
        name.dataset.group = item.id;
        name.disabled = Boolean(item.ready);
        if (item.pending) name.setAttribute('aria-busy', 'true');
        name.append(el('span', 'lobby-item-label', item.label));
        if (item.versions.some(version => version.id === current)) { name.setAttribute('aria-current', 'true'); name.append(el('span', 'lobby-item-now', '目前在這群')); }
        name.append(el('span', 'lobby-item-more', '›'));
        const check = ring(ringState(item, choice.off), `${item.label} 放進隨機`, 'checkGroup', item.id);
        check.disabled = Boolean(item.pending);
        line.append(name, check);
        rows.push(line);
      }
    }
    const scroll = ui.list.scrollTop;
    ui.list.replaceChildren(...rows); ui.list.scrollTop = scroll;
  };
  const openList = async () => {
    await loadGroups(); view = []; ui.list.hidden = false; renderList();
  };
  const choose = patch => {
    choice = { ...choice, ...patch };
    if (!choice.off?.length) delete choice.off;
    saveChoice(choice);
  };
  // A ring toggles one version (or a whole group): never down to an empty pool.
  const toggle = ids => {
    const was = choice.off ?? [], allOn = ids.every(id => !was.includes(id));
    const off = allOn ? [...new Set([...was, ...ids])] : was.filter(id => !ids.includes(id));
    if (!poolOf(groups, off).length) { announce('至少要留一個'); return; }
    choose({ off }); renderList();
  };

  const onClick = event => {
    const target = event.target;
    const paneBtn = target.closest?.('.lobby-pane-btn'), ringBtn = target.closest?.('.lobby-check'), item = target.closest?.('.lobby-item');
    if (target.closest?.('.lobby-show')) {
      if (ui.flyout.hidden) openFlyout(); else closeFlyout();
    } else if (paneBtn?.getAttribute('aria-disabled') === 'true') {
      announce(paneBtn.textContent + '即將開放');
    } else if (paneBtn?.dataset.lobbyModeBtn === 'background') {
      choose({ mode: 'background' }); ui.list.hidden = true; syncControls(); void showFilm();
    } else if (paneBtn) { // 清單: the mode is the film; a second tap folds the list
      const wasFilm = choice.mode === 'npc';
      if (!wasFilm) { choose({ mode: 'npc' }); syncControls(); void showFilm(); }
      if (wasFilm && !ui.list.hidden) { ui.list.hidden = true; view = []; } else void openList();
    } else if (ringBtn) {
      toggle(ringBtn.dataset.checkGroup ? visibleGroups().find(group => group.id === ringBtn.dataset.checkGroup).versions.map(version => version.id) : [ringBtn.dataset.check]);
    } else if (target.closest?.('[data-lobby-back]')) {
      view.pop(); renderList();
    } else if (item?.dataset.group) {
      view.push(visibleGroups().find(group => group.id === item.dataset.group)); renderList(); ui.list.scrollTop = 0;
    } else if (item) { // a character version or 隨機: pinned, saved, and the flyout folds
      if (item.dataset.show === RANDOM) rolled = null; // a fresh roll for this tap
      choose({ mode: 'npc', sin: item.dataset.show }); closeFlyout(); syncControls(); void showFilm();
    } else if (target.closest?.('.lobby-eye')) {
      const off = body.classList.toggle('lobby-eye-off');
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
    stage = el('div', 'lobby-stage'); ui = buildControls(); rolled = null;
    ui.bar.addEventListener('click', onClick);
    document.addEventListener('click', onOutside);
    panel.prepend(stage, ui.bar); // the side rail (P1-D) lives in the same panel
    body.classList.add('lobby-live');
    syncControls(); void showFilm();
  };
  const unmount = () => {
    releaseFilm();
    document.removeEventListener('click', onOutside);
    stage.remove(); ui.bar.remove(); stage = ui = null; view = [];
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
