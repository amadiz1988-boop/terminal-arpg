// Opt-in safety for the headless TEST_PLAYER client. This is login admission,
// not a gameplay endpoint; gameplay still uses ordinary player commands/push.
const protectedCharacters = new Set([150069, 150075]);
export function testPlayerIdentity(value, username = value?.username) {
  return value?.isTest === true && value.username === username &&
    Number.isSafeInteger(value.accountId) && value.accountId > 0 &&
    Number.isSafeInteger(value.charId) && value.charId > 0 && !protectedCharacters.has(value.charId);
}
export async function loginTestPlayer({sql, escapeSql}, username, login) {
  // Same public failure and failure-accounting path as a wrong password; do not
  // disclose whether an unauthenticated username exists or has the test flag.
  const refuse = () => { throw Error('帳號或密碼錯誤'); };
  if (!/^[A-Za-z0-9_]{4,23}$/.test(username)) refuse();
  // Same persisted is_test boundary as test-fixture-command; primary character
  // is exactly the one selected by web-auth-session, never an arbitrary cid.
  const row = await sql(`SELECT l.account_id,c.char_id,COALESCE(f.is_test,0),l.userid
    FROM login l JOIN \`char\` c ON c.account_id=l.account_id AND c.char_num=0
    LEFT JOIN web_account_flags f ON f.account_id=l.account_id
    WHERE l.userid='${escapeSql(username)}' LIMIT 1;`);
  const [accountId, charId, isTest, userid] = String(row ?? '').trim().split('\t');
  const testIdentity = {accountId: Number(accountId), charId: Number(charId), username: userid, isTest: isTest === '1'};
  if (!testPlayerIdentity(testIdentity, username)) refuse();
  const result = await login();
  if (result?.account?.accountId !== testIdentity.accountId || result.registered === true) refuse();
  return {...result, testIdentity};
}
