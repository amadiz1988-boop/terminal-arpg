// G8L-211 測試工具 P1（DESIGN v3 §3.2，使用者 2026-10-18 定案）：公開註冊帳號名與角色名的保留字。
// 只用在新註冊與建角；既有帳號角色不動；測試工具走自己的建立路徑不受此限。
// 禁字只防冒充，不是隔離邊界：is_test 只由伺服器的測試身分建立路徑寫入，不看名稱。
// 純 CPU、0 句 SQL。禁字表就在這個檔案；要增減請附必擋／必放表的測試。
export const RESERVED_NAME_MESSAGE = '名稱不能使用保留字（例如 GM、測試、test）';
// 拉丁字：整個詞相等、或名稱以它開頭／結尾且接著是詞邊界才擋（Sigma、Contest 不擋）。
// jobtest、gate2 是舊測試工具前綴。
export const RESERVED_WORDS = Object.freeze(['gm', 'gamemaster', 'test', 'tester', 'testing', 'admin', 'jobtest', 'gate2']);
// 中日韓字：連續的中文段落以它開頭或結尾就擋（測試員、小測試；小測試員先接受漏擋）。
export const RESERVED_CJK_WORDS = Object.freeze(['測試', '测试', '管理員', '管理员', '客服', '官方']);

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

function kindOf(ch) {
  if (CJK.test(ch)) return 'cjk';
  if (/\p{N}/u.test(ch)) return 'digit';
  if (/\p{L}/u.test(ch)) return 'alpha';
  if (/\p{M}/u.test(ch)) return 'mark';
  return 'other';
}

// 每個字元各自 NFKC（全形→半形），大小寫用正規化後、轉小寫前的字判斷。
function nameUnits(name) {
  const units = [];
  for (const original of name.replace(/\p{Cf}/gu, '')) {
    for (const ch of original.normalize('NFKC')) {
      let kind = kindOf(ch);
      if (kind === 'mark') kind = units.at(-1)?.kind ?? 'other';
      const upper = ch !== ch.toLowerCase();
      for (const lower of ch.toLowerCase()) units.push({ ch: lower, kind, upper });
    }
  }
  return units;
}

// 切詞邊界：非英數字、字母↔數字、拉丁↔中日韓、小寫→大寫（SigmaGM → sigma｜gm）。
function boundaryBetween(prev, cur) {
  if (prev.kind === 'other' || cur.kind === 'other') return true;
  if (prev.kind !== cur.kind) return true;
  if (prev.kind === 'alpha') {
    if (!prev.upper && cur.upper) return true;
  }
  return false;
}

export function reservedNameHit(name) {
  if (typeof name !== 'string' || name === '') return null;
  const units = nameUnits(name);
  const chars = units.map((u) => u.ch);
  const boundaryAt = (i) => i <= 0 || i >= units.length || boundaryBetween(units[i - 1], units[i]);
  const tokens = [];
  let current = '';
  units.forEach((unit, i) => {
    if (i > 0 && boundaryBetween(units[i - 1], unit) && current) { tokens.push(current); current = ''; }
    if (unit.kind !== 'other') current += unit.ch;
  });
  if (current) tokens.push(current);
  for (const word of RESERVED_WORDS) {
    if (tokens.includes(word)) return { word, rule: '獨立詞' };
    const end = units.length - word.length;
    if (chars.slice(0, word.length).join('') === word && boundaryAt(word.length)) return { word, rule: '開頭' };
    if (end > 0 && chars.slice(end).join('') === word && boundaryAt(end)) return { word, rule: '結尾' };
  }
  for (const word of RESERVED_CJK_WORDS) {
    for (const token of tokens) {
      if (token.startsWith(word) || token.endsWith(word)) return { word, rule: token === word ? '獨立詞' : '中文開頭或結尾' };
    }
  }
  return null;
}
