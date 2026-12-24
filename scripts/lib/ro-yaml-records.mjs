// The existing rAthena map-info parser, shared with the World Map teleport
// source index. This narrow reader tolerates upstream duplicate YAML keys.
// With includeDrops, mob_db `Drops` and `MvpDrops` (the MVP reward) are read
// by section into separate lists; otherwise both stay empty.
export function parseYamlRecords(text, includeDrops = false) {
  const records = [];
  let record = null;
  let drop = null;
  let section = '';
  for (const raw of text.split(/\r?\n/)) {
    let match = raw.match(/^  - Id: (\d+)\s*$/);
    if (match) {
      record = { Id: Number(match[1]), Drops: [], MvpDrops: [] };
      records.push(record);
      drop = null;
      section = '';
      continue;
    }
    if (!record || /^\s*#/.test(raw)) continue;
    match = raw.match(/^    ([A-Za-z][A-Za-z0-9]*):\s*(.*?)\s*$/);
    if (match) {
      drop = null;
      if (match[1] === 'Drops' || match[1] === 'MvpDrops') {
        section = match[1];
        continue;
      }
      if (match[1] === 'Modes') {
        record.Modes = {};
        section = 'Modes';
        continue;
      }
      record[match[1]] = /^\d+$/.test(match[2]) ? Number(match[2]) : match[2];
      section = '';
      continue;
    }
    match = raw.match(/^      ([A-Za-z][A-Za-z0-9]*):\s*(true|false)\s*$/);
    if (match && section === 'Modes') {
      record.Modes[match[1]] = match[2] === 'true';
      continue;
    }
    if (!includeDrops) continue;
    match = raw.match(/^      - Item:\s*(\S+)\s*$/);
    if (match) {
      drop = section === 'Drops' || section === 'MvpDrops' ? { Item: match[1] } : null;
      if (drop) record[section].push(drop);
      continue;
    }
    // G8L-105 inline Zeny row (Native mob.cpp:4972; only in Drops): kept apart in record.Zeny so Drops stays items only.
    match = raw.match(/^      - Zeny:\s*(\d+)\b/);
    if (match) {
      drop = section === 'Drops' ? { Zeny: Number(match[1]) } : null;
      if (drop) (record.Zeny ??= []).push(drop);
    }
    match = raw.match(/^        Rate:\s*(\d+)\s*$/);
    if (match && drop) drop.Rate = Number(match[1]);
  }
  return records;
}

export function rathenaFarmMonsterFlags(mob) {
  const isMvp = Number(mob?.MvpExp ?? 0) > 0;
  const isBoss = isMvp || mob?.Class === 'Boss';
  const isResource = mob?.Modes?.IgnoreMagic === true &&
    mob?.Modes?.IgnoreMelee === true &&
    mob?.Modes?.IgnoreMisc === true &&
    mob?.Modes?.IgnoreRanged === true;
  return { isMvp, isBoss, isResource };
}

// G8L-211 TW monsters: the mob_db files map-server loads in Renewal, in load order — db/re/mob_db.yml, db/import/mob_db.yml and that file's own
// Footer Imports (rAthena db/mob_db.yml Footer Imports; YamlDatabase::parseImports src/common/database.cpp:229 follows each imported file's Footer).
// read(path) -> text, or null when the file is absent. Later records win in a Map built from the joined text, as a later import overrides.
export async function readMobDbText(read) {
  const texts = [];
  for (const path of ['db/re/mob_db.yml', 'db/import/mob_db.yml']) {
    const text = await read(path);
    if (text === null || text === undefined) continue;
    texts.push(text);
    if (path !== 'db/import/mob_db.yml') continue;
    const footer = text.slice(text.search(/^Footer:/m) >= 0 ? text.search(/^Footer:/m) : text.length);
    for (const m of footer.matchAll(/^ {2}- Path: (\S+)(?:\r?\n {4}Mode: (\S+))?/gm)) {
      if (m[2] && m[2] !== 'Renewal') continue;
      const imported = await read(m[1]);
      if (imported !== null && imported !== undefined) texts.push(imported);
    }
  }
  return texts.join('\n');
}

// G8L-211 TW monster cards (Native tools/tw-monsters/cards.csv → db/import/item_db_tw_cards.yml): Etc in item_db so that no RO slot, card synthesis or
// gacha exchange takes them; for the player they are cards. `read(path)` may fail on a Native without the file: no TW cards then.
export async function readTwCardRows(read) {
  const text = await Promise.resolve(read('db/import/item_db_tw_cards.yml')).catch(() => '');
  return parseYamlRecords(text ?? '').map((row) => ({ ...row, Type: 'Card' }));
}
