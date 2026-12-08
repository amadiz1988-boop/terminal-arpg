// G8L-211 chat room P1 (Web; approved mock g211-chatroom-p0 shots/p1-mock-sheet-v2.png). The chat dock's 開聊天室 key opens
// roBrowserLegacy's ChatRoomCreate (UI/Components/ChatRoomCreate: title, limit 20/12/8/4/2, public / password); the room
// window is Legacy's ChatRoom (UI/Components/ChatRoom: title, count, members with the owner, the room's lines, close =
// leave, Engine/MapEngine/ChatRoom.js exitRoom). Everything shown is Native's: the character's chatroom field (full /
// delta, rAthena sd->chatID) opens and closes the window, and t:"social" room events (rAthena ZC_NOTIFY_CHAT /
// ZC_MEMBER_NEWENTRY / ZC_MEMBER_EXIT / ZC_ROLE_CHANGE / ZC_CHANGE_CHATROOM, Legacy ChatRoom.js onMemberJoin :170,
// onMemberLeave :196, onRoleChange :182, onRoomUpdate :222) fill it. Commands go out as /api/social action chatroom
// (chat-room-contract.mjs) or, for a line, the public chat a room member's client sends (rAthena CHAT_WOS in a room).
import { CHATROOM_LIMITS, CHATROOM_PASS_MAX_BYTES, CHATROOM_TITLE_MAX_BYTES, chatroomField, chatroomSound, chatroomTextRefusal,
  isChatroomEvent } from './chat-room-contract.mjs';

export const ROOM_LINES = 100; // the window keeps the latest lines (Legacy ChatRoom keeps its log in the DOM; bounded here)
const LINE_MAX_BYTES = 80; // the public chat rule (public-chat-contract.mjs PUBLIC_CHAT_MAX_BYTES)
// The Web's own refusals (chat-room-contract.mjs); Native's CHATROOM_* sentences are reason-text.json's.
// Wording from the original client (data/msgstringtable.txt, Legacy DB.getMessage): 13 請輸入聊天室的名稱.
const WEB_TEXT = Object.freeze({
  CHATROOM_TITLE_EMPTY: '請輸入聊天室的名稱',
  CHATROOM_TITLE_TOO_LONG: '聊天室名稱太長（最多 36 位元組，中文約 12 字）',
  CHATROOM_PASSWORD_TOO_LONG: '密碼太長（最多 8 位元組）',
  CHATROOM_TEXT_CONTROL_CHARACTER: '包含不允許的字元',
  CHATROOM_LIMIT_INVALID: '人數上限不正確',
  CHATROOM_REQUEST_INVALID: '聊天室資料不正確',
  CHATROOM_NOT_ALLOWED_HERE: '待機中、在可探索的城鎮打開奧丁之眼，才能開聊天室',
});
const ICON = Object.freeze({
  room: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>',
  lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  leave: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>',
  send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l16-8-6 16-2.5-6.5z"/></svg>',
  crown: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18h18l-1.5-10-5 4.5L12 5l-2.5 7.5-5-4.5z"/></svg>',
});
const bytes = (text) => new TextEncoder().encode(text).length;
const clock = (at) => new Date(at).toLocaleTimeString('zh-TW', { hour12: false, hour: '2-digit', minute: '2-digit' });

// host: { doc, game, api(path, init), randomUUID(), scope(), follow(commandId, scope) -> {outcome, code}, reasonText(code),
//   self() -> own character name, play('enter' | 'leave'), canCreate() -> bool, readBack(), status(text) }
export function mountChatRoom(host) {
  const { doc } = host;
  const game = host.game ?? doc.getElementById('game');
  const openKey = doc.getElementById('chatRoomOpen');
  if (!game || !openKey) return null;
  const el = (tag, className, attrs = {}) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  };
  const text = (code) => WEB_TEXT[code] ?? host.reasonText(code);

  // ---- the room window (mock p1-mock-*-room): title, count, leave, fold; members; lines; composer ----
  const sheet = el('section', 'chat-room glass-pane', { id: 'chatRoom', 'aria-label': '聊天室', hidden: '' });
  sheet.innerHTML = `<div class="chat-room-row"><div class="chat-room-title"><span class="chat-room-kind"></span><span class="t"></span><small></small></div>
<button type="button" class="chat-room-btn danger chat-room-leave" aria-label="離開聊天室">${ICON.leave}離開</button>
<button type="button" class="chat-room-round chat-room-fold" aria-label="收起聊天室">${ICON.down}</button></div>
<div class="chat-room-members" aria-label="成員"></div><div class="chat-room-feed" role="log" aria-live="polite"></div>
<form class="chat-room-compose"><input class="chat-room-input" type="text" enterkeyhint="send" autocomplete="off" aria-label="在聊天室說話" placeholder="在聊天室說話（只有房內看得到）">
<button type="submit" class="chat-room-round send" aria-label="送出">${ICON.send}</button></form><p class="chat-room-note" role="status" hidden></p>`;
  // Folded (mock p1-mock-*-stick / -immersive): a chip with the title and count; in full screen the latest two lines ride above it.
  const dock = el('div', 'chat-room-dock', { hidden: '' });
  dock.innerHTML = `<div class="chat-room-mini" aria-hidden="true"></div><button type="button" class="chat-room-chip" aria-label="展開聊天室"><span class="chat-room-kind"></span><span class="t"></span>${ICON.up}</button>`;
  // ChatRoomCreate (mock p1-mock-*-owner layout): title with its byte count, the original limits, public / password.
  const scrim = el('div', 'chat-room-scrim', { hidden: '' });
  scrim.innerHTML = `<form class="chat-room-dialog glass-pane" role="dialog" aria-modal="true" aria-label="開聊天室"><h3>開聊天室</h3>
<label class="chat-room-field"><span>標題</span><span class="box"><input name="title" type="text" autocomplete="off"><small class="count">0/36</small></span></label>
<div class="chat-room-field"><span>人數上限</span><div class="chat-room-seg" data-seg="limit">${[...CHATROOM_LIMITS].map((n) => `<button type="button" data-value="${n}" aria-pressed="${n === 20}">${n}</button>`).join('')}</div></div>
<div class="chat-room-field"><span>類型</span><div class="chat-room-seg" data-seg="type"><button type="button" data-value="public" aria-pressed="true">公開</button><button type="button" data-value="password" aria-pressed="false">${ICON.lock}密碼</button></div>
<span class="box chat-room-pass" hidden><input name="password" type="password" autocomplete="off" aria-label="密碼"><small class="count">0/8</small></span></div>
<p class="chat-room-err" role="alert"></p><div class="chat-room-actions"><button type="button" class="chat-room-btn chat-room-cancel">取消</button><button type="submit" class="chat-room-btn primary chat-room-ok">建立</button></div></form>`;
  game.append(sheet, dock, scrim);
  const $ = (root, selector) => root.querySelector(selector);
  const feed = $(sheet, '.chat-room-feed'), members = $(sheet, '.chat-room-members'), input = $(sheet, '.chat-room-input');
  const note = $(sheet, '.chat-room-note'), dialog = $(scrim, 'form'), err = $(scrim, '.chat-room-err');
  const titleInput = $(scrim, 'input[name=title]'), passInput = $(scrim, 'input[name=password]'), passBox = $(scrim, '.chat-room-pass');

  let room = null, expanded = true, joinedAt = 0, creating = null, leaving = null;
  let lines = [];
  const roster = new Map(); // name -> owner
  const seen = new Set(); // commandIds of own lines already shown (a feed reset reads them again)

  const say = (message) => { note.textContent = message; note.hidden = !message; };
  function line(entry) {
    lines.push(entry);
    if (entry.commandId) seen.add(entry.commandId);
    while (lines.length > ROOM_LINES) lines.shift();
  }
  function bubble(entry) {
    if (entry.kind === 'sys') { const row = el('div', 'chat-room-sys'); row.textContent = entry.message; return row; }
    const row = el('div', `chat-room-msg${entry.own ? ' me' : ''}${entry.pending ? ' pending' : ''}${entry.error ? ' error' : ''}`);
    const body = el('div', 'bub'), who = el('div', 'who'), time = el('time');
    time.dateTime = new Date(entry.at).toISOString();
    time.textContent = clock(entry.at);
    if (!entry.own) { const name = el('span'); name.textContent = entry.sender; who.append(name); }
    who.append(time);
    const message = el('span', 'msg');
    message.textContent = entry.error ? `${entry.message}（${entry.error}）` : entry.message;
    body.append(who, message);
    row.append(body);
    return row;
  }
  function render() {
    const inRoom = room !== null;
    doc.body.classList.toggle('in-chat-room', inRoom);
    doc.body.classList.toggle('chat-room-open', inRoom && expanded);
    sheet.hidden = !(inRoom && expanded);
    dock.hidden = !(inRoom && !expanded);
    openKey.setAttribute('aria-disabled', 'false');
    openKey.removeAttribute('title');
    if (!inRoom) return;
    for (const node of [sheet, dock]) {
      $(node, '.chat-room-kind').innerHTML = room.public ? ICON.room : ICON.lock;
      $(node, '.t').textContent = room.title;
    }
    $(dock, '.chat-room-chip .t').textContent = `${room.title}・${room.users}/${room.limit}`;
    $(sheet, '.chat-room-title small').textContent = `${room.users}/${room.limit}`;
    members.replaceChildren(...[...roster].map(([name, owner]) => {
      const chip = el('span', `chat-room-mem${owner ? ' owner' : ''}${name === host.self() ? ' me' : ''}`);
      if (owner) chip.innerHTML = ICON.crown;
      chip.append(doc.createTextNode(name === host.self() ? '我' : name));
      if (owner) chip.setAttribute('aria-label', `${name === host.self() ? '我' : name}（房主）`);
      return chip;
    }));
    const follow = feed.scrollTop + feed.clientHeight >= feed.scrollHeight - 5;
    feed.replaceChildren(...lines.map(bubble));
    if (follow) feed.scrollTop = feed.scrollHeight;
    $(dock, '.chat-room-mini').replaceChildren(...lines.filter((entry) => entry.kind === 'msg').slice(-2).map(bubble));
  }

  // Native's chatroom field ({chatId,title,limit,users,public,owner} | null). Absent: unchanged.
  function state(fields) {
    if (!fields || typeof fields !== 'object' || !Object.hasOwn(fields, 'chatroom')) return;
    const next = chatroomField(fields.chatroom);
    if (next && next.chatId !== room?.chatId) {
      // Entered (created or joined): Legacy ChatRoom.append, the window opens. Nothing older is replayed (no cold load).
      roster.clear();
      roster.set(host.self(), next.owner);
      lines = [];
      joinedAt = Date.now();
      expanded = true;
      line({ kind: 'sys', message: `你已${next.owner ? '開啟' : '加入'}「${next.title}」` });
      closeDialog();
    } else if (!next && room) {
      lines = [];
      roster.clear();
      say('');
      host.status?.('已離開聊天室');
    }
    if (next && next.owner) roster.set(host.self(), true);
    room = next;
    render();
  }

  // The room's own events: Native's room lines and member events, and own lines read back from their receipts.
  function apply(entry) {
    if (!room) return;
    if (entry.type === 'chat') {
      if (entry.commandId) {
        // The sender's own line (receipt scope chat_room): it replaces its pending bubble, or is new since this room opened.
        const pending = lines.find((row) => row.commandId === entry.commandId);
        if (pending) { pending.pending = false; pending.at = entry.at; seen.add(entry.commandId); return; }
        if (seen.has(entry.commandId) || !(entry.at >= joinedAt)) return;
        line({ kind: 'msg', own: true, sender: entry.sender, message: entry.message, at: entry.at, commandId: entry.commandId });
        return;
      }
      if (entry.chatId !== undefined && entry.chatId !== room.chatId) return;
      line({ kind: 'msg', own: false, sender: entry.sender, message: entry.message, at: entry.at });
      return;
    }
    if (entry.chatId !== room.chatId) return;
    const name = String(entry.name ?? '');
    if (Number.isSafeInteger(entry.users)) room.users = entry.users;
    if (entry.kind === 'enter') {
      roster.set(name, false);
      if (entry.self !== true) line({ kind: 'sys', message: `(${name}) 進入聊天室` }); // one's own entering is the opening line
    } else if (entry.kind === 'exit' || entry.kind === 'kick') {
      roster.delete(name);
      line({ kind: 'sys', message: entry.kind === 'kick' ? `(${name}) 被請出聊天室` : `(${name}) 離開聊天室` });
    } else if (entry.kind === 'owner') {
      // rAthena sends ZC_ROLE_CHANGE twice (old owner 1, new owner 0); Legacy keeps the owner one (Engine/MapEngine/ChatRoom.js:182-191).
      for (const key of roster.keys()) roster.set(key, false);
      roster.set(name, true);
      if (entry.self === true) room.owner = true;
    } else if (entry.kind === 'member') {
      if (roster.has(name)) roster.set(name, false);
      if (entry.self === true) room.owner = false;
    } else if (entry.kind === 'status') {
      Object.assign(room, { title: String(entry.title ?? room.title), limit: Number(entry.limit) || room.limit, public: entry.public !== false });
    }
    const sound = chatroomSound(entry);
    if (sound) host.play(sound);
  }
  // Called by the chat feed (app.js renderSocialDelta) with every social event; returns the ones that are not the room's.
  function take(events) {
    const rest = [];
    let touched = false;
    for (const entry of events ?? []) {
      if (!isChatroomEvent(entry)) { rest.push(entry); continue; }
      apply(entry);
      touched = true;
    }
    if (touched) render();
    return rest;
  }

  async function command(body, commandId = host.randomUUID()) {
    const scope = host.scope();
    // The observer exists before the POST, so a fast Native refusal is never lost (chat-emotes.mjs, G8L-239 rule).
    const result = host.follow(commandId, scope);
    try {
      const accepted = await host.api('/api/social', { ...scope, command: true, method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...body, commandId }) });
      if (accepted?.commandId !== commandId) return { outcome: 'UNCERTAIN' };
    } catch (error) {
      if (error?.acceptanceUnknown === true || !error?.status || error.status >= 500) return { outcome: 'UNCERTAIN' };
      return { outcome: 'REJECTED', code: error.code ?? error.message };
    }
    return result;
  }

  // ---- create (ChatRoomCreate) ----
  const pick = (seg) => $(scrim, `[data-seg=${seg}] [aria-pressed=true]`)?.dataset.value;
  function count() {
    $(scrim, 'label .count').textContent = `${bytes(titleInput.value.trim())}/${CHATROOM_TITLE_MAX_BYTES}`;
    $(passBox, '.count').textContent = `${bytes(passInput.value)}/${CHATROOM_PASS_MAX_BYTES}`;
  }
  function openDialog() {
    dialog.reset();
    for (const seg of ['limit', 'type']) for (const button of scrim.querySelectorAll(`[data-seg=${seg}] button`))
      button.setAttribute('aria-pressed', String(button.dataset.value === (seg === 'limit' ? '20' : 'public')));
    passBox.hidden = true;
    err.textContent = '';
    count();
    scrim.hidden = false;
    titleInput.focus();
  }
  function closeDialog() { scrim.hidden = true; creating = null; $(scrim, '.chat-room-ok').disabled = false; }
  scrim.addEventListener('click', (event) => {
    const option = event.target.closest?.('[data-seg] button');
    if (option) {
      for (const button of option.parentElement.children) button.setAttribute('aria-pressed', String(button === option));
      if (option.parentElement.dataset.seg === 'type') { passBox.hidden = option.dataset.value !== 'password'; if (!passBox.hidden) passInput.focus(); }
      return;
    }
    if (event.target === scrim || event.target.closest?.('.chat-room-cancel')) closeDialog();
  });
  scrim.addEventListener('keydown', (event) => { if (event.key === 'Escape') { closeDialog(); openKey.focus(); } });
  scrim.addEventListener('input', count);
  dialog.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (creating) return;
    const title = titleInput.value.trim(), isPublic = pick('type') !== 'password', password = isPublic ? '' : passInput.value;
    const refusal = chatroomTextRefusal(title, CHATROOM_TITLE_MAX_BYTES, false) ?? chatroomTextRefusal(password, CHATROOM_PASS_MAX_BYTES, true);
    if (refusal) { err.textContent = text(refusal); return; }
    const token = creating = {};
    $(scrim, '.chat-room-ok').disabled = true;
    err.textContent = '';
    const result = await command({ action: 'chatroom', op: 'create', title, limit: Number(pick('limit')), public: isPublic, ...(password ? { password } : {}) });
    if (creating !== token) return; // the room field arrived first and closed the dialog, or it was cancelled
    $(scrim, '.chat-room-ok').disabled = false;
    creating = null;
    if (result.outcome === 'CONFIRMED') closeDialog(); // the chatroom field opens the window
    else err.textContent = result.outcome === 'REJECTED' ? text(result.code) : '結果確認中';
  });

  // ---- the key, the window's buttons, the composer ----
  openKey.addEventListener('click', () => {
    if (room) { expanded = true; render(); input.focus(); return; }
    if (!host.canCreate()) { host.status?.(text('CHATROOM_NOT_ALLOWED_HERE')); return; }
    openDialog();
  });
  $(sheet, '.chat-room-fold').addEventListener('click', () => { expanded = false; render(); $(dock, '.chat-room-chip').focus(); });
  $(dock, '.chat-room-chip').addEventListener('click', () => { expanded = true; render(); });
  $(sheet, '.chat-room-leave').addEventListener('click', async () => {
    if (!room || leaving) return;
    const token = leaving = {};
    say('');
    const result = await command({ action: 'chatroom', op: 'leave' });
    if (leaving === token) leaving = null;
    if (result.outcome === 'REJECTED') say(text(result.code));
  });
  $(sheet, '.chat-room-compose').addEventListener('submit', async (event) => {
    event.preventDefault();
    const message = input.value.trim();
    if (!room || !message) return;
    const refusal = globalThis.ChatEmotes?.textRefusal?.(message) ?? (bytes(message) > LINE_MAX_BYTES ? 'CHAT_MESSAGE_TOO_LONG' : null);
    if (refusal) { say(text(refusal)); return; }
    input.value = '';
    say('');
    const commandId = host.randomUUID();
    const entry = { kind: 'msg', own: true, pending: true, sender: host.self(), message, at: Date.now(), commandId };
    line(entry);
    render();
    const outcome = await command({ action: 'chat', channel: 'public', message }, commandId);
    if (outcome.outcome === 'REJECTED') { entry.pending = false; entry.error = text(outcome.code); render(); }
    else if (outcome.outcome === 'CONFIRMED') host.readBack(); // the line comes back once from the feed (app.js loadSocialOnce)
  });

  // A phone keyboard covers the bottom: lift the window by what the visual viewport lost (chat-dock.mjs followKeyboard).
  const view = doc.defaultView?.visualViewport;
  const lift = () => {
    const win = doc.defaultView;
    const lost = Math.max(0, win.innerHeight - (view?.height ?? win.innerHeight) - (view?.offsetTop ?? 0));
    sheet.style.setProperty('--chat-room-kb', `${lost > 120 ? lost : 0}px`);
  };
  view?.addEventListener('resize', lift);
  lift();
  render();
  return { state, take, isOpen: () => room !== null && expanded,
    diagnostics: () => ({ room: room && { ...room }, expanded, members: [...roster], lines: lines.map((row) => ({ ...row })) }) };
}

// Browser boot: app.js (classic, deferred, earlier in document order) owns the session; this module reads it as chat-emotes.mjs does.
if (typeof document !== 'undefined' && document.getElementById('chatRoomOpen')) {
  const charId = () => Number(lastState?.character?.charId);
  globalThis.ChatRoom = mountChatRoom({
    doc: document, api, randomUUID: () => crypto.randomUUID(),
    scope: () => appCommandScope(charId()),
    follow: async (commandId, scope) => {
      const id = charId();
      if (!Number.isSafeInteger(id) || id <= 0 || !globalThis.StateDelta?.followResult) return { outcome: 'UNCERTAIN' };
      const command = await globalThis.StateDelta.followResult(commandId, { ...scope, charId: id, deadlineMs: 15_000, isCurrent: scope.isCurrent });
      if (globalThis.StateDelta.isNotDelivered(command, { commandId, charId: id })) return { outcome: 'REJECTED', code: 'CHAT_NOT_CONNECTED' };
      return { outcome: globalThis.StateDelta.commandOutcome(command), code: command?.reasonCode };
    },
    reasonText: (code) => globalThis.StateDelta?.knownReasonText?.(code) ?? chatErrorText(code),
    self: () => currentCharacterName,
    // Volume follows the game's sound setting (app.js playCombatSound: audioPrefs sound on, not muted, sound volume).
    play: (kind) => globalThis.playCombatSound?.(kind === 'enter' ? 'uiOriginalButton' : 'uiChatLeave'),
    canCreate: () => globalThis.roOdinSight?.exploreAllowed?.() === true, // Native's explore.allowed (standby, eye open, explore map)
    readBack: () => { void loadSocialOnce(); },
    status: (message) => { const node = document.getElementById('chatStatus'); if (node) node.textContent = message; },
  });
}
