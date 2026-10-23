// G8L-244 Player voice messages in the chat window: Native-confirmed voice
// feed, playback, report (檢舉) and the Web block list. app.js keeps recording
// and upload; this module only reads /api/social/voice-feed and the
// report/block routes, so it adds nothing to app.js. While the server reports
// the feature closed (VOICE_NATIVE_UNVERIFIED) it
// renders nothing until an explicit load or Native push.
import {stateFetch} from './state-write.mjs';
import {requestResponseJson} from './http-read.mjs';
const FEATURE_CLOSED = new Set(['VOICE_NATIVE_UNVERIFIED']);
const VOICE_ROWS_KEPT = 60;
const REPORT_REASONS = [
  ['harassment', '騷擾'],
  ['spam', '洗頻廣告'],
  ['inappropriate', '不當內容'],
  ['other', '其他'],
];

const rows = new Map();
let cursor = null, open = false, pendingVoiceId = null, active = false, inFlight = false, generation = 0;
let feedVersion = 0, suspended = false, blockRead = 0;
const writes = new WeakMap();

const $ = (selector) => document.querySelector(selector);
const status = (text) => {
  const node = $('#chatStatus');
  if (node) node.textContent = text;
};

async function request(url, options = {}) {
  const {response, data} = await requestResponseJson(stateFetch, url, {
    ...options, decode: response => response.json().catch(() => null),
  });
  if (!response.ok || !data || typeof data !== 'object') {
    const error = new Error(String(data?.error || '語音訊息操作失敗'));
    error.status = response.status;
    error.code = data?.code ?? null;
    throw error;
  }
  return data;
}
const post = (url, body) => request(url, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

async function writeOnce(node, kind, send, apply, retry = () => {}) {
  const prior = writes.get(node);
  const pending = prior?.generation === generation ? prior.pending : new Set();
  if (pending.has(kind)) return;
  pending.add(kind);
  writes.set(node, {generation, pending});
  const entryGeneration = generation;
  const current = () => entryGeneration === generation && !suspended && node.isConnected !== false;
  // An older list read must not undo a newer block/unblock action.
  blockRead++;
  try {
    const data = await send();
    if (current()) apply(data);
  } catch (error) {
    if (!current() || error.name === 'AbortError') return;
    if (error.status >= 400 && error.status < 500 && error.status !== 408) {
      pending.delete(kind);
      status(error.message);
      retry();
    } else status('結果未定，請勿重複送出。');
  }
}

function rowTime(row) {
  return Number(row.dataset.voiceAt) || Date.parse(row.querySelector('time')?.dateTime ?? '') || 0;
}
// Same rule as app.js applyChatFilter, read from the chat window state.
function rowHidden() {
  const visibility = document.querySelector('[data-chat-visibility="public"]');
  const tab = document.querySelector('#chatChannels [data-chat-channel].active')?.dataset.chatChannel ?? 'all';
  return (visibility ? !visibility.checked : false) || (tab !== 'all' && tab !== 'public');
}

function actionButton(text, handler) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'voice-action';
  button.textContent = text;
  button.onclick = handler;
  return button;
}

function voiceRow(event) {
  const row = document.createElement('div');
  row.className = 'chat-line voice public';
  row.dataset.chatChannel = 'public';
  row.dataset.voiceId = event.voiceId;
  row.dataset.voiceAt = String(event.at);
  row.dataset.voiceSender = event.sender;
  if (event.own) row.classList.add('own');
  const time = document.createElement('time');
  time.dateTime = new Date(event.at).toISOString();
  time.textContent = new Date(event.at).toLocaleTimeString('zh-TW', { hour12: false, hour: '2-digit', minute: '2-digit' });
  const badge = document.createElement('small');
  badge.className = 'chat-channel-badge';
  badge.textContent = '一般';
  const sender = document.createElement('b');
  sender.textContent = event.sender;
  const message = document.createElement('span');
  const audio = document.createElement('audio');
  audio.controls = true;
  audio.preload = 'none';
  audio.src = `/api/social/voice/${encodeURIComponent(event.voiceId)}`;
  audio.setAttribute('aria-label', `${event.sender}的語音訊息`);
  audio.onerror = () => { message.replaceChildren(document.createTextNode('語音訊息已過期')); };
  const duration = document.createElement('small');
  duration.textContent = `${Math.max(1, Math.round(Number(event.durationMs) / 1000))} 秒`;
  message.append(audio, duration);
  row.append(time, badge, sender, message);
  if (!event.own) {
    const actions = document.createElement('span');
    actions.className = 'voice-actions';
    actions.append(
      actionButton('檢舉', () => showReport(row, actions)),
      actionButton('封鎖', () => void blockSender(row)),
    );
    row.append(actions);
  }
  return row;
}

function showReport(row, actions) {
  const select = document.createElement('select');
  select.setAttribute('aria-label', '檢舉原因');
  const prompt = new Option('選擇原因', '');
  select.append(prompt, ...REPORT_REASONS.map(([value, label]) => new Option(label, value)));
  const restore = () => actions.replaceChildren(
    actionButton('檢舉', () => showReport(row, actions)),
    actionButton('封鎖', () => void blockSender(row)),
  );
  actions.replaceChildren(
    select,
    actionButton('送出', async () => {
      if (!select.value) return status('請選擇檢舉原因');
      await writeOnce(row, 'report',
        () => post(`/api/social/voice/${encodeURIComponent(row.dataset.voiceId)}/report`, { reason: select.value }),
        () => {
          actions.replaceChildren(Object.assign(document.createElement('small'), { textContent: '已檢舉' }));
          status('已送出檢舉，感謝回報');
        }, restore);
    }),
    actionButton('取消', restore),
  );
  select.focus();
}

async function blockSender(row) {
  const name = row.dataset.voiceSender;
  if (!window.confirm(`封鎖 ${name}？封鎖後不會再收到對方的語音訊息。`)) return;
  await writeOnce(row, 'block', () => post('/api/social/blocks', { voiceId: row.dataset.voiceId }), result => {
    for (const [voiceId, node] of rows)
      if (node.dataset.voiceSender === name && !node.classList.contains('own')) {
        node.remove();
        rows.delete(voiceId);
      }
    renderBlocks(result.blocks);
    status(`已封鎖 ${name}`);
  });
}

// Insert in time order among the chat rows. Rows app.js pruned (older than
// its oldest row) stay out; rows wiped by an app.js reset come back.
function place(row) {
  const feed = $('#chatFeed');
  if (!feed) return;
  const at = rowTime(row);
  const lines = [...feed.querySelectorAll('.chat-line')];
  if (!row.isConnected && lines.length && lines.length >= 120 && rowTime(lines[0]) > at) return;
  const next = lines.find((line) => line !== row && rowTime(line) > at);
  row.hidden = rowHidden();
  if (next) feed.insertBefore(row, next);
  else feed.append(row);
  if (!row.hidden) feed.querySelector('.chat-empty')?.remove();
}

function render(events, reset) {
  if (reset) {
    for (const node of rows.values()) node.remove();
    rows.clear();
  }
  const feed = $('#chatFeed');
  const nearBottom = feed ? feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40 : false;
  for (const event of events) {
    if (rows.has(event.voiceId)) continue;
    const row = voiceRow(event);
    rows.set(event.voiceId, row);
    place(row);
    if (event.own && event.voiceId === pendingVoiceId) {
      pendingVoiceId = null;
      status('遊戲伺服器已確認送出語音。');
    }
  }
  for (const row of rows.values()) if (!row.isConnected) place(row);
  while (rows.size > VOICE_ROWS_KEPT) {
    const [voiceId, node] = rows.entries().next().value;
    node.remove();
    rows.delete(voiceId);
  }
  if (events.length && feed && nearBottom) feed.scrollTop = feed.scrollHeight;
}

function renderBlocks(blocks = []) {
  const list = $('#voiceBlockList ul');
  if (!list) return;
  list.replaceChildren(...(blocks.length ? blocks.map(({ name }) => {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = name;
    item.append(label, actionButton('解除', async () => {
      await writeOnce(item, 'unblock', () => post('/api/social/blocks/remove', { name }), result => {
        renderBlocks(result.blocks);
        status(`已解除封鎖 ${name}`);
      });
    }));
    return item;
  }) : [Object.assign(document.createElement('li'), { className: 'voice-block-empty', textContent: '沒有封鎖的角色' })]));
}

function ensureBlockPanel() {
  let panel = $('#voiceBlockList');
  if (panel || !$('#chatFeed')) return panel;
  panel = document.createElement('details');
  panel.id = 'voiceBlockList';
  panel.className = 'voice-block-list';
  const summary = document.createElement('summary');
  summary.textContent = '語音封鎖名單';
  panel.append(summary, document.createElement('ul'));
  panel.ontoggle = async () => {
    if (!panel.open) return;
    const entryGeneration = generation, ticket = ++blockRead;
    const current = () => panel.open && !panel.hidden && !suspended && entryGeneration === generation && ticket === blockRead;
    try {
      const data = await request('/api/social/blocks');
      if (current()) renderBlocks(data.blocks);
    } catch (error) { if (current() && error.name !== 'AbortError') status(error.message); }
  };
  $('#chatFeed').before(panel);
  return panel;
}

function setOpen(next) {
  open = next;
  const panel = open ? ensureBlockPanel() : $('#voiceBlockList');
  if (panel) panel.hidden = !open;
  if (!open) render([], true);
}

async function poll() {
  if (suspended || inFlight || $('#game')?.classList.contains('hidden') !== false) return;
  active = true;
  if (document.hidden) return;
  inFlight = true;
  const entryGeneration = generation, version = feedVersion;
  try {
    const query = cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`;
    const data = await request(`/api/social/voice-feed${query}`);
    if (suspended || entryGeneration !== generation || version !== feedVersion || $('#game')?.classList.contains('hidden') !== false) return;
    const reason = data.capability?.reason ?? null;
    if (FEATURE_CLOSED.has(reason)) {
      setOpen(false);
      cursor = null;
    } else {
      if (!open) setOpen(true);
      cursor = data.cursor ?? null;
      render(Array.isArray(data.events) ? data.events : [], data.reset === true);
      const refused = (data.rejected ?? []).find((entry) => entry.voiceId === pendingVoiceId);
      if (refused) {
        pendingVoiceId = null;
        status(`伺服器拒絕：${refused.message}`);
      }
    }
  } catch (error) {
    if (suspended || entryGeneration !== generation || version !== feedVersion) return;
    // Logged out, no character or offline server: keep the closed state.
    if (error.status === 401 || error.status === 409) setOpen(false);
    cursor = null;
  } finally {
    if (entryGeneration === generation) inFlight = false;
  }
  // Only authenticated entry reads once; later results arrive by Native push.
}

function start() {
  // Game visibility is set by the existing authenticated entry/logout flow.
  // Load once on entry; this observer never schedules a periodic refresh.
  const game = $('#game');
  if (game) new MutationObserver(() => {
    if (game.classList.contains('hidden')) {
      generation++; inFlight = false;
      active = false; cursor = null; pendingVoiceId = null; setOpen(false);
    } else if (!active) void poll();
  }).observe(game, {attributes: true, attributeFilter: ['class']});
  window.addEventListener('native:voice', ({detail: data}) => {
    if (suspended || $('#game')?.classList.contains('hidden') !== false || !data || typeof data !== 'object') return;
    feedVersion++;
    if (FEATURE_CLOSED.has(data.capability?.reason)) { cursor = null; setOpen(false); return; }
    setOpen(true);
    cursor = data.cursor ?? cursor;
    render(Array.isArray(data.events) ? data.events : [], data.reset === true);
    const refused = data.rejected?.find(entry => entry.voiceId === pendingVoiceId);
    if (refused) { pendingVoiceId = null; status(`伺服器拒絕：${refused.message}`); }
  });
  const record = $('#voiceRecord');
  if (record)
    new MutationObserver(() => {
      pendingVoiceId = record.dataset.lastVoiceId || null;
      // Upload acceptance is not a feed result; await Native push.
    }).observe(record, { attributes: true, attributeFilter: ['data-last-voice-id'] });
  // Re-apply the channel filter to voice rows when the player changes it.
  $('#chatChannels')?.addEventListener('click', () => queueMicrotask(() => {
    for (const row of rows.values()) row.hidden = rowHidden();
  }));
  $('#chatChannelSettings')?.addEventListener('change', () => {
    for (const row of rows.values()) row.hidden = rowHidden();
  });
  window.addEventListener('pagehide', () => {
    suspended = true;
    generation++; inFlight = false; blockRead++;
    active = false; cursor = null; pendingVoiceId = null; setOpen(false);
  });
  // A bfcache resume can adopt new pushes, never replay a read from the old page.
  window.addEventListener('pageshow', () => { suspended = false; });
  void poll();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}
