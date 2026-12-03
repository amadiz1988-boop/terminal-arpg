// Borrowed: Legacy DBManager.js:2895-2900 reads identifiedDescriptionName (an array of lines) from the same iteminfo row as the name;
// UI/Components/ItemInfo/ItemInfo.js:264 shows it. Here only the Taiwan table (tables[0]) is read: players see zh-Hant only,
// so a Korean/English/untranslated description is "no description" and the screen keeps its fallback text.
const HAN = /[㐀-鿿]/u, HANGUL = /[가-힯ᄀ-ᇿ㄰-㆏]/u;
const plain = line => line.replace(/\^[0-9a-fA-F]{6}/gu, '').trim();

// The weight system is retired on the web (#733), so a "重量 : N" fragment is cut wherever it sits (line start, middle, end; half/full-width
// colon, any spaces, colour codes around the number). A word glued to the line start in front of it ("本箱重量 : 10") goes too; prose that
// merely says 重量 (no colon + number) stays. Colour codes the cut leaves behind (empty runs, trailing codes) and separators left dangling
// at either end are cleaned so the line never starts or ends on one.
const CODE = String.raw`(?:\^[0-9a-fA-F]{6})`;
const WEIGHT = new RegExp(String.raw`(?:^[^\s^:：]*${CODE}*)?重量\s*[:：]\s*(?:\^[0-9a-fA-F]{5,6}\s*)*[0-9][0-9,.]*${CODE}?|重量\s*[:：]\s*\^[0-9a-fA-F]{5,6}${CODE}?`, 'gu');
const EDGE = String.raw`[\s,，、;；/|·:：]`;
export function stripWeight(line) {
  if (!new RegExp(WEIGHT.source, 'u').test(line)) return line;
  return line.replace(WEIGHT, '')
    .replace(new RegExp(String.raw`(?:${CODE}\s*)+(?=${CODE}|$)`, 'gu'), '')
    .replace(new RegExp(`^${EDGE}+`, 'u'), '')
    .replace(new RegExp(`${EDGE}+((?:${CODE})*)$`, 'u'), '$1');
}

// Lines dropped: the "_" divider (client art) and anything the weight cut leaves empty.
const dropped = text => text === '' || text === '_';

export function locateDescription(itemId, tables) {
  const { table, decode } = tables[0] ?? {};
  const raw = table?.get(itemId)?.get('identifiedDescriptionName');
  if (!(raw instanceof Map)) return null;
  const lines = [...raw.entries()].sort((a, b) => a[0] - b[0])
    .map(([, value]) => stripWeight(decode.decode(Buffer.from(value, 'latin1')).replace(/\s+$/u, '')))
    .filter(line => !dropped(plain(line)));
  const text = lines.map(plain).join('\n');
  return HAN.test(text) && !HANGUL.test(text) ? lines : null;
}
