// G8L-252: chat channel definitions, filter and send-readiness controls, split from app.js.
// Classic script loaded before app.js; the functions read app.js chat state when called.
// Listed in scripts/lib/player-page-source.mjs; G8L-211 M8 appended app.js declarations (social delta) at the end, verbatim.
const chatChannelDefs = Object.freeze({
  all: { label: '全部訊息' },
  global: { label: '全服頻道', capability: 'globalText' }, // G8L-211 chat p2 (user 12/06): right after 全部
  public: { label: '一般頻道', capability: 'publicText' },
  private: { label: '密語頻道', capability: 'privateText', target: true },
  party: { label: '隊伍頻道', capability: 'partyText' },
  guild: { label: '公會頻道', capability: 'guildText' },
  clan: { label: '家族頻道' },
  battleground: { label: '戰場頻道' },
  map: { label: '地圖頻道' },
  trade: { label: '交易頻道' },
  support: { label: '支援頻道' },
  ally: { label: '同盟頻道' },
  system: { label: '系統訊息', readonly: true },
});
const chatChannelBadges = Object.freeze({
  public: '一般',
  private: '密語',
  party: '隊伍',
  guild: '公會',
  clan: '家族',
  battleground: '戰場',
  map: '地圖',
  global: '全服',
  trade: '交易',
  support: '支援',
  ally: '同盟',
  system: '系統',
});
const defaultVisibleChatChannels = Object.freeze([
  'all',
  'public',
  'private',
  'party',
  'guild',
  'global', // G8L-239: server-wide text is shown by default.
  'system',
]);
function applyChatFilter() {
  const feed = $('#chatFeed');
  feed.querySelectorAll('.chat-line').forEach((row) => {
    row.hidden =
      !visibleChatChannels.has(row.dataset.chatChannel) ||
      (currentChatChannel !== 'all' &&
        row.dataset.chatChannel !== currentChatChannel);
  });
  const visible = [...feed.querySelectorAll('.chat-line')].some(
    (row) => !row.hidden,
  );
  feed.querySelector('.chat-empty')?.remove();
  if (!visible) {
    const empty = document.createElement('p');
    empty.className = 'chat-empty';
    empty.textContent = `${chatChannelDefs[currentChatChannel].label}尚無訊息`;
    feed.append(empty);
  }
}
function selectChatChannel(channel) {
  const definition = chatChannelDefs[channel];
  if (!definition) return;
  currentChatChannel = channel;
  $('#chatChannel').textContent = `檢視：${definition.label}`;
  document
    .querySelectorAll('#chatChannels [data-chat-channel]')
    .forEach((button) => {
    const selected = button.dataset.chatChannel === channel;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-selected', String(selected));
    });
  applyChatFilter();
}
function chatPrerequisitesMet() {
  return (
    authenticated === true &&
    Boolean(currentCharacterName) &&
    !$('#game').classList.contains('hidden')
  );
}
function chatChannelHint(channel) {
  return channel === 'public'
    ? '一般文字會送給附近玩家。'
    : channel === 'party' ? '隊伍文字只送給同隊成員。'
    : channel === 'private' ? '密語只送給指定的線上角色。'
    : channel === 'global' ? '全服文字會送給所有在線玩家。'
    : channel === 'guild' ? '公會文字只送給在線的公會成員。' : '文字會送到選定的頻道。';
}
// G8L-71 / G8L-239 / G8L-240 / G8L-241 / G8L-251: the server reports each direction. Public, party,
// whisper, global and guild text send through Native PA commands and are read back from Native-confirmed
// receipts; other channels, emotion and voice stay closed until the same proof.
function chatCapabilityReady(channel = currentChatSendChannel) {
  const text = chatCapabilities?.[chatChannelDefs[channel]?.capability];
  return text?.outbound === true && text?.inbound === true;
}
// G8L-238: sendable channels without a capability key are labelled 尚未開放.
function chatChannelUnwired(channel, definition = chatChannelDefs[channel]) {
  return Boolean(definition) && channel !== 'all' && !definition.readonly && !definition.capability;
}
const chatErrorTexts = {
  CHAT_MESSAGE_TOO_LONG: '訊息太長，請縮短後再送（中文約 26 字）',
  CHAT_MESSAGE_EMPTY: '訊息內容不得為空白',
  CHAT_MESSAGE_CONTROL_CHARACTER: '訊息包含不允許的字元',
  CHAT_COMMAND_PREFIX_FORBIDDEN: '聊天訊息不接受指令字首',
  CHAT_CHARACTER_OFFLINE: '角色目前不在線上，暫時無法發言',
  CHAT_ACTOR_UNAVAILABLE: '角色狀態無法確認，暫時無法發言',
  CHAT_REVISION_UNAVAILABLE: '角色狀態無法確認，暫時無法發言',
  CAPABILITY_NOT_NATIVE: '此頻道尚未開放',
  LEGACY_OPENKORE_MIGRATION_REQUIRED: '此角色尚未切換到伺服器代理，暫時無法發言',
  MESSAGE_REJECTED_BY_NATIVE_POLICY: '遊戲伺服器拒絕此訊息',
  CHAT_MUTED_BY_NATIVE_POLICY: '角色目前被禁言，暫時無法發言',
  PARTY_MEMBERSHIP_OR_NATIVE_REJECT: '尚未加入隊伍，或遊戲伺服器拒絕此訊息',
  GUILD_MEMBERSHIP_REQUIRED: '尚未加入公會，無法使用公會頻道', GUILD_DATA_UNAVAILABLE: '公會資料尚未載入，請稍後再送', GUILD_NATIVE_REJECT: '遊戲伺服器拒絕此公會訊息',
  CHAT_TARGET_REQUIRED: '請先輸入密語對象', CHAT_TARGET_INVALID: '密語對象名稱不正確', TARGET_REJECTED_BY_NATIVE_POLICY: '密語對象名稱不正確',
  WHISPER_TARGET_OFFLINE: '對方不在線上或角色不存在', WHISPER_BLOCKED: '對方已拒收你的密語', WHISPER_SENDER_MUTED: '你目前被禁言，無法密語', WHISPER_RATE_LIMITED: '密語發送過快，請稍後再送',
  stale_revision: '角色狀態剛更新，請再送一次', STALE_REVISION: '角色狀態剛更新，請再送一次',
};
function chatErrorText(code) {
  return chatErrorTexts[code] ?? globalThis.ReasonText?.known(code, 'chat') ?? (typeof code === 'string' && /[\u4e00-\u9fff]/u.test(code) ? code : '訊息未送出');
}
// Single owner of the chat control state. Ready only while the session, the
// character context, the inbound feed and the outbound capability for the
// selected channel are all proven; everything else fails closed.
function applyChatReadiness(ready, status = null, preserveFeedback = false) {
  const wasReady = chatReady, previousStatus = $('#chatStatus').textContent;
  chatTransportReady = ready === true;
  if (!chatTransportReady) chatCapabilities = null;
  chatReady = chatTransportReady && chatPrerequisitesMet() && chatCapabilityReady();
  const disabled = !chatReady;
  $('#chatInput').disabled = disabled;
  $('#chatSend').disabled = disabled;
  // G8L-239: emotes are area-scoped, not tied to the selected text channel; the
  // picker (chat-emotes.mjs) opens whenever chat is connected and shows 尚未開放
  // until the server reports the emotion capability.
  $('#emotionToggle').disabled = !chatTransportReady || !chatPrerequisitesMet();
  $('#voiceRecord').disabled = disabled || chatCapabilities?.voice !== true;
  // The RO emote row is always shown in the dock (chat-emotes.mjs); its buttons follow the same readiness.
  globalThis.ChatEmotes?.picker?.refresh?.();
  if (status !== null) $('#chatStatus').textContent = status;
  else if (chatReady) $('#chatStatus').textContent = chatChannelHint(currentChatSendChannel);
  else if (chatTransportReady && chatPrerequisitesMet())
    $('#chatStatus').textContent = chatChannelUnwired(currentChatSendChannel)
      ? '此頻道尚未開放，請改用一般頻道'
      : chatErrorText(chatCapabilities?.[chatChannelDefs[currentChatSendChannel].capability]?.reason);
  if (preserveFeedback && wasReady && chatReady) $('#chatStatus').textContent = previousStatus;
}
function selectChatSendChannel(channel) {
  const definition = chatChannelDefs[channel];
  if (!definition || channel === 'all' || definition.readonly) return;
  currentChatSendChannel = channel;
  $('#chatSendChannel').value = channel;
  // G8L-211 chat p1: the compose chip shows the short name, the dock title the full option text.
  const chip = $('#chatSendShort'), title = $('#chatTitleChannel');
  if (chip) chip.textContent = chatChannelBadges[channel];
  if (title) title.textContent = $('#chatSendChannel').selectedOptions?.[0]?.textContent.trim() ?? definition.label;
  show($('#chatRecipientRow'), Boolean(definition.target));
  const input = $('#chatInput');
  applyChatReadiness(chatTransportReady);
  input.placeholder = chatChannelUnwired(channel)
    ? '此頻道尚未開放'
    : definition.target
    ? '輸入密語內容'
    : `輸入${definition.label}訊息`;
  if (chatReady) $('#chatStatus').textContent = chatChannelHint(channel);
  input.focus();
}
function renderChatChannelSettings() {
  const panel = $('#chatChannelSettings');
  panel.replaceChildren(
    ...Object.entries(chatChannelDefs).map(([channel, definition]) => {
      const label = document.createElement('label'),
        input = document.createElement('input'),
        text = document.createElement('span');
      input.type = 'checkbox';
      input.checked = visibleChatChannels.has(channel);
      input.dataset.chatVisibility = channel;
      input.setAttribute('aria-label', `顯示${definition.label}`);
      text.textContent = definition.label.replace('頻道', '');
      label.append(input, text);
      return label;
    }),
  );
  document
    .querySelectorAll('#chatChannels [data-chat-channel]')
    .forEach((button) => {
      button.hidden = !visibleChatChannels.has(button.dataset.chatChannel);
    });
  applyChatFilter();
}

function pendingChatKey(channel, target, message) {
  return `${channel}\u0000${target || ''}\u0000${message}`;
}
function renderSocialDelta(events, reset = false) {
  const feed = $('#chatFeed');
  // G8L-211 chat room P1: room lines and room events belong to the room window (chat-room.mjs), never this feed (rAthena AREA_CHAT_WOC).
  events = globalThis.ChatRoom ? globalThis.ChatRoom.take(events) : events.filter((entry) => entry?.type !== 'chatroom' && entry?.channel !== 'chatroom');
  const globalIds = new Set(reset ? [] : socialEvents
    .filter((entry) => entry.channel === 'global' && entry.commandId)
    .map((entry) => entry.commandId));
  events = events.filter((entry) => {
    if (isInternalChatEvent(entry)) return false;
    if (entry.channel !== 'global' || !entry.commandId) return true;
    if (globalIds.has(entry.commandId)) return false;
    globalIds.add(entry.commandId);
    return true;
  });
  // roBrowserLegacy ChatBox.js:1390,1417-1419,1446-1455: follow new lines only if the reader was already at the bottom
  // (5px tolerance, or nothing to scroll yet); someone reading older lines is not pulled down.
  const wasAtBottom = reset || feed.scrollTop + feed.clientHeight >= feed.scrollHeight - 5;
  if (reset) {
    feed.replaceChildren();
    socialEvents = [];
    pendingChatRows.clear();
  }
  if (events.length) feed.querySelector('.chat-empty')?.remove();
  for (const entry of events) {
    socialEvents.push(entry);
    // G8L-71: the authoritative event replaces the sender's pending row by
    // the exact command identity; a matching local text alone is not proof.
    const pendingById = entry.commandId ? pendingChatRows.get(entry.commandId) : null;
    if (pendingById) {
      pendingById.remove();
      pendingChatRows.delete(entry.commandId);
    } else if (!entry.commandId && entry.sender === currentCharacterName) {
      const key = pendingChatKey(
        entry.channel || 'public',
        entry.target,
        entry.message,
      );
      const pending = pendingChatRows.get(key);
      if (pending) {
        pending.remove();
        pendingChatRows.delete(key);
      }
    }
    const node = socialNode(entry);
    if (entry.commandId) node.dataset.commandId = entry.commandId;
    feed.append(node);
    if (entry.own === true ||
        (entry.channel === 'global' && entry.senderCharId === Number(lastState?.character?.charId)) ||
        (!entry.commandId && entry.sender === currentCharacterName))
      $('#chatStatus').textContent =
        entry.type === 'error'
          ? `伺服器拒絕：${entry.message}`
          : '遊戲伺服器已確認送出。';
  }
  while (socialEvents.length > 300) socialEvents.shift();
  while (feed.childElementCount > 120) feed.firstElementChild.remove();
  applyChatFilter();
  if (events.length && wasAtBottom) feed.scrollTop = feed.scrollHeight;
}
// G8L-211: the chat feed is read ONLY on a user action (entering the game, a resubscribe / reconnect, opening the chat tab, the
// result of the player's own send). Nothing re-reads it on a timer; incoming messages of other players need the Native chat push
// (#55: public/party/guild/whisper/global/system/emotion events with a cursor).
async function loadSocialOnce() {
  if (stateStreamSession?.isTaken()) return;
  const interest = currentWebInterest();
  if (!authenticated || interest === ObservationInterest.NO_WEB) {
    applyChatReadiness(false, '對話尚未連線');
    return;
  }
  if (socialLoadActive?.isCurrent?.()) return;
  const scope = captureClassicAccountScope();
  const current = () => socialLoadActive === scope && scope.isCurrent();
  socialLoadActive = scope;
  const pushesAtStart = globalThis.socialCapabilityPushes;
  const globalAtStart = new Set(socialEvents.filter((entry) => entry.channel === 'global'));
  try {
    const query = socialCursor === null ? '' : `?cursor=${socialCursor}`,
      data = await api(`/api/social${query}`, {...scope, isCurrent: current});
    if (!current()) return;
    socialCursor = data.cursor;
    const liveDuringReset = data.reset
      ? socialEvents.filter((entry) => entry.channel === 'global' && !globalAtStart.has(entry))
      : [];
    renderSocialDelta([...data.events, ...liveDuringReset], data.reset);
    // A push accepted during this request is newer than its HTTP capability snapshot.
    if (globalThis.socialCapabilityPushes !== pushesAtStart) return;
    // Outbound capability can change while the inbound feed stays readable (for example, the character goes offline).
    const previousReady = chatReady, previousStatus = $('#chatStatus').textContent;
    chatCapabilities = data.capabilities ?? null; globalThis.applyStory?.();
    applyChatReadiness(true);
    // Keep send/receipt feedback while readiness is unchanged.
    if (previousReady && chatReady) $('#chatStatus').textContent = previousStatus;
  } catch (error) {
    if (!current() || globalThis.socialCapabilityPushes !== pushesAtStart) return;
    applyChatReadiness(
      false,
      /登入/.test(error.message) ? '請重新登入後使用對話' : '對話暫時無法讀取',
    );
  } finally {
    if (socialLoadActive === scope) socialLoadActive = false;
  }
}
async function loadGlobalChatOnReconnect(stream) {
  const scope = captureClassicAccountScope();
  const current = () => stateStream === stream && !stateStreamSession?.isTaken() && scope.isCurrent();
  if (!current()) return;
  try {
    const data = await api('/api/social?scope=global', {...scope, isCurrent: current});
    if (current()) renderSocialDelta(data.events.filter((entry) => entry.channel === 'global'));
  } catch (error) {
    if (current()) console.error('Global chat reconnect read failed', error);
  }
}
function parseFld2(bytes) {
  if (bytes.byteLength < 4) throw new Error('地圖檔標頭不完整');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    width = view.getUint16(0, true),
    height = view.getUint16(2, true);
  if (!width || !height || bytes.byteLength !== width * height + 4)
    throw new Error('地圖尺寸不符');
  return { width, height, cells: bytes.slice(4) };
}
