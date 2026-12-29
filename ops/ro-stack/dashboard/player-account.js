// G8L-211 M14: Discord and Google link, character create/select/release, character reset, moved verbatim from app.js (declarations only).
// Classic script loaded right before app.js and listed before it in scripts/lib/player-page-source.mjs; every top-level
// statement (wiring, timers, boot) stays in app.js, so nothing runs in a new order. Functions read app.js state when called.
const discordMessages = {
  linked: 'Discord 已綁定。',
  logged_in: 'Discord 登入成功。',
  discord_oauth_cancelled: '已取消 Discord 授權。',
  login_required: '請先登入 Ghost Island，再綁定 Discord。',
  discord_oauth_not_configured: 'Discord 登入尚未設定。',
  discord_oauth_state_invalid: '驗證已失效或已使用，請重新開始。',
  discord_account_not_linked: '此 Discord 尚未綁定，請先用原帳號完成綁定。',
  discord_identity_already_linked: '此 Discord 已綁定其他 Ghost Island 帳號。',
  discord_link_session_required: '請以原帳號重新登入，再開始綁定。',
  discord_unlink_requires_alternative_login: '請先綁定另一種登入方式，再解除 Discord 綁定。',
  registered: '帳號已建立，歡迎來到鬼島。',
  reauthenticated: '身分驗證完成。',
  discord_reauth_identity_mismatch: '請使用此帳號已綁定的 Discord 驗證身分。',
  discord_registration_unavailable: '目前無法建立新帳號，請稍後再試。',
};
function discordReturnNotice() {
  const value = new URLSearchParams(location.search).get('discord');
  if (!value) return null;
  history.replaceState({}, document.title, location.pathname);
  return discordMessages[value] ?? 'Discord 驗證未完成。';
}

// Google sign-in (CI-824 2026-10-02). New players register only through Google
// or Discord; password login stays for existing accounts.
function syncGoogleUi(google) {
  const state = google ?? {};
  const login = $('#googleLoginButton');
  const link = $('#googleLinkButton');
  const unlink = $('#googleUnlinkButton');
  const summary = $('#googleIdentitySummary');
  if (login) {
    login.disabled = !state.configured;
    login.title = state.configured ? '' : 'Google 登入尚未設定';
  }
  if (link) {
    link.disabled = !state.configured || !state.managementAllowed;
    link.classList.toggle('hidden', Boolean(state.linked));
  }
  if (unlink) {
    unlink.disabled = !state.managementAllowed;
    unlink.classList.toggle('hidden', !state.linked);
  }
  if (summary) {
    summary.replaceChildren();
    if (state.identity) {
      if (state.identity.avatarUrl) {
        const image = document.createElement('img');
        image.src = state.identity.avatarUrl;
        image.alt = '';
        image.width = 32;
        image.height = 32;
        image.referrerPolicy = 'no-referrer';
        image.className = 'discord-avatar';
        summary.append(image);
      }
      const label = document.createElement('span');
      label.textContent = state.identity.displayName + ' · 已綁定';
      summary.append(label);
    } else {
      summary.textContent = state.configured ? '未綁定' : 'Google 登入尚未設定';
    }
  }
}
const googleMessages = {
  linked: 'Google 已綁定。',
  logged_in: 'Google 登入成功。',
  registered: '帳號已建立，歡迎來到鬼島。',
  reauthenticated: '身分驗證完成。',
  google_oauth_cancelled: '已取消 Google 授權。',
  google_oauth_not_configured: 'Google 登入尚未設定。',
  google_oauth_state_invalid: '驗證已失效或已使用，請重新開始。',
  google_identity_already_linked: '此 Google 帳號已綁定其他 Ghost Island 帳號。',
  google_link_session_required: '請重新登入，再開始綁定。',
  google_reauth_identity_mismatch: '請使用此帳號已綁定的 Google 帳號驗證身分。',
  google_registration_unavailable: '目前無法建立新帳號，請稍後再試。',
  google_unlink_requires_alternative_login: '請先綁定另一種登入方式，再解除 Google 綁定。',
};
const releaseReauthPendingKey = 'ghost-island.release-reauth-pending.v1';
let releaseReauthVerified = false;
let disconnectedReturn = false;
function oauthReturnNotice() {
  const params = new URLSearchParams(location.search);
  if (params.get('disconnected') === '1') {
    // Sent here by the connection lock after 30 s without a full: drop the marker so a reload is clean. enter() then always shows
    // the login page (no auto-entry, no character select); pressing the button re-enters on a still-valid session.
    history.replaceState({}, document.title, location.pathname);
    disconnectedReturn = true;
    return null;
  }
  const google = params.get('google');
  const discord = params.get('discord');
  if (!google && !discord) return null;
  if (google === 'reauthenticated' || discord === 'reauthenticated') releaseReauthVerified = true;
  else sessionStorage.removeItem(releaseReauthPendingKey);
  if (google) {
    history.replaceState({}, document.title, location.pathname);
    return googleMessages[google] ?? 'Google 驗證未完成。';
  }
  return discordReturnNotice();
}
// Starting OAuth must not hang: the begin call aborts after OAUTH_BEGIN_TIMEOUT_MS and reports the server-down message; the
// buttons that started it are disabled meanwhile and always re-enabled.
async function guardedOAuthBegin(buttons, begin, showError) {
  const intent = beginClassicAuthIntent();
  const controls = buttons.map((id) => $(id)).filter(Boolean);
  for (const control of controls) control.disabled = true;
  try {
    await begin(intent);
  } catch (error) {
    if (intent.isCurrent()) showError(entryErrorMessage(error));
  } finally {
    if (intent.isCurrent()) for (const control of controls) control.disabled = false;
  }
}
async function beginOAuthAccountAction(provider, action, intent = beginClassicAuthIntent()) {
  const result = await api(`/api/account/${provider}/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
    timeoutMs: OAUTH_BEGIN_TIMEOUT_MS, ...intent,
  });
  if (!intent.isCurrent()) return;
  if (!result.authorizationUrl) throw new Error('驗證尚未就緒');
  location.assign(result.authorizationUrl);
}
async function beginDiscordLink(intent = beginClassicAuthIntent()) {
  const result = await api('/api/account/discord/link', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
    timeoutMs: OAUTH_BEGIN_TIMEOUT_MS, ...intent,
  });
  if (!intent.isCurrent()) return;
  if (!result.authorizationUrl) throw new Error('Discord 綁定尚未就緒');
  location.assign(result.authorizationUrl);
}
const characterNameLetters = /^[\p{L}\p{N}_]{2,24}$/u;
const characterNameMaxBytes = 23; // rAthena NAME_LENGTH - 1
let characterCreatePending = false;
function characterCreateError(message) {
  const output = $('#characterError');
  output.dataset.state = 'error';
  output.textContent = message;
}
function saveCharacterCreateDraft() {
  try {
    sessionStorage.setItem(characterCreateDraftKey, JSON.stringify({
      name: $('#characterName').value,
      sex: document.querySelector('[name=createSex]:checked')?.value ?? null,
      hair: Number($('#hair').value),
      hairColor: Number($('#hairColor').value),
    }));
  } catch {}
}
function clearCharacterCreateDraft() {
  try { sessionStorage.removeItem(characterCreateDraftKey); } catch {}
}
function restoreCharacterCreateDraft() {
  let draft = null;
  try { draft = JSON.parse(sessionStorage.getItem(characterCreateDraftKey) ?? 'null'); } catch {}
  if (!draft || typeof draft !== 'object') return;
  if (typeof draft.name === 'string') $('#characterName').value = draft.name.slice(0, 24);
  const sex = draft.sex === 'F' || draft.sex === 'M' ? draft.sex : null;
  if (sex) {
    currentCreateSex = sex;
    document.querySelector(`[name=createSex][value=${sex}]`).checked = true;
  }
  const hair = Number(draft.hair);
  if (Number.isInteger(hair) && hair >= 1 && hair <= 42) $('#hair').value = String(hair);
  const hairColor = Number(draft.hairColor);
  if (Number.isInteger(hairColor) && hairColor >= 0 && hairColor <= 8)
    $('#hairColor').value = String(hairColor);
}
const CHARACTER_RELEASE_PAUSED = true; // 使用者 12/23：刪角後新角色進不了遊戲（審查 S-1），修好前關閉；伺服器也擋
let accountCredentials = { password: true, google: false, discord: false };
let characterAutonomyEligible = false;
function setCharacterSelectState(state) {
  const form = $('#characterSelectForm');
  const empty = state === 'empty';
  form.dataset.state = empty ? 'empty' : 'ready';
  $('#emptyCharacterSlot').hidden = !empty;
  $('#selectCreate').hidden = !empty;
  $('#selectRelease').hidden = empty;
  $('#selectEnter').hidden = empty;
  $('#selectEnter').disabled = empty;
  // Each account may release a character once in its lifetime (anti-reroll).
  $('#selectRelease').disabled = CHARACTER_RELEASE_PAUSED || characterReleaseUsed;
  $('#selectRelease').textContent = characterReleaseUsed ? '刪除已使用' : CHARACTER_RELEASE_PAUSED ? '刪除暫停' : '刪除角色';
  $('#selectRelease').title = characterReleaseUsed ? '每個帳號只能刪除角色一次' : CHARACTER_RELEASE_PAUSED ? '刪除角色暫停開放，修好後恢復' : '';
}
function showEmptyCharacterSelect(notice = '') {
  setAuthLoading(false);
  setMusicContext('title');
  gameEntryBootstrap = null;
  setCharacterSelectState('empty');
  $('#selectCharacterName').textContent = '尚無角色';
  $('#selectCharacterMeta').textContent = '空白欄位';
  $('#selectCharacterLevel').textContent = '尚未建立';
  $('#characterSelectError').textContent = notice;
  show($('#auth'));
  show($('#loginForm'), false);
  show($('#characterForm'), false);
  show($('#characterSelectForm'));
  $('#emptyCharacterSlot').focus({ preventScroll: true });
}
function showCharacterCreate() {
  if ($('#characterSelectForm').dataset.state !== 'empty') return;
  show($('#characterSelectForm'), false);
  show($('#characterForm'));
  restoreCharacterCreateDraft();
  document.querySelector(`[name=createSex][value=${currentCreateSex}]`).checked = true;
  renderCreateAppearance();
  void loadHairColorIndex();
  delete $('#characterError').dataset.state;
  $('#characterError').textContent = '';
  $('#characterName').focus({ preventScroll: true });
}
let characterReleasePending = false;
function closeCharacterRelease() {
  if (characterReleasePending) return;
  $('#characterReleasePassword').value = '';
  $('#characterReleaseError').textContent = '';
  show($('#characterReleaseDialog'), false);
  $('#selectRelease').focus({ preventScroll: true });
}
function openCharacterRelease() {
  if ($('#characterSelectForm').dataset.state !== 'ready' || characterReleaseUsed || CHARACTER_RELEASE_PAUSED) return;
  const usesPassword = Boolean(accountCredentials.password);
  const eligible = characterAutonomyEligible;
  $('#characterReleaseName').textContent = $('#selectCharacterName').textContent;
  $('#characterReleasePassword').value = '';
  $('#characterReleaseError').textContent = '';
  // Releasing creates a FREE_AGENT, an autonomy feature: Google and Discord
  // must both be linked first (user decision 2026-10-02).
  $('#characterReleaseRequirement').hidden = eligible;
  $('#characterReleaseConfirm').hidden = !eligible;
  $('#characterReleasePasswordField').hidden = !eligible || !usesPassword;
  $('#characterReleaseReauth').hidden = !eligible || usesPassword;
  $('#characterReleaseGoogle').hidden = usesPassword || !accountCredentials.google || releaseReauthVerified;
  $('#characterReleaseDiscord').hidden = usesPassword || !accountCredentials.discord || releaseReauthVerified;
  $('#characterReleaseReauthText').textContent = releaseReauthVerified
    ? '身分驗證完成，請在 10 分鐘內確認刪除。'
    : '此帳號以 Google 或 Discord 登入，請重新驗證身分。';
  $('#characterReleaseConfirm').disabled = !usesPassword && !releaseReauthVerified;
  show($('#characterReleaseDialog'));
  if (eligible && usesPassword) $('#characterReleasePassword').focus();
  else $('#characterReleaseCancel').focus();
}
// G8L-108 hair picker. All 42 styles are shown at once in their default colour; the colour row
// recolours only the preview and the selected style (one image per change, user decision). Assets come from the private
// paperdoll/hair-color set (build-ro-hair-color-paperdolls.mjs). Fallback policy: without that
// set only the default colour (0) is offered and the legacy default-colour paperdoll is used;
// a missing colour 1..8 image is never replaced by another colour or style.
const hairColorRoot = '/ro/client/paperdoll/hair-color';
let hairColorIndex = null,
  hairColorIndexLoad = null;
const createSexKey = () => (currentCreateSex === 'F' ? 'female' : 'male');
const hairColorAsset = (style, color) =>
  hairColorIndex
    ? `${hairColorRoot}/novice-${createSexKey()}-hair-${style}-c${color}.png`
    : paperdollAsset(currentCreateSex, style);
function loadHairColorIndex() {
  const scope = captureClassicAccountScope();
  hairColorIndexLoad ??= readClassicAsset(`${hairColorRoot}/index.json`)
    .then((index) => {
      if (index?.swatch?.male?.length === 42 && index?.swatch?.female?.length === 42)
        hairColorIndex = index;
    })
    .catch(() => {});
  return hairColorIndexLoad.then(() => {
    if (scope.isCurrent() && !$('#characterForm').classList.contains('hidden') && hairColorIndex)
      renderCreateAppearance();
  });
}
const hairColorZeroAlias = (style) =>
  hairColorIndex?.colorZeroAlias?.[createSexKey()]?.[style - 1] ?? 0;
// Colour 0 is the style's own palette; when it equals one of colours 1..8 only that one is offered.
function hairColorChoices(style) {
  if (!hairColorIndex) return [0];
  const alias = hairColorZeroAlias(style);
  return Array.from({ length: 9 }, (_, color) => color).filter((color) => !(color === 0 && alias));
}
function renderCreateAppearance() {
  const style = Math.max(1, Math.min(42, Number($('#hair').value) || 1));
  let color = Math.max(0, Math.min(8, Number($('#hairColor').value) || 0));
  const choices = hairColorChoices(style);
  if (!choices.includes(color)) color = hairColorZeroAlias(style) || choices[0];
  $('#hair').value = String(style);
  $('#hairColor').value = String(color);
  $('#hairValue').textContent = `${style} / 42`;
  const preview = $('#createPaperdoll');
  preview.onerror = () => {
    preview.onerror = null;
    if (color === 0) preview.src = paperdollAsset(currentCreateSex, style);
    else preview.removeAttribute('src');
  };
  preview.src = hairColorAsset(style, color);
  const swatches = hairColorIndex?.swatch?.[createSexKey()]?.[style - 1];
  $('#hairColorSwatches').replaceChildren(
    ...choices.map((value, order) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ro-hair-swatch';
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', String(value === color));
      button.title = value === 0 ? '預設' : '';
      button.setAttribute('aria-label', value === 0 ? '髮色 預設' : `髮色 ${value}`);
      button.dataset.hairColor = String(value);
      if (swatches) button.style.background = swatches[value];
      else button.textContent = order === 0 ? '預' : String(order + 1);
      return button;
    }),
  );
  const grid = $('#hairStyleGrid');
  if (grid.children.length !== 42)
    grid.replaceChildren(
      ...Array.from({ length: 42 }, (_, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ro-hair-cell';
        button.setAttribute('role', 'radio');
        button.setAttribute('aria-label', `髮型 ${index + 1}`);
        button.dataset.hairStyle = String(index + 1);
        return button;
      }),
    );
  for (const button of grid.children) {
    const value = Number(button.dataset.hairStyle);
    const shown = value === style ? color : 0;
    button.setAttribute('aria-checked', String(value === style));
    button.style.backgroundImage = `url("${hairColorAsset(value, shown)}")`;
  }
}
let characterResetInfo = null;
let characterResetFetchedAt = 0;
let characterResetCharId = 0;
let characterResetPending = null;
let characterResetPendingCommandId = null;
let characterResetBusy = false;
let characterResetDialogResolve = null;
let characterResetDialogReturnFocus = null;
function closeCharacterResetDialog(approved = false) {
  const resolve = characterResetDialogResolve;
  if (!resolve) return;
  characterResetDialogResolve = null;
  show($('#characterResetConfirm'), false);
  if (characterResetDialogReturnFocus?.isConnected)
    characterResetDialogReturnFocus.focus({ preventScroll: true });
  characterResetDialogReturnFocus = null;
  resolve(approved);
}
function confirmCharacterReset(type) {
  if (characterResetDialogResolve) return Promise.resolve(false);
  $('#resetConfirmQuestion').textContent = type === 'stat'
    ? '確定要重置能力值嗎？' : '確定要重置技能點嗎？';
  $('#resetConfirmCooldown').textContent = type === 'stat'
    ? '成功後，能力值重置將進入 8 小時冷卻。'
    : '成功後，技能點重置將進入 8 小時冷卻。';
  characterResetDialogReturnFocus = document.activeElement;
  show($('#characterResetConfirm'));
  const result = new Promise((resolve) => { characterResetDialogResolve = resolve; });
  $('#resetConfirmCancel').focus({ preventScroll: true });
  return result;
}
function resetRemainingSeconds(type) {
  if (!characterResetInfo) return null;
  const initial = Number(characterResetInfo[type]?.remainingSeconds);
  if (!Number.isFinite(initial)) return null;
  return Math.max(0, initial - Math.floor((performance.now() - characterResetFetchedAt) / 1000));
}
function formatResetRemaining(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return [hours, minutes, rest].map((value) => String(value).padStart(2, '0')).join(':');
}
function renderCharacterResetState() {
  for (const [type, buttonId, stateId] of [
    ['stat', 'resetStats', 'statResetState'],
    ['skill', 'resetSkills', 'skillResetState'],
  ]) {
    const remaining = resetRemainingSeconds(type);
    const pending = characterResetPending === type;
    const state = $(`#${stateId}`), button = $(`#${buttonId}`), text = pending
      ? '伺服器確認中'
      : remaining === null ? '狀態讀取中'
        : remaining > 0 ? `冷卻中：${formatResetRemaining(remaining)}`
          : '可立即重置', off = characterResetBusy || pending || remaining === null || remaining > 0;
    if (state.textContent !== text) state.textContent = text; // each second: the same words are not written again
    if (button.disabled !== off) button.disabled = off;
  }
}
let characterResetReadSerial = 0;
async function refreshCharacterResetInfo() {
  if (!authenticated || $('#game').classList.contains('hidden')) return;
  const charId = Number(lastState?.character?.charId ?? 0);
  if (!Number.isSafeInteger(charId) || charId <= 0) return;
  const scope = appCommandScope(charId), serial = ++characterResetReadSerial,
    pending = characterResetPendingCommandId;
  const current = () => scope.isCurrent() && serial === characterResetReadSerial &&
    pending === characterResetPendingCommandId && !$('#game').classList.contains('hidden');
  const info = await api('/api/status-reset-info', {...scope, isCurrent: current});
  if (current()) applyCharacterResetInfo(info, charId);
}
function applyCharacterResetInfo(info, charId) {
  if (charId !== Number(lastState?.character?.charId)) return;
  characterResetReadSerial += 1;
  characterResetInfo = info;
  characterResetFetchedAt = performance.now();
  characterResetCharId = charId;
  if (characterResetPending && Number(info[characterResetPending]?.remainingSeconds) > 0)
    characterResetPending = characterResetPendingCommandId = null;
  renderCharacterResetState();
}
// A still-pending reset: its Native result arrives as a pushed `command` row (no status polling, no GET loop).
function settleResetCommand(row) {
  if (!row || row.commandId !== characterResetPendingCommandId ||
      Number(lastState?.character?.charId) !== Number(characterResetCharId)) return;
  if (row.status === 'ABANDONED') {
    if (!globalThis.StateDelta.isNotDelivered(row, {commandId: characterResetPendingCommandId, charId: Number(characterResetCharId)})) return;
    const notice = characterResetPending === 'stat' ? $('#statNotice') : $('#skillNotice');
    notice.textContent = globalThis.StateDelta.COMMAND_OUTCOME_TEXT.ABANDONED;
    characterResetPending = characterResetPendingCommandId = null;
  } else if (row.status === 'REJECTED' || row.status === 'CANCELLED') {
    const notice = characterResetPending === 'stat' ? $('#statNotice') : $('#skillNotice');
    const closed = globalThis.StateDelta.commandOutcome(row) === 'UNKNOWN_CLOSED';
    notice.textContent = closed ? globalThis.StateDelta.COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED : `重置未完成：${row.reasonCode ? globalThis.ReasonText.text(row.reasonCode, 'base') : '伺服器拒絕'}`;
    characterResetPending = characterResetPendingCommandId = null;
  } else if (row.status === 'CONFIRMED') {
    // Stat/skill values arrive in Native full/delta bodies; the cooldown is re-read once (the server took it from this frame).
    characterResetPending = characterResetPendingCommandId = characterResetInfo = null;
    void refreshCharacterResetInfo().catch(() => {});
  }
  renderCharacterResetState();
}
async function submitCharacterReset(type) {
  if (itemCommandObservers.size >= 24 || characterResetBusy || characterResetPending || characterResetDialogResolve ||
      resetRemainingSeconds(type) !== 0) return;
  const stat = type === 'stat';
  const notice = stat ? $('#statNotice') : $('#skillNotice');
  const supplyRefused = () => supplyTravelRefused() && (notice.textContent = globalThis.SupplyTravelGuard.SUPPLY_TRAVEL_BLOCKED_TEXT, true); // P-ASYNC-1: checked before the confirm dialog and again at send time (supply can start while it is open)
  if (supplyRefused()) return;
  const charId = characterResetCharId, scope = appCommandScope(Number(charId));
  if (!await confirmCharacterReset(type) || !scope.isCurrent() ||
      charId !== characterResetCharId || resetRemainingSeconds(type) !== 0 || supplyRefused()) return;
  const commandId = crypto.randomUUID();
  characterResetReadSerial += 1;
  const current = () => scope.isCurrent() && characterResetPendingCommandId === commandId;
  characterResetBusy = true; characterResetPending = type; characterResetPendingCommandId = commandId;
  renderCharacterResetState();
  notice.textContent = stat ? '正在重置能力值' : '正在重置技能點';
  const waiting = waitAppCommandAcrossPages(late => globalThis.StateDelta.followResult(commandId, {...scope, charId, deadlineMs: late ? null : 120_000, isCurrent: current,
    onDeadline: () => { if (current()) { characterResetBusy = false; notice.textContent = globalThis.StateDelta.COMMAND_OUTCOME_TEXT.CHECKING; renderCharacterResetState(); } }}),
    commandId, Number(charId), {...scope, isCurrent: current});
  void api('/api/character-reset', {
    method: 'POST', command: true, signal: scope.signal, isCurrent: current,
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({type, commandId}),
  }).then(result => {
    if (!current()) return;
    deliverAppCommand(result, commandId, Number(charId));
    if (current() && result.info) applyCharacterResetInfo(result.info, charId);
  }).catch(error => {
    if (!current()) return;
    if (!rejectAppCommand(error, commandId, Number(charId))) {
      characterResetBusy = false; notice.textContent = '結果未定，繼續等候伺服器推送'; renderCharacterResetState();
    }
  });
  try {
    const row = await waiting;
    if (!current() || !row) return;
    settleResetCommand(row);
  } finally {
    if (scope.isCurrent() && (!characterResetPendingCommandId || characterResetPendingCommandId === commandId)) {
      characterResetBusy = false; renderCharacterResetState();
    }
  }
}
// G8L-267: the bottom 角色自主 entry point stays hidden unless this flag is true.
const SHOW_CHARACTER_AUTONOMY_BUTTON = false;
