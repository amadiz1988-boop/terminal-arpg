// Borrowed: Legacy DBManager.js:2895-2900 reads identifiedDescriptionName (an array of lines) from the same iteminfo row as the name;
// UI/Components/ItemInfo/ItemInfo.js:264 shows it. Here only the Taiwan table (tables[0]) is read: players see zh-Hant only,
// so a Korean/English/untranslated description is "no description" and the screen keeps its fallback text.
const HAN = /[㐀-鿿]/u, HANGUL = /[가-힯ᄀ-ᇿ㄰-㆏]/u;
const plain = line => line.replace(/\^[0-9a-fA-F]{6}/gu, '').trim();

// Lines dropped: the "_" divider (client art) and the weight line (the weight system is retired on the web, #733).
const dropped = text => text === '' || text === '_' || /^重量\s*[:：]/u.test(text);

export function locateDescription(itemId, tables) {
  const { table, decode } = tables[0] ?? {};
  const raw = table?.get(itemId)?.get('identifiedDescriptionName');
  if (!(raw instanceof Map)) return null;
  const lines = [...raw.entries()].sort((a, b) => a[0] - b[0])
    .map(([, value]) => decode.decode(Buffer.from(value, 'latin1')).replace(/\s+$/u, ''))
    .filter(line => !dropped(plain(line)));
  const text = lines.map(plain).join('\n');
  return HAN.test(text) && !HANGUL.test(text) ? lines : null;
}
