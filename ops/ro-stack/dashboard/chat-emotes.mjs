// G8L-211 chat p2 emote / action pad (user 12/06, approved mock g211-chat-p1/mock/chat-glass-r3.html R3-R3f).
// One key in the compose row opens a pad in the keyboard's place (LINE sticker keyboard): icon-only tabs 常用 /
// RO 表情 / 動作 / 文字表情. An RO emote or an action is one session-bound PA command through POST /api/social
// (emotion-contract.mjs) shown only on the character (rAthena clif_emotion / sit / turn), never as a chat line.
// After a tap the whole pad dims under a progress ring until the bubble has played; Native's emotionlasttime rule
// stops a faster one too. While hunting (掛機中 / 補給中) the action tab and actions in 常用 are hidden.
// Text emoji (the old 😊 key) insert into the field and are not limited.
import { EMOTION_CATALOG, MOTIONS, emotionById } from './emotion-contract.mjs';
import {commandAdmissionRefused} from './command-post.mjs';
import { CHAT_ASTRAL_NATIVE, PUBLIC_CHAT_MAX_BYTES, chatTextRefusal } from './public-chat-contract.mjs';

// G8L-211 chat p1 inline emoji (text inside the message, unlike the RO emotes above the head). roBrowserLegacy has
// none (ChatBox.js sends plain text), so this follows the LINE / IG picker: tap inserts at the caret, the field keeps
// focus, the 80-byte Native limit is checked before inserting. Symbols above U+FFFF only while CHAT_ASTRAL_NATIVE.
export const CHAT_EMOJI = Object.freeze([ // the 32 of the approved mock (chat-glass-r3.html p-text), in its order
  '😀', '😁', '😂', '🤣', '😊', '😍', '😘', '😎', '🤔', '😅', '😭', '😡', '😱', '😴', '🙄', '😇',
  '👍', '👎', '👏', '🙏', '💪', '👌', '✌️', '🤝', '❤️', '💔', '🔥', '✨', '🎉', '💯', '⭐', '🍀',
]);
export function emojiChoices(astral = CHAT_ASTRAL_NATIVE) {
  return CHAT_EMOJI.filter((emoji) => chatTextRefusal(emoji, astral) === null);
}
// Insert at the caret; null (nothing changed) when the result would pass the Native byte limit.
export function insertEmoji(input, emoji, encoder = new TextEncoder()) {
  const start = input.selectionStart ?? input.value.length, end = input.selectionEnd ?? start;
  const next = input.value.slice(0, start) + emoji + input.value.slice(end);
  if (encoder.encode(next.trim()).length > PUBLIC_CHAT_MAX_BYTES) return null;
  input.setRangeText(emoji, start, end, 'end');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return next;
}

export const emoteErrorTexts = Object.freeze({
  CAPABILITY_NOT_NATIVE: '此功能尚未開放',
  EMOTION_NOT_ALLOWED: '此表情無法使用',
  MOTION_NOT_ALLOWED: '此動作無法使用',
  // Native: basic_skill_check needs NV_BASIC Lv.2 (same text as the legacy plugin).
  EMOTION_SKILL_REQUIRED: '需要基本技能 Lv.2 才能使用表情',
  EMOTION_BLOCKED: '角色目前無法使用表情',
  EMOTION_RATE_LIMITED: '表情使用過快，請稍候再送',
  ACTION_RATE_LIMITED: '動作太快，請稍候再試',
  ACTION_BLOCKED_WHILE_HUNTING: '掛機中無法做動作',
  ACTION_ALREADY_SITTING: '已經坐著了',
  ACTION_ALREADY_STANDING: '已經站著了',
  ACTION_NOT_ALLOWED: '此動作無法使用',
  ACTION_REJECTED_BY_NATIVE: '角色目前無法做這個動作',
  CHAT_NOT_CONNECTED: '對話尚未連線',
});
export function emoteErrorText(code, fallback = (value) => value) {
  return emoteErrorTexts[code] ?? fallback(code);
}
// Ready only when the chat transport and character context are proven and the
// server reports the emotion capability outbound AND inbound. Emotes go to the
// area around the character, so the selected text channel does not matter.
export function emoteReadiness({ capabilities, transportReady, prerequisites }) {
  if (!transportReady || !prerequisites) return { ready: false, code: 'CHAT_NOT_CONNECTED' };
  const emotion = capabilities?.emotion;
  if (emotion?.outbound === true && emotion?.inbound === true) return { ready: true, code: null };
  return { ready: false, code: emotion?.reason || 'CAPABILITY_NOT_NATIVE' };
}

// 掛機中 / 補給中 (app.js afkStatusLabel, the title-bar #status) is hunting: actions are hidden (user 12/06 R3d).
export const isHunting = (label) => label === '掛機中' || label === '補給中';
export const PAD_TABS = Object.freeze(['recent', 'emo', 'action', 'text']);
export const padTabs = (hunting) => PAD_TABS.filter((tab) => !(hunting && tab === 'action'));
// 常用: the latest 12 RO emotes and actions, newest first, each once (R4 中控). Keys: e:<emotion id> / m:<motion>.
export const RECENT_MAX = 12;
export const RECENT_KEY = 'ghost-island.chat-pad-recent.v1';
const validKey = (key) => typeof key === 'string' &&
  ((key.startsWith('e:') && emotionById(key.slice(2)) !== null && /^e:\d+$/.test(key)) || (key.startsWith('m:') && MOTIONS.includes(key.slice(2))));
export function recentPush(list, key) {
  return [key, ...(Array.isArray(list) ? list : []).filter((item) => item !== key && validKey(item))].slice(0, RECENT_MAX);
}
export function recentShown(list, hunting) {
  return (Array.isArray(list) ? list : []).filter((key) => validKey(key) && !(hunting && key.startsWith('m:'))).slice(0, RECENT_MAX);
}
// The pad stays dark until the bubble has played (emotion.act: frames x delay, most 1.4-1.45 s) and at least 2 s:
// Native's emotionlasttime rule (rAthena clif.cpp clif_parse_Emotion, `lasttime + 1 >= time()` in whole seconds)
// refuses anything sooner than the next-but-one second, so a shorter wait would only produce a refusal.
export const COOLDOWN_FLOOR_MS = 2000;
export const cooldownMs = (animationMs) => Math.max(COOLDOWN_FLOOR_MS, Number.isFinite(animationMs) ? animationMs : 0);

// ---- Legacy sprites (data/sprite/이팩트/emotion.spr and the novice body + head 1, same files Legacy reads) ----
// Legacy asks the remote client for remoteClient + path, each segment encodeURIComponent'd (FileManager.js:248-262); the
// names are cp949 bytes read as latin1 (rbl-client-static.mjs).
const RBL = '/ro/client/rbl/';
const rblUrl = (name) => RBL + name.split('/').map(encodeURIComponent).join('/');
export const SPRITE_FILES = Object.freeze({
  emotion: 'data/sprite/\u00c0\u00cc\u00c6\u00d1\u00c6\u00ae/emotion',
  body: 'data/sprite/\u00c0\u00ce\u00b0\u00a3\u00c1\u00b7/\u00b8\u00f6\u00c5\u00eb/\u00bf\u00a9/\u00c3\u00ca\u00ba\u00b8\u00c0\u00da_\u00bf\u00a9',
  head: 'data/sprite/\u00c0\u00ce\u00b0\u00a3\u00c1\u00b7/\u00b8\u00d3\u00b8\u00ae\u00c5\u00eb/\u00bf\u00a9/1_\u00bf\u00a9',
});
let spritesPromise = null;
export function loadSprites(fetchImpl = globalThis.fetch) {
  spritesPromise ??= (async () => {
    const [{ default: SPR }, { default: ACT }] = await Promise.all([import('./vendor/rbl/Loaders/Sprite.js'), import('./vendor/rbl/Loaders/Action.js')]);
    const part = async (name) => {
      const [spr, act] = await Promise.all(['spr', 'act'].map(async (ext) => {
        const response = await fetchImpl(rblUrl(`${name}.${ext}`));
        if (!response.ok) throw new Error(`${name}.${ext} ${response.status}`);
        return response.arrayBuffer();
      }));
      return { spr: new SPR(spr), act: new ACT(act), frames: new Map() };
    };
    const [emotion, body, head] = await Promise.all([part(SPRITE_FILES.emotion), part(SPRITE_FILES.body), part(SPRITE_FILES.head)]);
    return { emotion, body, head };
  })();
  return spritesPromise;
}
// One animation's layers onto a 2D context with its origin at (x, y): Legacy EntityRender.renderLayer (:1066-1130) in 2D
// (Emoticons.js:283-305 draws the window the same way): frame index (+ the indexed count for RGBA), scale, mirror, alpha.
function drawAnimation(ctx, part, actionIndex, animIndex, x, y) {
  const actions = part.act.actions, action = actions[actionIndex % actions.length];
  const animation = action.animations[Math.max(0, Math.min(animIndex, action.animations.length - 1))];
  for (const layer of animation.layers) {
    if (layer.index < 0) continue;
    const index = layer.index + (layer.spr_type === 1 ? part.spr._indexed_count : 0);
    let image = part.frames.get(index);
    if (!image) part.frames.set(index, image = part.spr.getCanvasFromFrame(index));
    const width = image.width * layer.scale[0], height = image.height * layer.scale[1];
    ctx.save();
    ctx.translate(x + layer.pos[0], y + layer.pos[1]);
    if (layer.angle) ctx.rotate((layer.angle * Math.PI) / 180);
    if (layer.is_mirror) ctx.scale(-1, 1);
    ctx.globalAlpha = layer.color[3];
    ctx.drawImage(image, -width / 2, -height / 2, width, height);
    ctx.restore();
  }
  return animation.pos?.[0] ?? { x: 0, y: 0 };
}
// Emoticons.js:293-305: the window shows animations[floor(length / 5)] of the emote's action.
export function drawEmote(canvas, sprites, sprite, part = 1 / 5) { // part: how far into the emote (the greeting bar, odin-greet-bar.mjs, shows the middle)
  const ctx = canvas.getContext('2d'), animations = sprites.emotion.act.actions[sprite].animations;
  const at = Math.floor(animations.length * part), first = animations[at].layers[0]?.pos ?? [0, 0];
  ctx.imageSmoothingEnabled = false;
  drawAnimation(ctx, sprites.emotion, sprite, at, canvas.width / 2 - first[0], canvas.height / 2 - first[1]);
}
// Bubble length: frames x the action's delay (Action.js reads delay = float x 25 ms).
const emoteDurationMs = (sprites, sprite) => {
  const action = sprites.emotion.act.actions[sprite];
  return action ? action.animations.length * action.delay : 0;
};
// The figure in each action key: Legacy PC actions (Entity ACTION.IDLE 0, SIT 2; act index = action x 8 + direction),
// head drawn at body attach point - head attach point (EntityRender.js renderElement, :812-815).
export const MOTION_POSES = Object.freeze({
  sit: [{ action: 2, dir: 0, head: 0 }],
  stand: [{ action: 0, dir: 0, head: 0 }],
  doridori: [{ action: 0, dir: 0, head: 1 }, { action: 0, dir: 0, head: 2 }],
  bangbang: [{ action: 0, dir: 1, head: 0 }],
  bingbing: [{ action: 0, dir: 7, head: 0 }],
});
function drawFigure(canvas, sprites, poses) {
  const ctx = canvas.getContext('2d'), step = canvas.width / poses.length;
  ctx.imageSmoothingEnabled = false;
  poses.forEach((pose, i) => {
    const x = step * i + step / 2, y = canvas.height - 6, act = pose.action * 8 + pose.dir;
    const anchor = drawAnimation(ctx, sprites.body, act, 0, x, y);
    const headAnchor = sprites.head.act.actions[act % sprites.head.act.actions.length].animations[pose.head]?.pos?.[0] ?? { x: 0, y: 0 };
    drawAnimation(ctx, sprites.head, act, pose.head, x + anchor.x - headAnchor.x, y + anchor.y - headAnchor.y);
  });
}

const svg = (body) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
const ICONS = Object.freeze({
  recent: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  emo: svg('<path d="M12 4c4.8 0 8.5 3 8.5 6.8s-3.7 6.8-8.5 6.8c-.9 0-1.8-.1-2.6-.3L5 19.5l1-3.6C4.4 14.7 3.5 12.9 3.5 10.8 3.5 7 7.2 4 12 4z"/><path d="M12 8v3.5"/><circle cx="12" cy="14" r=".4"/>'),
  action: svg('<circle cx="12" cy="4.5" r="2.2"/><path d="M12 8v6l-3 7M12 14l3 7M6 11h12"/>'),
  text: svg('<circle cx="12" cy="12" r="9"/><path d="M8 14.5c1 1.4 2.4 2 4 2s3-.6 4-2"/><circle cx="9" cy="9.5" r=".6"/><circle cx="15" cy="9.5" r=".6"/>'),
});
const TAB_LABELS = Object.freeze({ recent: '常用', emo: 'RO 表情', action: '動作', text: '文字表情' });
const MOTION_LABELS = Object.freeze({ sit: '坐下', stand: '站起', doridori: '左右搖頭', bangbang: '順時針轉', bingbing: '逆時針轉' });
const TURN = Object.freeze({ bangbang: '<path d="M20 12a8 8 0 1 1-3-6.2"/><path d="M17 2v4h-4"/>', bingbing: '<path d="M4 12a8 8 0 1 0 3-6.2"/><path d="M7 2v4h4"/>' });

// host: { $, doc, win, api, errorText, randomUUID, state(), scope?(), follow(commandId, onReject, scope), storage, hunting(), fetch? }
export function mountChatPad(host) {
  const { $, doc } = host;
  const pad = $('#chatPad'), toggle = $('#emotionToggle'), input = $('#chatInput');
  if (!pad || !toggle) return null;
  const el = (tag, className, attrs = {}) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  };
  const tabRow = el('div', 'chat-pad-tabs', { role: 'tablist' }), body = el('div', 'chat-pad-body');
  const pages = {}, tabs = {};
  for (const tab of PAD_TABS) {
    const button = el('button', 'chat-pad-tab', { type: 'button', role: 'tab', 'aria-label': TAB_LABELS[tab], 'aria-selected': 'false' });
    button.dataset.padTab = tab;
    button.innerHTML = ICONS[tab];
    tabs[tab] = button;
    pages[tab] = el('div', `chat-pad-page chat-pad-${tab}`, { role: 'tabpanel', 'aria-label': TAB_LABELS[tab] });
  }
  const ring = el('div', 'chat-pad-cool', { role: 'progressbar', 'aria-label': '冷卻中', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' });
  ring.innerHTML = '<span><svg viewBox="0 0 52 52" aria-hidden="true"><circle class="bg" cx="26" cy="26" r="23"/><circle class="fg" cx="26" cy="26" r="23" pathLength="100"/></svg></span>';
  ring.hidden = true;
  tabRow.append(...PAD_TABS.map((tab) => tabs[tab]));
  body.append(...PAD_TABS.map((tab) => pages[tab]), ring);
  pad.replaceChildren(tabRow, body);
  // The old id stays the RO emote page (tests and readers know it).
  pages.emo.id = 'emotionPalette';
  pages.text.id = 'emojiPalette';

  const item = (key) => {
    const motion = key.startsWith('m:');
    const button = el('button', motion ? 'chat-pad-item is-motion' : 'chat-pad-item', { type: 'button' });
    button.dataset.padItem = key;
    if (motion) {
      const name = key.slice(2);
      button.setAttribute('aria-label', `動作 ${MOTION_LABELS[name]}`);
      const canvas = el('canvas', '', { 'aria-hidden': 'true' });
      canvas.width = 64 * MOTION_POSES[name].length; canvas.height = 112; // a whole standing figure (about 100px), drawn small by CSS
      button.append(canvas);
      if (TURN[name]) button.insertAdjacentHTML('beforeend', `<svg class="chat-pad-turn" viewBox="0 0 24 24" aria-hidden="true">${TURN[name]}</svg>`);
    } else {
      const emote = emotionById(key.slice(2));
      button.setAttribute('aria-label', `表情 /${emote.command}`);
      const canvas = el('canvas', '', { 'aria-hidden': 'true' });
      canvas.width = 40; canvas.height = 40;
      button.append(canvas);
    }
    return button;
  };
  pages.emo.append(...EMOTION_CATALOG.map((emote) => item(`e:${emote.id}`)));
  pages.action.append(...MOTIONS.map((motion) => item(`m:${motion}`)));
  pages.text.append(...emojiChoices().map((emoji) => {
    const button = el('button', 'chat-pad-emoji', { type: 'button', 'aria-label': `插入 ${emoji}` });
    button.dataset.emoji = emoji;
    button.textContent = emoji;
    return button;
  }));

  let current = 'emo', open = false, sprites = null, coolUntil = 0, coolTotal = 0, frame = null, sending = null;
  const readRecent = () => { try { return JSON.parse(host.storage?.getItem(RECENT_KEY) ?? '[]'); } catch { return []; } };
  const paint = (root) => {
    if (!sprites) return;
    for (const button of root.querySelectorAll('[data-pad-item]')) {
      const canvas = button.querySelector('canvas');
      if (!canvas || canvas.dataset.drawn) continue;
      canvas.dataset.drawn = '1';
      const key = button.dataset.padItem;
      try {
        if (key.startsWith('m:')) drawFigure(canvas, sprites, MOTION_POSES[key.slice(2)]);
        else drawEmote(canvas, sprites, emotionById(key.slice(2)).sprite);
      } catch { /* a sprite that does not decode leaves its key blank; the label still names it */ }
    }
  };
  const hunting = () => host.hunting?.() === true;
  function render() {
    const allowed = padTabs(hunting());
    if (!allowed.includes(current)) current = 'emo';
    for (const tab of PAD_TABS) {
      tabs[tab].hidden = !allowed.includes(tab);
      const on = tab === current;
      tabs[tab].classList.toggle('active', on);
      tabs[tab].setAttribute('aria-selected', String(on));
      pages[tab].hidden = !on;
    }
    pages.recent.replaceChildren(...recentShown(readRecent(), hunting()).map(item));
    refresh();
    paint(pad);
  }
  function refresh() {
    const { ready } = emoteReadiness(host.state());
    const cooling = Date.now() < coolUntil;
    for (const button of pad.querySelectorAll('[data-pad-item]')) {
      const off = !ready || cooling || Boolean(sending);
      button.disabled = off;
      button.setAttribute('aria-disabled', String(off));
    }
    pad.classList.toggle('cooling', cooling);
    return ready;
  }
  function tick() {
    const left = coolUntil - Date.now();
    if (left <= 0) { ring.hidden = true; frame = null; refresh(); return; }
    ring.hidden = false;
    const done = Math.round(100 * (1 - left / coolTotal));
    ring.setAttribute('aria-valuenow', String(done));
    ring.style.setProperty('--chat-pad-cool', String(done));
    // oxlint-disable-next-line typescript/no-implied-eval -- fn is a callback function, not a string
    frame = (host.win?.requestAnimationFrame ?? ((fn) => setTimeout(fn, 50)))(tick);
  }
  function cool(ms) {
    coolTotal = ms;
    coolUntil = Date.now() + ms;
    refresh();
    if (frame === null) tick();
  }
  function setOpen(next, { focusField = false } = {}) {
    open = next;
    pad.classList.toggle('hidden', !open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.classList.toggle('active', open);
    doc.body?.classList.toggle('chat-pad-open', open);
    if (open) {
      input?.blur?.(); // the pad takes the keyboard's place: the keyboard goes down, never both
      render();
      if (!sprites) void loadSprites(host.fetch).then((loaded) => { sprites = loaded; paint(pad); }).catch(() => {});
    } else if (focusField) input?.focus?.();
  }

  async function send(key) {
    // Re-check at tap time; any doubt fails closed and nothing is queued.
    if (sending || Date.now() < coolUntil || !refresh()) return;
    const motion = key.startsWith('m:');
    if (motion && hunting()) return;
    const emote = motion ? null : emotionById(key.slice(2));
    if (!motion && !emote) return;
    const scope = host.scope?.() ?? { isCurrent: () => true };
    if (!scope.isCurrent()) return;
    const token = {};
    sending = token;
    const commandId = host.randomUUID();
    const live = () => scope.isCurrent() && sending === token;
    const status = $('#chatStatus');
    try { host.storage?.setItem(RECENT_KEY, JSON.stringify(recentPush(readRecent(), key))); } catch { /* storage unavailable */ }
    cool(cooldownMs(motion || !sprites ? 0 : emoteDurationMs(sprites, emote.sprite)));
    // The observer exists before the POST, so a fast Native refusal is never lost (G8L-239 lifecycle rule).
    void host.follow(commandId, (code) => { if (scope.isCurrent() && status) status.textContent = emoteErrorText(code, host.errorText); }, scope);
    try {
      const accepted = await host.api('/api/social', {
        ...scope, command: true, method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(motion ? { action: 'emotion', motion: key.slice(2), commandId } : { action: 'emotion', emotionId: emote.id, commandId }),
      });
      if (!live()) return;
      if (accepted?.commandId !== commandId) throw Object.assign(new Error('CHAT_COMMAND_IDENTITY_CHANGED'), {acceptanceUnknown: true});
    } catch (error) {
      if (!live() || !status) return;
      status.textContent = commandAdmissionRefused(error) ? emoteErrorText(error.code ?? error.message, host.errorText) : '結果確認中';
    } finally {
      if (sending === token) sending = null;
      if (scope.isCurrent()) { refresh(); if (open) render(); }
    }
  }

  // A tap on the pad must not take focus (the keyboard stays down while the pad is up).
  const keepFocus = (event) => event.preventDefault();
  for (const type of ['pointerdown', 'mousedown']) pad.addEventListener(type, keepFocus);
  toggle.addEventListener('click', () => setOpen(!open, { focusField: true }));
  // Back to the keyboard: the field (LINE) or the key again.
  input?.addEventListener('focus', () => { if (open) setOpen(false); });
  pad.addEventListener('keydown', (event) => { if (event.key === 'Escape') { setOpen(false); toggle.focus(); } });
  pad.addEventListener('click', (event) => {
    const tab = event.target.closest?.('[data-pad-tab]');
    if (tab) { current = tab.dataset.padTab; render(); return; }
    const emoji = event.target.closest?.('[data-emoji]')?.dataset.emoji;
    if (emoji) {
      if (input && !input.disabled && insertEmoji(input, emoji) === null && $('#chatStatus')) $('#chatStatus').textContent = host.errorText('CHAT_MESSAGE_TOO_LONG');
      return;
    }
    const key = event.target.closest?.('[data-pad-item]')?.dataset.padItem;
    if (key) void send(key);
  });
  setOpen(false);
  return { refresh: () => { refresh(); if (open) render(); }, setOpen, send, isOpen: () => open, render };
}

// Browser boot: app.js (classic, deferred, earlier in document order) owns the chat state; this module only reads it.
// The pad follows its own command quietly (a confirmed emote shows on the character, never in the chat).
if (typeof document !== 'undefined' && document.getElementById('chatPad')) {
  const follow = async (commandId, onReject, scope) => {
    const charId = Number(lastState?.character?.charId);
    if (!Number.isSafeInteger(charId) || charId <= 0 || !globalThis.StateDelta?.followResult) return;
    const command = await globalThis.StateDelta.followResult(commandId, { ...scope, charId, deadlineMs: 15_000, isCurrent: scope.isCurrent });
    if (!scope.isCurrent()) return;
    if (globalThis.StateDelta.isNotDelivered(command, { commandId, charId })) return onReject('CHAT_NOT_CONNECTED');
    if (globalThis.StateDelta.commandOutcome(command) === 'REJECTED') onReject(command.reasonCode || 'MESSAGE_REJECTED_BY_NATIVE_POLICY');
  };
  globalThis.ChatEmotes = { textRefusal: (message) => chatTextRefusal(message) };
  globalThis.ChatEmotes.picker = mountChatPad({
    $, doc: document, win: window, api, errorText: chatErrorText, follow, storage: window.localStorage,
    scope: () => appCommandScope(Number(lastState?.character?.charId)),
    randomUUID: () => crypto.randomUUID(),
    hunting: () => isHunting(document.getElementById('status')?.textContent?.trim()),
    state: () => ({ capabilities: chatCapabilities, transportReady: chatTransportReady, prerequisites: chatPrerequisitesMet() }),
  });
  // The title-bar status changes between 掛機中 and the rest: the open pad re-checks its tabs.
  const status = document.getElementById('status');
  if (status && window.MutationObserver)
    new MutationObserver(() => { if (globalThis.ChatEmotes.picker?.isOpen()) globalThis.ChatEmotes.picker.render(); })
      .observe(status, { childList: true, characterData: true, subtree: true });
}
