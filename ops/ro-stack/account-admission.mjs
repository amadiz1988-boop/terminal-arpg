import { randomBytes, timingSafeEqual } from 'node:crypto';
import { passwordAccountRejection } from './password-account-gate.mjs';
import { assertRegistrationAllowed, createWebPassword, internalGamePassword, tokenHash, webPasswordDigest } from './web-auth-session.mjs';

export function createSerializedAccountGate({ maxPending = 12 } = {}) {
  let queue = Promise.resolve();
  let pending = 0;
  const sources = new Map();

  return {
    async run(source, task) {
      const key = String(source);
      if (sources.has(key) || pending >= maxPending) return { busy: true };
      pending += 1;
      sources.set(key, true);
      const current = queue.then(() => task());
      queue = current.catch(() => {});
      try {
        return { busy: false, result: await current };
      } finally {
        pending -= 1;
        sources.delete(key);
      }
    },
    pending() {
      return pending;
    },
    has(source) {
      return sources.has(String(source));
    },
  };
}

// G8L-211 W2 M6b: password login/registration below moved verbatim from dashboard.mjs. dashboard.mjs imports it and
// calls configureAccountAdmission once at boot to hand over what it owns (SQL runner, account patterns, account gate,
// write admission); it only runs while serving requests.
let sql, escapeSql, HttpError, accountPattern, passwordPattern, automatedTestAccountPattern, accountGate, passwordLoginEnabled,
  databaseWriteAdmission;
export function configureAccountAdmission(deps) {
  ({ sql, escapeSql, HttpError, accountPattern, passwordPattern, automatedTestAccountPattern, accountGate, passwordLoginEnabled,
    databaseWriteAdmission } = deps);
}
export { serializedLoginOrRegister };

async function loginOrRegister(username, password, sex, registrationClient, developerRegistration = false, passwordConfirm = undefined) {
  const disabled = passwordAccountRejection({ enabled: passwordLoginEnabled, accountExists: true });
  if (disabled) throw new HttpError(disabled.status, disabled.message, 0, disabled.code);
  if (!accountPattern.test(username))
    throw new Error('帳號需為 4 至 23 個英文字母、數字或底線');
  if (!passwordPattern.test(password))
    throw new Error('密碼需為 8 至 32 個英數字或常用符號');
  const safeUser = escapeSql(username),
    safeSex = sex === 'F' ? 'F' : 'M';
  let output = await sql(
    `SELECT l.account_id,l.user_pass,l.sex,l.state,w.password_salt,w.password_hash FROM login l LEFT JOIN web_accounts w ON w.account_id=l.account_id WHERE l.userid='${safeUser}' LIMIT 2;`,
  );
  let registered = false;
  if (!output) {
    // Password self-registration (G8L-103) needs a matching passwordConfirm and
    // the passwordLoginEnabled switch; nothing is created before both pass. The
    // development side is not rate limited.
    const rejected = passwordAccountRejection({
      enabled: passwordLoginEnabled, accountExists: false, password, passwordConfirm,
    });
    if (rejected) throw new HttpError(rejected.status, rejected.message, 0, rejected.code);
    if (!developerRegistration) {
      try {
        await assertRegistrationAllowed(registrationClient);
      } catch {
        throw new HttpError(429, '註冊過於頻繁，請稍後再試', 3600, 'REGISTRATION_RATE_LIMITED');
      }
    }
    const gamePassword = internalGamePassword();
    await sql(
      `INSERT INTO login (userid,user_pass,sex,email,character_slots) VALUES ('${safeUser}','${gamePassword}','${safeSex}','${safeUser}@local.invalid',1);`,
    );
    output = await sql(
      `SELECT l.account_id,l.user_pass,l.sex,l.state,w.password_salt,w.password_hash FROM login l LEFT JOIN web_accounts w ON w.account_id=l.account_id WHERE l.userid='${safeUser}' ORDER BY l.account_id DESC LIMIT 1;`,
    );
    await createWebPassword(Number(output.split('\t')[0]), password);
    registered = true;
  }
  const row = output.split('\t');
  await sql(
    `INSERT IGNORE INTO web_account_flags (account_id,is_test,updated_at) VALUES (${Number(row[0])},${automatedTestAccountPattern.test(username) ? 1 : 0},${Date.now()});`,
  );
  if (Number(row[3] ?? 0) !== 0) throw new Error('帳號目前無法登入');
  if (registered) {
    // The password was accepted while the account was created above.
  } else if (row[4] && row[4] !== 'NULL' && row[5] && row[5] !== 'NULL') {
    const stored = Buffer.from(row[5], 'hex'),
      supplied = await webPasswordDigest(password, row[4]);
    if (stored.length !== supplied.length || !timingSafeEqual(stored, supplied))
      throw new Error('帳號或密碼錯誤');
  } else {
    const stored = Buffer.from(row[1] ?? ''),
      supplied = Buffer.from(password);
    if (stored.length !== supplied.length || !timingSafeEqual(stored, supplied))
      throw new Error('帳號或密碼錯誤');
    const gamePassword = internalGamePassword();
    await createWebPassword(Number(row[0]), password);
    await sql(
      `UPDATE login SET user_pass='${gamePassword}' WHERE account_id=${Number(row[0])};`,
    );
  }
  const token = randomBytes(32).toString('hex'),
    now = Date.now(),
    expires = now + 7 * 86400000;
  await sql(
    `DELETE FROM web_sessions WHERE expires_at<=${now}; INSERT INTO web_sessions (token_hash,account_id,created_at,expires_at) VALUES ('${tokenHash(token)}',${Number(row[0])},${now},${expires}); INSERT INTO web_account_activity (account_id,last_web_login_at,updated_at) VALUES (${Number(row[0])},${now},${now}) ON DUPLICATE KEY UPDATE last_web_login_at=VALUES(last_web_login_at),updated_at=VALUES(updated_at);`,
  );
  return {
    account: { accountId: Number(row[0]), username, sex: row[2] },
    token,
    registered,
  };
}
async function serializedLoginOrRegister(
  username,
  password,
  sex,
  registrationClient,
  developerRegistration = false,
  passwordConfirm = undefined,
) {
  // Account creation is one logical write: credentials/session must not lose
  // admission after the login row has already been stored (including hashing).
  const outcome = await accountGate.run(registrationClient, () => databaseWriteAdmission.run(`login:${username.toLowerCase()}`, () =>
    loginOrRegister(username, password, sex, registrationClient, developerRegistration, passwordConfirm)),
  );
  if (outcome.busy)
    throw new HttpError(429, '帳號服務忙碌，請稍後再試', 10);
  return outcome.result;
}
