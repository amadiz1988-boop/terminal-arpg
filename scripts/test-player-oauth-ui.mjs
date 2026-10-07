// Bounded source/component evidence: execute the shipped UI functions and
// handlers with an in-memory DOM and API transport. No provider, DB, service,
// Browser or Production acceptance is claimed by this suite.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../ops/ro-stack/dashboard/index.html', import.meta.url), 'utf8');
function block(start, end) {
  const first = app.indexOf(start);
  assert.ok(first >= 0, `source marker missing: ${start}`);
  assert.equal(app.indexOf(start, first + start.length), -1, `ambiguous marker: ${start}`);
  const last = app.indexOf(end, first + start.length);
  assert.ok(last > first, `source boundary missing: ${end}`);
  return app.slice(first, last);
}
const oauth = block('function syncDiscordUi(', 'async function refreshOnce(');
const handlers = block("$('#discordLoginButton')?.addEventListener", "$('#googleUnlinkButton')?.addEventListener")
  + block("$('#discordLinkButton')?.addEventListener", "$('#discordUnlinkButton')?.addEventListener");
const creation = block('function setCharacterSelectState(', 'let characterReleasePending =');
// Execute enter's real anonymous/access-gate/no-character branches. Character
// hydration is outside this component's boundary and must not run in this VM.
const entry = block('async function enter(', "  setAuthLoading(true, '登入成功，正在準備角色資料……');") + '}';

function element() {
  const classes = new Set();
  const listeners = new Map();
  return {
    dataset: {}, children: [], textContent: '', hidden: false, disabled: false,
    classList: {
      contains: (name) => classes.has(name),
      toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); },
    },
    replaceChildren() { this.children = []; this.textContent = ''; },
    append(child) { this.children.push(child); },
    focus() { this.focused = true; },
    addEventListener(name, listener) { listeners.set(name, listener); },
    click() { if (!this.disabled) { listeners.get('click')?.(); this.onclick?.(); } },
  };
}
function fixture({ session = {}, search = '', apiImpl } = {}) {
  const nodes = new Map();
  function $(selector) {
    if (!nodes.has(selector)) {
      if (selector.startsWith('#'))
        assert.ok(html.includes(`id="${selector.slice(1)}"`), `DOM target missing: ${selector}`);
      else assert.match(selector, /^\[name=createSex\]\[value=[FM]\]$/);
      nodes.set(selector, element());
    }
    return nodes.get(selector);
  }
  const redirects = [], requests = [], historyChanges = [];
  const storage = new Map();
  const context = vm.createContext({
    $, document: { title: 'Ghost Island', createElement: element, querySelector: $ },
    URLSearchParams,
    location: { search, pathname: '/', assign: (url) => redirects.push(url) },
    history: { replaceState(_state, _title, path) {
      historyChanges.push(path); context.location.search = '';
    } },
    sessionStorage: { removeItem: (key) => storage.delete(key) },
    api: async (path, options) => {
      requests.push({ path, options });
      if (apiImpl) return apiImpl(path, options);
      assert.equal(path, '/api/session?view=entry');
      return session;
    },
    readLoginHealth: async () => ({ ok: true }),
    applyObservationPolicy() {}, applyWebExperienceTelemetry() {}, syncSupportDebugBanner() {},
    restartWebActivityHeartbeat() {}, applyCombatStreamState() {}, syncAudioControls() {},
    setAuthLoading() {}, setMusicContext() {}, loadAccountAudio: async () => {},
    restoreCharacterCreateDraft() {}, renderCreateAppearance() {}, loadHairColorIndex: async () => {},
    show: (node, visible = true) => node.classList.toggle('hidden', !visible),
    authenticated: false, accountCredentials: {}, characterAutonomyEligible: false,
    characterReleaseUsed: false, currentCreateSex: 'M', gameEntryBootstrap: null,
    characterCreatePending: false,
  });
  vm.runInContext(oauth + handlers + creation + entry, context, { filename: 'player-oauth-ui-extract.js' });
  return { context, $, redirects, requests, historyChanges };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
const sync = (f, provider, state) => f.context[provider === 'google' ? 'syncGoogleUi' : 'syncDiscordUi'](state);
const cases = [
  ['unconfigured', { configured: false, managementAllowed: true }, true, true],
  ['management denied', { configured: true, managementAllowed: false }, false, true],
  ['management omitted', { configured: true }, false, true],
  ['available', { configured: true, managementAllowed: true }, false, false],
];

for (const provider of ['google', 'discord']) {
  for (const [name, state, loginDisabled, linkDisabled] of cases) {
    test(`${provider}: ${name} controls login and link availability`, () => {
      const f = fixture();
      sync(f, provider, state);
      assert.equal(f.$(`#${provider}LoginButton`).disabled, loginDisabled);
      assert.equal(f.$(`#${provider}LinkButton`).disabled, linkDisabled);
      assert.equal(f.$(`#${provider}LinkButton`).classList.contains('hidden'), false);
      assert.equal(f.$(`#${provider}UnlinkButton`).classList.contains('hidden'), true);
    });
  }
  test(`${provider}: linked identity replaces the link button with identity display`, () => {
    const f = fixture();
    sync(f, provider, { configured: true, managementAllowed: true, linked: true,
      identity: { displayName: '測試玩家', avatarUrl: 'https://example.test/avatar.png' } });
    assert.equal(f.$(`#${provider}LinkButton`).classList.contains('hidden'), true);
    assert.equal(f.$(`#${provider}UnlinkButton`).classList.contains('hidden'), false);
    assert.equal(f.$(`#${provider}IdentitySummary`).children.at(-1).textContent, '測試玩家 · 已綁定');
  });
  test(`${provider}: enabled login click redirects to the canonical provider route`, () => {
    const f = fixture();
    sync(f, provider, { configured: true });
    f.$(`#${provider}LoginButton`).click();
    assert.deepEqual(f.redirects, [`/auth/${provider}`]);
    assert.equal(f.requests.length, 0);
  });
  test(`${provider}: link click sends POST then follows the returned authorization URL`, async () => {
    const authorizationUrl = `https://provider.example/${provider}/authorize`;
    const f = fixture({ apiImpl: async () => ({ authorizationUrl }) });
    sync(f, provider, { configured: true, managementAllowed: true });
    f.$(`#${provider}LinkButton`).click();
    await settle();
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].path, `/api/account/${provider}/link`);
    assert.equal(f.requests[0].options.method, 'POST');
    assert.equal(f.requests[0].options.headers['content-type'], 'application/json');
    assert.equal(f.requests[0].options.body, '{}');
    assert.deepEqual(f.redirects, [authorizationUrl]);
  });
  test(`${provider}: denied link click stays on the page and displays the transport error`, async () => {
    const f = fixture({ apiImpl: async () => { throw new Error('請重新登入'); } });
    sync(f, provider, { configured: true, managementAllowed: true });
    f.$(`#${provider}LinkButton`).click();
    await settle();
    assert.equal(f.$(`#${provider}SettingsNotice`).textContent, '請重新登入');
    assert.equal(f.redirects.length, 0);
  });
  test(`${provider}: missing authorization URL fails visibly without redirect`, async () => {
    const f = fixture({ apiImpl: async () => ({}) });
    sync(f, provider, { configured: true, managementAllowed: true });
    f.$(`#${provider}LinkButton`).click();
    await settle();
    assert.equal(f.$(`#${provider}SettingsNotice`).textContent,
      provider === 'google' ? '驗證尚未就緒' : 'Discord 綁定尚未就緒');
    assert.equal(f.redirects.length, 0);
  });
  const label = provider === 'google' ? 'Google' : 'Discord';
  for (const [code, message] of [
    ['linked', `${label} 已綁定。`],
    ['logged_in', `${label} 登入成功。`],
    ['registered', '帳號已建立，歡迎來到鬼島。'],
    [`${provider}_oauth_cancelled`, `已取消 ${label} 授權。`],
    [`${provider}_oauth_state_invalid`, '驗證已失效或已使用，請重新開始。'],
  ]) {
    test(`${provider}: callback ${code} displays its known message and consumes the query`, () => {
      const f = fixture({ search: `?${provider}=${code}` });
      assert.equal(f.context.oauthReturnNotice(), message);
      assert.deepEqual(f.historyChanges, ['/']);
      assert.equal(f.context.oauthReturnNotice(), null);
    });
  }
  test(`${provider}: new-player callback enters the empty slot and create-button flow`, async () => {
    const f = fixture({ search: `?${provider}=registered`, session: {
      account: { username: 'new-player', sex: 'F' },
      google: { configured: true }, discord: { configured: true },
    } });
    await f.context.enter();
    assert.equal(f.requests[0].path, '/api/session?view=entry');
    assert.equal(f.$('#characterSelectForm').dataset.state, 'empty');
    assert.equal(f.$('#characterSelectForm').classList.contains('hidden'), false);
    assert.equal(f.$('#loginForm').classList.contains('hidden'), true);
    assert.equal(f.$('#characterForm').classList.contains('hidden'), true);
    assert.equal(f.$('#game').classList.contains('hidden'), true);
    assert.equal(f.$('#emptyCharacterSlot').hidden, false);
    assert.equal(f.$('#selectCreate').hidden, false);
    assert.equal(f.$('#selectEnter').hidden, true);
    assert.equal(f.$('#selectRelease').hidden, true);
    assert.equal(f.$('#characterSelectError').textContent, '帳號已建立，歡迎來到鬼島。');
    f.$('#selectCreate').click();
    assert.equal(f.$('#characterSelectForm').classList.contains('hidden'), true);
    assert.equal(f.$('#characterForm').classList.contains('hidden'), false);
    assert.equal(f.$('[name=createSex][value=F]').checked, true);
    assert.equal(f.$('#characterName').focused, true);
  });
  test(`${provider}: failed anonymous callback stays on login and shows the error`, async () => {
    const f = fixture({ search: `?${provider}=${provider}_oauth_state_invalid`,
      session: { google: { configured: true }, discord: { configured: true } } });
    await f.context.enter();
    assert.equal(f.$('#loginForm').classList.contains('hidden'), false);
    assert.equal(f.$('#characterSelectForm').classList.contains('hidden'), true);
    assert.equal(f.$('#characterForm').classList.contains('hidden'), true);
    assert.equal(f.$('#authError').textContent, '驗證已失效或已使用，請重新開始。');
  });
}
