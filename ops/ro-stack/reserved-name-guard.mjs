// G8L-211 測試工具 P1（DESIGN v3 §3.2，使用者 2026-10-18 定案）：公開註冊帳號名與角色名的保留字。
// 只用在新註冊與建角；既有帳號角色不動；測試工具走本機開發註冊（之後是 P4 的測試身分建立路徑）不受此限。
// 禁字只防冒充，不是隔離邊界：is_test 不看名稱；公開註冊一律 0，1 只由伺服器端測試身分建立路徑寫入（P4，尚未上線）。
// 純 CPU、0 句 SQL。禁字表就在這個檔案；要增減請附必擋／必放表的測試。
export const RESERVED_NAME_MESSAGE = '名稱不能使用保留字（例如 GM、測試、test）';
// 拉丁字：整個詞相等、或名稱以它開頭／結尾且接著是詞邊界才擋（Sigma、Contest 不擋）。
// jobtest、gate2 是舊測試工具前綴。
export const RESERVED_WORDS = Object.freeze(['gm', 'gamemaster', 'test', 'tester', 'testing', 'admin', 'jobtest', 'gate2']);
// 中日韓字：連續的中文段落以它開頭或結尾就擋（測試員、小測試；小測試員先接受漏擋）。
export const RESERVED_CJK_WORDS = Object.freeze(['測試', '测试', '管理員', '管理员', '客服', '官方']);

// 外觀和拉丁字母一樣的希臘、西里爾字母與拉丁 ɡ、ı，大小寫各自對應（大小寫還要拿來切詞）。
const CONFUSABLE = new Map([
  // 希臘大寫 Α Β Ε Ζ Η Ι Κ Μ Ν Ο Ρ Τ Υ Χ；小寫 α ι ν ο
  [0x391, 'A'], [0x392, 'B'], [0x395, 'E'], [0x396, 'Z'], [0x397, 'H'], [0x399, 'I'], [0x39a, 'K'],
  [0x39c, 'M'], [0x39d, 'N'], [0x39f, 'O'], [0x3a1, 'P'], [0x3a4, 'T'], [0x3a5, 'Y'], [0x3a7, 'X'],
  [0x3b1, 'a'], [0x3b9, 'i'], [0x3bd, 'v'], [0x3bf, 'o'],
  // 西里爾大寫 А В Е К М Н О Р С Т Х Ѕ І Ј；小寫 а е о р с у х ѕ і ј ԁ
  [0x410, 'A'], [0x412, 'B'], [0x415, 'E'], [0x41a, 'K'], [0x41c, 'M'], [0x41d, 'H'], [0x41e, 'O'],
  [0x420, 'P'], [0x421, 'C'], [0x422, 'T'], [0x425, 'X'], [0x405, 'S'], [0x406, 'I'], [0x408, 'J'],
  [0x430, 'a'], [0x435, 'e'], [0x43e, 'o'], [0x440, 'p'], [0x441, 'c'], [0x443, 'y'], [0x445, 'x'],
  [0x455, 's'], [0x456, 'i'], [0x458, 'j'], [0x501, 'd'],
  // 拉丁 ɡ（單層 g）、ı（無點 i）
  [0x261, 'g'], [0x131, 'i'],
  // 小型大寫（花式字產生器常見，是字母，角色名格式允許）：ᴀ ʙ ᴄ ᴅ ᴇ ɢ ʜ ɪ ᴊ ᴋ ʟ ᴍ ɴ ᴏ ᴘ ʀ ꜱ ᴛ ᴜ ᴠ ᴡ ʏ ᴢ
  [0x1d00, 'a'], [0x299, 'b'], [0x1d04, 'c'], [0x1d05, 'd'], [0x1d07, 'e'], [0x262, 'g'], [0x29c, 'h'], [0x26a, 'i'],
  [0x1d0a, 'j'], [0x1d0b, 'k'], [0x29f, 'l'], [0x1d0d, 'm'], [0x274, 'n'], [0x1d0f, 'o'], [0x1d18, 'p'], [0x280, 'r'],
  [0xa731, 's'], [0x1d1b, 't'], [0x1d1c, 'u'], [0x1d20, 'v'], [0x1d21, 'w'], [0x28f, 'y'], [0x1d22, 'z'],
  // 其餘：西里爾 Ԁ（大寫 Komi De）、м；拉丁 ɑ、ɩ
  [0x500, 'D'], [0x43c, 'm'], [0x251, 'a'], [0x269, 'i'],
].map(([code, latin]) => [String.fromCodePoint(code), latin]));
// 禁字裡的簡繁混寫（测試、測试、管理员工）：比對前統一成繁體。
const CJK_VARIANT = new Map([['测', '測'], ['试', '試'], ['员', '員']]);
const foldCjk = (text) => [...text].map((ch) => CJK_VARIANT.get(ch) ?? ch).join('');

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

function kindOf(ch) {
  if (CJK.test(ch)) return 'cjk';
  if (/\p{N}/u.test(ch)) return 'digit';
  if (/\p{L}/u.test(ch)) return 'alpha';
  return 'other';
}

// 逐字：NFKD 後拿掉組合符號（İ、é、U+0338、變體選擇符），再 NFKC（全形→半形、韓文重組），
// 再換掉外觀相同的字母；大小寫用換完、轉小寫前的字判斷。
function nameUnits(name) {
  const units = [];
  for (const original of name.replace(/\p{Cf}/gu, '')) {
    for (let ch of original.normalize('NFKD').replace(/\p{M}/gu, '').normalize('NFKC')) {
      ch = CONFUSABLE.get(ch) ?? ch;
      ch = CJK_VARIANT.get(ch) ?? ch;
      const kind = kindOf(ch);
      const upper = ch !== ch.toLowerCase();
      for (const lower of ch.toLowerCase()) units.push({ ch: lower, kind, upper });
    }
  }
  return units;
}

// 切詞邊界：非英數字、字母↔數字、拉丁↔中日韓、小寫→大寫（SigmaGM → sigma｜gm）、
// 縮寫（大寫＋大寫小寫，GMTest → GM｜Test；GMaster 仍是 G｜Master）。
function boundaryBetween(prev, cur, next) {
  if (prev.kind === 'other' || cur.kind === 'other') return true;
  if (prev.kind !== cur.kind) return true;
  if (prev.kind === 'alpha') {
    if (!prev.upper && cur.upper) return true;
    if (prev.upper && cur.upper && next && next.kind === 'alpha' && !next.upper) return true;
  }
  return false;
}

// 整段能不能完全拆成禁字（GMTEST → gm＋test）。
function spellsOnlyReservedWords(text) {
  const reachable = [true];
  for (let end = 1; end <= text.length; end++) {
    reachable[end] = RESERVED_WORDS.some((word) => end >= word.length && reachable[end - word.length] && text.slice(end - word.length, end) === word);
  }
  return reachable[text.length];
}

export function reservedNameHit(name) {
  if (typeof name !== 'string' || name === '') return null;
  const units = nameUnits(name);
  const chars = units.map((u) => u.ch);
  const boundaryAt = (i) => i <= 0 || i >= units.length || boundaryBetween(units[i - 1], units[i], units[i + 1]);
  const tokens = [];
  let current = null;
  units.forEach((unit, i) => {
    if (i > 0 && boundaryBetween(units[i - 1], unit, units[i + 1]) && current) { tokens.push(current); current = null; }
    if (unit.kind === 'other') return;
    if (!current) current = { text: '', kind: unit.kind, allUpper: true, sepBefore: i > 0 && units[i - 1].kind === 'other' };
    current.text += unit.ch;
    if (!unit.upper) current.allUpper = false;
  });
  if (current) tokens.push(current);
  for (const word of RESERVED_WORDS) {
    if (tokens.some((token) => token.text === word)) return { word, rule: '獨立詞' };
    const end = units.length - word.length;
    if (chars.slice(0, word.length).join('') === word && boundaryAt(word.length)) return { word, rule: '開頭' };
    if (end > 0 && chars.slice(end).join('') === word && boundaryAt(end)) return { word, rule: '結尾' };
  }
  // 全大寫連寫整段由禁字拼成（GMTEST）；沒有邊界的其他連寫（testuser1、TESTCON）照設計放行。
  for (const token of tokens) {
    if (token.kind === 'alpha' && token.allUpper && spellsOnlyReservedWords(token.text)) return { word: token.text, rule: '全大寫拼接' };
  }
  // 非英數字隔開的連續單字母詞（G_M、T_E_S_T）：隔開去掉後正好是禁字。
  const singleLetterRuns = [];
  for (const token of tokens) {
    const single = token.kind === 'alpha' && token.text.length === 1;
    if (single && token.sepBefore && singleLetterRuns.length && singleLetterRuns.at(-1).open) singleLetterRuns.at(-1).text += token.text;
    else singleLetterRuns.push({ text: single ? token.text : '', open: single });
    if (!single) singleLetterRuns.at(-1).open = false;
  }
  for (const run of singleLetterRuns) {
    if (RESERVED_WORDS.includes(run.text)) return { word: run.text, rule: '單字母隔開' };
  }
  for (const word of RESERVED_CJK_WORDS) {
    const folded = foldCjk(word);
    for (const token of tokens) {
      if (token.text.startsWith(folded) || token.text.endsWith(folded)) return { word, rule: token.text === folded ? '獨立詞' : '中文開頭或結尾' };
    }
  }
  return null;
}
