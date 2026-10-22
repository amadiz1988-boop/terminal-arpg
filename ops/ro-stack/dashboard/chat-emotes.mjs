// G8L-239 emote picker in the chat compose row, split from app.js. The list is
// EMOTION_CATALOG (the ids Native social_emotion accepts). A tap queues one
// session-bound social_emotion command through POST /api/social and follows it
// like chat text: pending row -> Native REJECTED reason, or the confirmed
// emotion receipt in the feed replaces the row. Until the server reports the
// emotion capability in both directions the picker opens with a notice and
// queues nothing.
import { EMOTION_CATALOG, emotionById } from './emotion-contract.mjs';
import {commandAdmissionRefused} from './command-post.mjs';

const legacyBySource = new Map(EMOTION_CATALOG.map((entry) => [entry.source, entry]));
export const emoteErrorTexts = Object.freeze({
  CAPABILITY_NOT_NATIVE: '此功能尚未開放',
  EMOTION_NOT_ALLOWED: '此表情無法使用',
  // Native: basic_skill_check needs NV_BASIC Lv.2 (same text as the legacy plugin).
  EMOTION_SKILL_REQUIRED: '需要基本技能 Lv.2 才能使用表情',
  EMOTION_BLOCKED: '角色目前無法使用表情',
  EMOTION_RATE_LIMITED: '表情使用過快，請稍候再送',
  CHAT_NOT_CONNECTED: '對話尚未連線',
});
export function emoteErrorText(code, fallback = (value) => value) {
  return emoteErrorTexts[code] ?? fallback(code);
}
// Feed text for an emotion event: Native receipts carry emotionId; legacy rows
// carried the OpenKore source name in message.
export function emoteText(entry) {
  const emote = emotionById(entry?.emotionId) ?? legacyBySource.get(entry?.message);
  return emote ? `${emote.symbol} ${emote.label}` : String(entry?.message ?? '');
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

export function mountEmotePicker(host) {
  const { $, doc } = host;
  const palette = $('#emotionPalette'), toggle = $('#emotionToggle');
  const head = doc.createElement('div'), title = doc.createElement('strong'), close = doc.createElement('button');
  const notice = doc.createElement('p'), grid = doc.createElement('div');
  head.className = 'emote-head';
  title.textContent = 'RO 表情';
  close.type = 'button';
  close.className = 'emote-close';
  close.textContent = '×';
  close.setAttribute('aria-label', '關閉表情');
  notice.className = 'emote-notice';
  notice.setAttribute('role', 'status');
  grid.className = 'emote-grid';
  grid.append(...EMOTION_CATALOG.map((emote) => {
    const button = doc.createElement('button'), symbol = doc.createElement('span'), label = doc.createElement('small');
    button.type = 'button';
    button.dataset.emotionId = String(emote.id);
    button.title = `${emote.label}（${emote.et}）`;
    button.setAttribute('aria-label', emote.label);
    symbol.textContent = emote.symbol;
    label.textContent = emote.label;
    button.append(symbol, label);
    return button;
  }));
  head.append(title, close);
  palette.setAttribute('role', 'group');
  palette.setAttribute('aria-label', 'RO 表情');
  palette.replaceChildren(head, notice, grid);
  let sending = null;

  function refresh() {
    const { ready, code } = emoteReadiness(host.state());
    notice.textContent = ready ? '點選表情，角色會在遊戲中做出動作。' : emoteErrorText(code, host.errorText);
    notice.classList.toggle('closed', !ready);
    grid.querySelectorAll('[data-emotion-id]').forEach((button) => {
      button.disabled = !ready || Boolean(sending?.isCurrent());
      button.setAttribute('aria-disabled', String(!ready || Boolean(sending?.isCurrent())));
    });
    return ready;
  }
  function setOpen(open) {
    host.show(palette, open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.classList.toggle('active', open);
    if (open) refresh();
  }
  async function send(emote) {
    // Re-check at tap time; any doubt fails closed and nothing is queued.
    if (sending?.isCurrent()) return;
    sending = null;
    if (!refresh()) return;
    const scope = host.scope?.() ?? {isCurrent: () => true};
    if (!scope.isCurrent()) return;
    sending = scope;
    refresh();
    const commandId = host.randomUUID(), feed = $('#chatFeed');
    const pending = host.socialNode({ at: Date.now(), type: 'emotion pending', channel: 'public',
      sender: host.state().characterName, emotionId: emote.id, message: `${emote.symbol} ${emote.label}` });
    pending.dataset.commandId = commandId;
    host.pendingChatRows.set(commandId, pending);
    feed.querySelector('.chat-empty')?.remove();
    feed.append(pending);
    feed.scrollTop = feed.scrollHeight;
    const current = () => scope.isCurrent() && host.pendingChatRows.get(commandId) === pending;
    const failPending = (code) => {
      if (!current()) return;
      const text = emoteErrorText(code, host.errorText);
      pending.classList.remove('pending');
      pending.classList.add('error');
      pending.querySelector('span').textContent = `${emote.symbol} ${emote.label}（${text}）`;
      host.pendingChatRows.delete(commandId);
      $('#chatStatus').textContent = text;
    };
    $('#chatStatus').textContent = '表情傳送中';
    void host.trackChatCommand(commandId, failPending, scope);
    try {
      const accepted = await host.api('/api/social', {
        ...scope, command: true, method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'emotion', emotionId: emote.id, commandId }),
      });
      if (!current()) return;
      if (accepted?.commandId !== commandId) throw Object.assign(new Error('CHAT_COMMAND_IDENTITY_CHANGED'), {acceptanceUnknown: true});
      $('#chatStatus').textContent = '已送出表情，等待遊戲伺服器確認';
      setOpen(false);
    } catch (error) {
      if (!current()) return;
      if (commandAdmissionRefused(error)) failPending(error.code ?? error.message);
      else $('#chatStatus').textContent = '結果確認中';
    } finally {
      if (sending === scope) sending = null;
      if (scope.isCurrent() && !palette.classList.contains('hidden')) refresh();
    }
  }

  toggle.onclick = () => setOpen(palette.classList.contains('hidden'));
  close.onclick = () => {
    setOpen(false);
    toggle.focus();
  };
  palette.onkeydown = (event) => {
    if (event.key !== 'Escape') return;
    setOpen(false);
    toggle.focus();
  };
  grid.onclick = (event) => {
    const button = event.target.closest('[data-emotion-id]');
    const emote = button && emotionById(button.dataset.emotionId);
    if (emote) void send(emote);
  };
  return { refresh, setOpen, send };
}

// Browser boot: app.js (classic, deferred, earlier in document order) owns the
// chat state, the feed rows and the command tracker; this module only reads them.
if (typeof document !== 'undefined' && document.getElementById('emotionPalette')) {
  globalThis.ChatEmotes = { text: emoteText };
  globalThis.ChatEmotes.picker = mountEmotePicker({
    $, doc: document, show, api, socialNode, pendingChatRows, trackChatCommand, errorText: chatErrorText,
    scope: () => appCommandScope(Number(lastState?.character?.charId)),
    randomUUID: () => crypto.randomUUID(),
    state: () => ({ capabilities: chatCapabilities, transportReady: chatTransportReady,
      prerequisites: chatPrerequisitesMet(), characterName: currentCharacterName }),
  });
}
