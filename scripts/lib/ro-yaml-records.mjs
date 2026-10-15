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
