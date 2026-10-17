// G8L-211 測試工具 P1（DESIGN v3 §3.2）：公開註冊帳號名與角色名的保留字規則。
// 必擋／必放／已知漏擋／已知誤擋四張表照設計逐條驗；變異（拿掉邊界、NFKC、大小寫切詞、\p{Cf} 移除）
// 各自要讓這張表失敗。
//   node --test scripts/test-g211-reserved-name-guard.mjs
//   node scripts/test-g211-reserved-name-guard.mjs --table   印出 PR 用的完整對照表
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const modulePath = new URL('../ops/ro-stack/reserved-name-guard.mjs', import.meta.url);

export const MUST_BLOCK = ['GM', 'gm_abc', 'abc_GM', 'SigmaGM', 'GM123', '123gm', 'Ｇｍ', 'ｔｅｓｔ', 'TestBot',
  'my_test', '測試', '測試員', '小測試', 'jobtest_x', 'gate2_x', 'admin_x', '官方客服'];
export const MUST_PASS = ['Sigma', 'Contest', 'Latest', 'Gmail', 'Dogma', 'Enigma', 'Stigma', 'Testament', 'Protester'];
// 設計 §3.2-2 明列「先接受」：禁字只防冒充，不是隔離邊界（P1 之後 is_test 不看名稱）。
export const KNOWN_LEAK = ['TESTCON', 'GMaster', '小測試員'];
// 中控決定③的字面範圍：整段單字母詞正好是禁字才擋；前後再多一個單字母（X_G_M）不擋，先接受。
export const KNOWN_LEAK_SPACED = ['X_G_M', 'G_M_X'];
// 中控決定②：縮寫切詞（GMTest → GM｜Test）；全大寫連寫整段由禁字拼成（GMTEST）也擋。
// testuser1、Administrator、Smithgm2 這類沒有邊界的連寫照放（同 TESTCON、GMaster）。
export const ACRONYM_BLOCK = ['GMTest', 'GMTEST', 'GMTESTER', 'ADMINGM', 'GMTEST1'];
export const ACRONYM_PASS = ['GMail', 'GMaster', 'USATeam', 'TESTUSER1', 'ADMINISTRATOR', 'AGM', 'GMX', 'Gmtest'];
// 全小寫連寫與 testuser1 同類，先接受。
export const KNOWN_LEAK_LOWER = ['gmtest', 'testgm'];
// 審查 r1 MAJOR：外觀相同的希臘／西里爾字母、土耳其 İ、組合符號與變體選擇符、簡繁混寫。
export const LOOKALIKE_BLOCK = ['G\u039C', '\u0422\u0415ST', 't\u0435st', '\u0410dmin', 'ADM\u0130N', 'TEST\u0130NG', 'adm\u0130n',
  'test\uFE0F', 't\u0338est', 'G\u0338M', '\u0261m_bot', '测試', '測试', '管理员工'];
// 審查 r2：小型大寫字母（花式字產生器常見）與其餘外觀相同字母；內部獨立詞；拉丁↔中文邊界。
export const SMALLCAPS_BLOCK = ['\u1D00\u1D05\u1D0D\u026A\u0274', '\u0262\u1D0D', '\u1D1B\u1D07\uA731\u1D1B', '\u0262\u1D0D_bot', 'a\u0500min', 'g\u043C_bot', '\u0251dmin', 'adm\u0269n', '\u1D0A\u1D0Fbtest_x'];
export const INTERNAL_BLOCK = ['a_gm_b', 'Bob_test_Ann', 'a_admin_b', '中gm', 'gm中'];
// 中控決定③：非英數字隔開的連續單字母詞，去掉隔開後正好是禁字就擋（G_M、G_M_Lee、T_E_S_T、A_D_M_I_N）。
export const SPACED_BLOCK = ['G_M', 'G_M_Lee', 'T_E_S_T', 'A_D_M_I_N', 'g-m', 'G_M_2', 'Bob_G_M', 'a.d.m.i.n', 'J_O_B_T_E_S_T'];
// 單字母詞組不成禁字、或不是用非英數字隔開，都放。
export const SPACED_PASS = ['G_Lee', 'A_B_C', 'J_K_Rowling', 'X_Y', 'T_E_S', 'G_Mx', 'G_Ma_x'];
export const LOOKALIKE_PASS = ['Σίγμα', 'Тест', 'Мария', 'Café', 'José', 'Zoë'];
export const KNOWN_FALSE_BLOCK = ['ProTest', 'myGM'];
// 其餘詞（gamemaster、tester、testing、测试、管理員、管理员、客服、官方、admin）每個至少一個必擋例。
export const EXTRA_BLOCK = ['gamemaster', 'Tester_01', 'testing', '测试', '管理員', '管理员', '客服小美', '非官方',
  'TheGM', 'GM_Lee', 'Admin', 'AdminBob', 'gm2024', 'test_user', 'G​M', 'ＧＭ＿ｂｏｔ', 'Bob測試', 'te\u200Bst', 'ad\u200Bmin'];
export const EXTRA_PASS = ['Magma', 'Ogmios', 'Attest', 'Tested', 'Testy', 'Admiral', 'Badminton', 'Agm', 'AGM',
  'Pigment', 'Segment', 'Fragment', 'Detest', 'Smithgm2', 'Gamer', 'Master', 'testuser1', 'Administrator', '測量', '官員'];

async function loadGuard(source) {
  if (source === undefined) return import(modulePath);
  return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

function sweep(guard) {
  const wrong = [];
  for (const name of [...MUST_BLOCK, ...EXTRA_BLOCK, ...LOOKALIKE_BLOCK, ...SMALLCAPS_BLOCK, ...INTERNAL_BLOCK, ...ACRONYM_BLOCK, ...SPACED_BLOCK, ...KNOWN_FALSE_BLOCK])
    if (!guard.reservedNameHit(name)) wrong.push(`漏擋 ${JSON.stringify(name)}`);
  for (const name of [...MUST_PASS, ...EXTRA_PASS, ...LOOKALIKE_PASS, ...ACRONYM_PASS, ...SPACED_PASS, ...KNOWN_LEAK, ...KNOWN_LEAK_SPACED, ...KNOWN_LEAK_LOWER])
    if (guard.reservedNameHit(name)) wrong.push(`誤擋 ${JSON.stringify(name)}`);
  return wrong;
}

if (process.argv.includes('--table')) {
  const guard = await loadGuard();
  const rows = [['必擋', MUST_BLOCK], ['必擋（其餘禁字）', EXTRA_BLOCK], ['必擋（外觀相同／組合符號／簡繁混寫）', LOOKALIKE_BLOCK], ['必擋（小型大寫等外觀相同字母）', SMALLCAPS_BLOCK],
    ['必擋（內部獨立詞、拉丁↔中文邊界）', INTERNAL_BLOCK], ['必擋（縮寫切詞、全大寫拼接）', ACRONYM_BLOCK], ['必擋（單字母詞用非英數字隔開）', SPACED_BLOCK],
    ['必放', MUST_PASS], ['必放（相近字）', EXTRA_PASS], ['必放（希臘／西里爾／帶重音的真名）', LOOKALIKE_PASS],
    ['必放（縮寫切詞旁的相近字）', ACRONYM_PASS], ['必放（單字母詞組不成禁字）', SPACED_PASS],
    ['已知漏擋（先接受）', KNOWN_LEAK], ['已知漏擋（單字母詞前後多一個單字母，先接受）', KNOWN_LEAK_SPACED], ['已知漏擋（全小寫連寫，先接受）', KNOWN_LEAK_LOWER], ['已知誤擋（先接受）', KNOWN_FALSE_BLOCK]];
  // 看不見的字元（格式字元、組合符號）印成 U+XXXX 跳脫碼，給中控看得出測的是什麼。
  const shown = (name) => name.replace(/[\p{Cf}\p{M}]/gu, (c) => String.fromCharCode(92) + 'u' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'));
  console.log('| 類別 | 名稱 | 結果 | 命中 |\n|---|---|---|---|');
  for (const [kind, names] of rows) for (const name of names) {
    const hit = guard.reservedNameHit(name);
    console.log(`| ${kind} | \`${shown(name)}\` | ${hit ? '擋' : '放'} | ${hit ? `${hit.word}（${hit.rule}）` : '—'} |`);
  }
  process.exit(0);
}

test('設計 §3.2 必擋表全部擋下', async () => {
  const { reservedNameHit } = await loadGuard();
  for (const name of [...MUST_BLOCK, ...EXTRA_BLOCK]) assert.ok(reservedNameHit(name), `應擋 ${JSON.stringify(name)}`);
});

test('設計 §3.2 必放表全部放行（Sigma、Contest 不誤擋）', async () => {
  const { reservedNameHit } = await loadGuard();
  for (const name of [...MUST_PASS, ...EXTRA_PASS]) assert.equal(reservedNameHit(name), null, `應放 ${JSON.stringify(name)}`);
});

test('外觀相同的字母、土耳其 İ、組合符號、簡繁混寫都擋；希臘／西里爾真名與重音字不誤擋', async () => {
  const { reservedNameHit } = await loadGuard();
  for (const name of [...LOOKALIKE_BLOCK, ...SMALLCAPS_BLOCK, ...INTERNAL_BLOCK]) assert.ok(reservedNameHit(name), `應擋 ${JSON.stringify(name)}`);
  for (const name of LOOKALIKE_PASS) assert.equal(reservedNameHit(name), null, `應放 ${JSON.stringify(name)}`);
});

test('縮寫切詞：GMTest、GMTEST 擋；GMail、testuser1 等沒有邊界的連寫照放', async () => {
  const { reservedNameHit } = await loadGuard();
  for (const name of ACRONYM_BLOCK) assert.ok(reservedNameHit(name), `應擋 ${JSON.stringify(name)}`);
  for (const name of ACRONYM_PASS) assert.equal(reservedNameHit(name), null, `應放 ${JSON.stringify(name)}`);
});

test('單字母詞用非英數字隔開（G_M、T_E_S_T）擋；組不成禁字的照放', async () => {
  const { reservedNameHit } = await loadGuard();
  for (const name of SPACED_BLOCK) assert.ok(reservedNameHit(name), `應擋 ${JSON.stringify(name)}`);
  for (const name of SPACED_PASS) assert.equal(reservedNameHit(name), null, `應放 ${JSON.stringify(name)}`);
});

test('已知漏擋與誤擋照設計先接受，行為固定', async () => {
  const { reservedNameHit } = await loadGuard();
  for (const name of [...KNOWN_LEAK, ...KNOWN_LEAK_SPACED, ...KNOWN_LEAK_LOWER]) assert.equal(reservedNameHit(name), null, name);
  for (const name of KNOWN_FALSE_BLOCK) assert.ok(reservedNameHit(name), name);
});

test('禁字表涵蓋設計列的每一個字', async () => {
  const { RESERVED_WORDS, RESERVED_CJK_WORDS } = await loadGuard();
  assert.deepEqual([...RESERVED_WORDS].sort(),
    ['admin', 'gamemaster', 'gate2', 'gm', 'jobtest', 'test', 'tester', 'testing'].sort());
  assert.deepEqual([...RESERVED_CJK_WORDS].sort(), ['測試', '测试', '管理員', '管理员', '客服', '官方'].sort());
});

test('錯誤訊息照設計白話文案；GM、test 是舉例，不含錯誤代碼', async () => {
  const { RESERVED_NAME_MESSAGE } = await loadGuard();
  assert.equal(RESERVED_NAME_MESSAGE, '名稱不能使用保留字（例如 GM、測試、test）');
  assert.doesNotMatch(RESERVED_NAME_MESSAGE, /RESERVED|NAME|_/);
  assert.deepEqual(RESERVED_NAME_MESSAGE.match(/[A-Za-z]+/g), ['GM', 'test']);
});

test('空值與非字串不擋也不丟例外（格式檢查另由既有規則負責）', async () => {
  const { reservedNameHit } = await loadGuard();
  for (const value of ['', null, undefined, 42]) assert.equal(reservedNameHit(value), null);
});

// 變異：每一條都要讓上面的表失敗，證明表真的量得到該規則。
const MUTATIONS = [
  ['拿掉邊界判斷（開頭／結尾不看下一字）', /const boundaryAt = [^\n]*\n/, 'const boundaryAt = () => true;\n', /誤擋 "Contest"/],
  ['拿掉相容正規化（NFKD／NFKC 換成 NFD／NFC，全形不轉半形）',
    /\.normalize\('NFKD'\)(\.replace\(\/\\p\{M\}\/gu, ''\))\.normalize\('NFKC'\)/, ".normalize('NFD')$1.normalize('NFC')", /漏擋 "Ｇｍ"/],
  ['拿掉小寫→大寫切詞', /\n\s*if \(!prev\.upper && cur\.upper\) return true;/, '', /漏擋 "SigmaGM"/],
  ['拿掉 \\p{Cf} 移除', /\.replace\(\/\\p\{Cf\}\/gu, ''\)/, '', /漏擋 "te\u200Bst"/],
  ['拿掉外觀相同字母的對照', /\n\s*ch = CONFUSABLE\.get\(ch\) \?\? ch;/, '', /漏擋 "G\u039C"/],
  ['拿掉組合符號移除（NFKD 後）', /\.normalize\('NFKD'\)\.replace\(\/\\p\{M\}\/gu, ''\)/, '', /漏擋 "ADM\u0130N"/],
  ['拿掉簡繁對照', /\n\s*ch = CJK_VARIANT\.get\(ch\) \?\? ch;/, '', /漏擋 "测試"/],
  ['拿掉獨立詞相等（只剩開頭／結尾）', /\n\s*if \(tokens\.some\(\(token\) => token\.text === word\)\) return [^\n]*/, '', /漏擋 "a_gm_b"/],
  ['拿掉不同字類之間的邊界（拉丁↔中文、字母↔數字）', /\n\s*if \(prev\.kind !== cur\.kind\) return true;/, '', /漏擋 "中gm"/],
  ['拿掉縮寫切詞（大寫＋大寫小寫）', /\n\s*if \(prev\.upper && cur\.upper && next[^\n]*/, '', /漏擋 "GMTest"/],
  ['拿掉全大寫拼接', /\n\s*if \(token\.kind === 'alpha' && token\.allUpper[^\n]*/, '', /漏擋 "GMTEST"/],
  ['拿掉單字母詞隔開', /\n\s*if \(RESERVED_WORDS\.includes\(run\.text\)\)[^\n]*/, '', /漏擋 "G_M"/],
  ['全大寫拼接放寬到小寫（gmtest 也擋）', /token\.kind === 'alpha' && token\.allUpper && /, "token.kind === 'alpha' && ", /誤擋 "gmtest"/],
  ['單字母詞隔開放寬到前後多一個單字母也擋（X_G_M）', /RESERVED_WORDS\.includes\(run\.text\)/, 'RESERVED_WORDS.some((word) => run.text.includes(word))', /誤擋 "X_G_M"/],
  ['拿掉中文開頭／結尾比對', /\n\s*if \(token\.text\.startsWith\(folded\) \|\| token\.text\.endsWith\(folded\)\)[^\n]*/, '', /漏擋 "測試員"/],
];
for (const [label, from, to, expected] of MUTATIONS) {
  test(`變異：${label} → 對照表 FAIL`, async () => {
    const source = readFileSync(modulePath, 'utf8');
    const mutated = source.replace(from, to);
    assert.notEqual(mutated, source, `變異點不存在：${label}`);
    const wrong = sweep(await loadGuard(mutated));
    assert.ok(wrong.length > 0, `${label} 沒被抓到`);
    assert.match(wrong.join('\n'), expected);
  });
}
