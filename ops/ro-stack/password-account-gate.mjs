// G8L-103 password sign-in / self-registration gate, kept out of dashboard.mjs (structure budget).
// Password sign-in and self-registration share one switch. RO_PASSWORD_LOGIN_ENABLED=false
// (or 0/off/no) closes both; unset keeps them open.
export function passwordLoginEnabledFrom(env) {
  return !['false', '0', 'off', 'no'].includes(String(env?.RO_PASSWORD_LOGIN_ENABLED ?? '').trim().toLowerCase());
}
// Pure gate for POST /api/account. Returns null to continue or the rejection to send.
export function passwordAccountRejection({ enabled, accountExists, password, passwordConfirm }) {
  if (!enabled)
    return { status: 403, code: 'PASSWORD_LOGIN_DISABLED', message: '帳號密碼登入已關閉，請使用 Google 或 Discord 登入' };
  if (accountExists) return null;
  if (typeof passwordConfirm !== 'string' || passwordConfirm === '')
    return { status: 409, code: 'REGISTER_CONFIRM_REQUIRED', message: '此帳號尚未註冊，請在「密碼確認」再輸入一次密碼以建立帳號' };
  if (passwordConfirm !== password)
    return { status: 400, code: 'PASSWORD_CONFIRM_MISMATCH', message: '兩次輸入的密碼不一致，帳號未建立' };
  return null;
}
// Error body: a coded HttpError below 500 shows its own message and code; others keep the public text.
export function codedErrorBody(error, status, HttpError, publicErrorMessage) {
  const coded = error instanceof HttpError && error.publicCode;
  return { error: coded && status < 500 ? error.message : publicErrorMessage(error), ...(coded ? { code: error.publicCode } : {}) };
}