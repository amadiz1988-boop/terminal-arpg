// Username/password self-registration on the login card (user decision
// 2026-10-14). A new username needs a second password entry; existing accounts
// log in unchanged. One switch, passwordLoginEnabled, hides the whole
// username/password entry so formal tests can keep social login only.
// Server authority: GET options endpoint publishes the switch; POST account
// answers confirmCode when the username is new and no confirmation was sent.
export const LOGIN_REGISTER_CONFIG = Object.freeze({
  passwordLoginEnabled: true,
  endpoints: Object.freeze({ account: '/api/account', options: '/api/login-options' }),
  confirmCode: 'REGISTER_CONFIRM_REQUIRED',
});

export const LOGIN_REGISTER_TEXT = Object.freeze({
  confirmNeeded: '此帳號尚未註冊，請在「密碼確認」再輸入一次密碼以建立帳號',
  confirmEmpty: '請輸入密碼確認',
  mismatch: '兩次輸入的密碼不一致，帳號未建立',
  disabled: '帳號密碼登入已關閉，請使用 Google 或 Discord 登入',
});

export function resolveLoginRegisterConfig(serverOptions, base = LOGIN_REGISTER_CONFIG) {
  const enabled = serverOptions?.passwordLoginEnabled;
  return { ...base, passwordLoginEnabled: typeof enabled === 'boolean' ? enabled : base.passwordLoginEnabled };
}

// Pure submit decision. mode is 'login' until the server reports a new username.
export function decideLoginSubmit({ enabled = true, mode = 'login', username = '', password = '', confirm = '' }) {
  if (!enabled) return { action: 'blocked', error: LOGIN_REGISTER_TEXT.disabled };
  if (mode !== 'register') return { action: 'login', body: { username, password } };
  if (!confirm) return { action: 'need-confirm', error: LOGIN_REGISTER_TEXT.confirmEmpty };
  if (confirm !== password) return { action: 'mismatch', error: LOGIN_REGISTER_TEXT.mismatch };
  return { action: 'register', body: { username, password, passwordConfirm: confirm, intent: 'register' } };
}

// Server reply to a plain login: a new username switches the card to register mode.
export function nextModeAfterError(error, config = LOGIN_REGISTER_CONFIG) {
  return error?.code === config.confirmCode || error?.payload?.code === config.confirmCode ? 'register' : null;
}

export function createLoginRegisterAdapter({ fetchJson, config = LOGIN_REGISTER_CONFIG }) {
  return {
    async options() {
      try {
        return await fetchJson(config.endpoints.options);
      } catch {
        return null;
      }
    },
    submit(body, extra = {}) {
      return fetchJson(config.endpoints.account, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        ...extra,
      });
    },
  };
}

// In-memory backend used by tests and the local preview until the server ships.
export function createMockLoginRegisterBackend({ existing = {}, enabled = true, config = LOGIN_REGISTER_CONFIG } = {}) {
  const accounts = new Map(Object.entries(existing));
  const fail = (code, error) => Object.assign(new Error(error), { code, payload: { code, error } });
  return {
    accounts,
    options: async () => ({ passwordLoginEnabled: enabled }),
    async submit({ username, password, passwordConfirm, intent }) {
      if (!enabled) throw fail('PASSWORD_LOGIN_DISABLED', LOGIN_REGISTER_TEXT.disabled);
      if (accounts.has(username)) {
        if (accounts.get(username) !== password) throw fail('BAD_CREDENTIALS', '帳號或密碼錯誤');
        return { account: { username }, registered: false };
      }
      if (intent !== 'register') throw fail(config.confirmCode, LOGIN_REGISTER_TEXT.confirmNeeded);
      if (password !== passwordConfirm) throw fail('PASSWORD_CONFIRM_MISMATCH', LOGIN_REGISTER_TEXT.mismatch);
      accounts.set(username, password);
      return { account: { username }, registered: true };
    },
  };
}

// DOM controller. app.js keeps the submit pipeline; this owns mode and the switch.
export function mountLoginRegister(doc, { adapter, config = LOGIN_REGISTER_CONFIG }) {
  const form = doc.querySelector('#loginForm');
  const username = doc.querySelector('#username');
  const password = doc.querySelector('#password');
  const confirm = doc.querySelector('#passwordConfirm');
  const confirmField = doc.querySelector('#passwordConfirmField');
  const error = doc.querySelector('#authError');
  let current = { ...config };
  let mode = 'login';
  const setMode = (next) => {
    mode = next;
    form.dataset.loginMode = next;
    confirmField.classList.toggle('hidden', next !== 'register');
    confirm.disabled = next !== 'register';
    confirm.required = next === 'register';
    if (next !== 'register') confirm.value = '';
  };
  const applyEnabled = (enabled) => {
    current = { ...current, passwordLoginEnabled: enabled };
    form.dataset.passwordLogin = enabled ? 'on' : 'off';
    for (const input of [username, password]) input.required = enabled;
    if (!enabled) setMode('login');
  };
  username.addEventListener('input', () => mode === 'register' && setMode('login'));
  setMode('login');
  applyEnabled(current.passwordLoginEnabled);
  void adapter.options().then((options) => applyEnabled(resolveLoginRegisterConfig(options, current).passwordLoginEnabled));
  return {
    get mode() { return mode; },
    get enabled() { return current.passwordLoginEnabled; },
    applyEnabled,
    // Returns the request body to send, or null after showing the reason.
    plan() {
      const decision = decideLoginSubmit({
        enabled: current.passwordLoginEnabled, mode,
        username: username.value, password: password.value, confirm: confirm.value,
      });
      if (decision.body) return decision.body;
      error.textContent = decision.error;
      if (decision.action !== 'blocked') confirm.focus();
      return null;
    },
    // True when the error only means "new username"; the card now asks for confirmation.
    handleError(err) {
      if (nextModeAfterError(err, current) !== 'register') return false;
      setMode('register');
      error.textContent = LOGIN_REGISTER_TEXT.confirmNeeded;
      confirm.focus();
      return true;
    },
  };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const fetchJson = async (url, options = {}) => {
    const response = await fetch(url, { cache: 'no-store', ...options });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(new Error(data?.error ?? '操作失敗'), { code: data?.code, payload: data });
    return data;
  };
  window.GhostIslandLoginRegister = mountLoginRegister(document, { adapter: createLoginRegisterAdapter({ fetchJson }) });
}
