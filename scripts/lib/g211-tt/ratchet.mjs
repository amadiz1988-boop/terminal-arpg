// G8L-211 TT: the ratchet. Legacy is a debt with a deadline: the number of legacy rows only goes down, a deadline only moves
// earlier, a row's legacy reasons only get fewer, a wired row never goes back, a new row starts wired, nothing live is deleted.
// `base` is the same snapshot taken from origin/main (ratchet-base.mjs); with no base there is no check (the caller fails).
import { mutant } from './mutant.mjs';

const copy = entry => ({ ...entry, legacy: [...(entry.legacy ?? [])] });
// rows: command rows; regs: { fields, codes, pending, serverOnly } (scripts/g211-tt/registers.mjs).
export function snapshotOf(rows, regs) {
  return {
    commands: rows.map(row => ({ id: row.id, route: `${row.method} ${row.path}`, status: row.status, until: row.until ?? null, legacy: [...(row.legacy ?? [])] })),
    fields: (regs.fields ?? []).map(copy), codes: (regs.codes ?? []).map(copy),
    pending: (regs.pending ?? []).map(entry => ({ ...entry })), serverOnly: [...(regs.serverOnly ?? [])],
  };
}

export function checkRatchet({ current, base, today, routeAlive = () => true }) {
  const failures = [];
  const weak = mutant('M18');
  const later = (a, b) => a !== null && b !== null && a > b;
  const compareGroup = (kind, now, was, keyOf, label) => {
    const wasByKey = new Map(was.map(entry => [keyOf(entry), entry]));
    for (const entry of now) {
      const key = keyOf(entry), prior = wasByKey.get(key);
      if (!prior) { if (!weak) failures.push(`RATCHET_NEW_LEGACY:${label(entry)} is a new legacy ${kind}; new entries start wired`); continue; }
      if (!weak && later(entry.until ?? null, prior.until ?? null)) failures.push(`RATCHET_UNTIL_LATER:${label(entry)} ${prior.until} -> ${entry.until}`);
      const added = (entry.legacy ?? []).filter(reason => !(prior.legacy ?? []).includes(reason));
      if (added.length) failures.push(`RATCHET_REASON_ADDED:${label(entry)} ${added.join(',')}`);
    }
  };
  // commands
  const wasCommands = new Map(base.commands.map(row => [row.id, row]));
  const nowCommands = new Map(current.commands.map(row => [row.id, row]));
  for (const row of current.commands) {
    const prior = wasCommands.get(row.id);
    if (!prior) { if (row.status !== 'wired' && !weak) failures.push(`RATCHET_NEW_LEGACY:${row.id} is a new row; new rows start wired`); continue; }
    if (prior.status === 'wired' && row.status !== 'wired') { failures.push(`RATCHET_DOWNGRADE:${row.id} wired -> legacy`); continue; }
    if (row.status !== 'legacy') continue;
    if (!weak && later(row.until, prior.until)) failures.push(`RATCHET_UNTIL_LATER:${row.id} ${prior.until} -> ${row.until}`);
    const added = row.legacy.filter(reason => !prior.legacy.includes(reason));
    if (added.length) failures.push(`RATCHET_REASON_ADDED:${row.id} ${added.join(',')}`);
  }
  for (const prior of base.commands) if (!nowCommands.has(prior.id) && routeAlive(prior.route)) failures.push(`ROW_DELETED_LIVE:${prior.id} (${prior.route}) still exists`);
  const legacyCount = snapshot => snapshot.commands.filter(row => row.status === 'legacy').length;
  if (!weak && legacyCount(current) > legacyCount(base)) failures.push(`RATCHET_LEGACY_UP:commands ${legacyCount(base)} -> ${legacyCount(current)}`);
  // fields / codes / pending files
  compareGroup('field group', current.fields, base.fields, entry => entry.scope, entry => `fields:${entry.scope}`);
  compareGroup('code group', current.codes, base.codes, entry => entry.scope, entry => `codes:${entry.scope}`);
  compareGroup('pending file', current.pending, base.pending, entry => entry.file, entry => `pending:${entry.file}`);
  for (const group of ['fields', 'codes']) if (!weak && current[group].length > base[group].length) failures.push(`RATCHET_LEGACY_UP:${group} ${base[group].length} -> ${current[group].length}`);
  // command-actions.json going from pending to pinned is the one moment the list may be seeded.
  const seeded = base.pending.some(entry => entry.file === 'command-actions.json') && !current.pending.some(entry => entry.file === 'command-actions.json');
  const extra = seeded ? [] : current.serverOnly.filter(action => !base.serverOnly.includes(action));
  if (extra.length) failures.push(`RATCHET_SERVER_ONLY_UP:${extra.join(',')}`);
  // deadlines
  const dated = [...current.commands.filter(row => row.status === 'legacy').map(row => [row.id, row.until]),
    ...current.fields.map(entry => [`fields:${entry.scope}`, entry.until]), ...current.codes.map(entry => [`codes:${entry.scope}`, entry.until]),
    ...current.pending.map(entry => [`pending:${entry.file}`, entry.until])];
  for (const [label, until] of dated) if (until && until < today) failures.push(`LEGACY_EXPIRED:${label} until=${until} today=${today}`);
  return failures;
}
