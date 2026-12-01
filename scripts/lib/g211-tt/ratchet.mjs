// G8L-211 TT: the ratchet. Legacy is a debt with a deadline: the number of legacy rows only goes down, a deadline only moves
// earlier, a row's legacy reasons only get fewer, a wired row never goes back, a new row starts wired, nothing live is deleted.
// `base` is the same snapshot taken from origin/main (ratchet-base.mjs); with no base there is no check (the caller fails).
import { mutant } from './mutant.mjs';
import { ownerPacksOf } from './deadlines.mjs';

// 11/28 control lean (technical ruling): the one extension card that may move an already extended deadline, to 2027-01-31 at most.
export const CONTROL_EXTENSION = '11/28 中控 lean', CONTROL_EXTENSION_DUE = '2027-01-31';
const copy = entry => ({ ...entry, legacy: [...(entry.legacy ?? [])] });
// rows: command rows; regs: { fields, codes, pending, serverOnly } (scripts/g211-tt/registers.mjs); rules: { packageDue, reasonOwner }
// (command-table.mjs). `packs` = the packs whose due date the row's deadline stands on; `packages` = PACKAGE_DUE as it is now.
export function snapshotOf(rows, regs, rules = {}) {
  return {
    commands: rows.map(row => ({ id: row.id, route: `${row.method} ${row.path}`, status: row.status, until: row.until ?? null, legacy: [...(row.legacy ?? [])],
      packs: row.status === 'legacy' ? [...new Set(ownerPacksOf(row, rules).map(([pack]) => pack))] : [] })),
    packages: Object.fromEntries(Object.entries(rules.packageDue ?? {}).map(([pack, entry]) => [pack, { due: entry.due, ...(entry.extendedBy ? { extendedBy: entry.extendedBy } : {}) }])),
    fields: (regs.fields ?? []).map(copy), codes: (regs.codes ?? []).map(copy),
    pending: (regs.pending ?? []).map(entry => ({ ...entry })), serverOnly: [...(regs.serverOnly ?? [])],
    // NOT_COMMAND_ROUTES debts (queues:true): command routes without a row, found by the route scan. Same rules as a legacy group.
    // packs: the owner pack the deadline stands on, so a debt can follow an approved one-time pack extension like a command row (fix3 F7)
    queued: (regs.queued ?? []).map(entry => ({ key: entry.key, owner: entry.owner, until: entry.until, legacy: [], packs: [entry.owner] })),
  };
}

export function checkRatchet({ current, base, today, routeAlive = () => true }) {
  const failures = [];
  const weak = mutant('M18');
  // Package due dates (control ruling 1/10): only earlier. A delay is legal once per pack and only with a decision card (`extendedBy`);
  // rows that wait for an extended pack may follow it to the same day, never past the latest due date of their packs.
  const legal = new Set();
  if (base.packages && current.packages) {
    for (const [pack, now] of Object.entries(current.packages)) {
      const was = base.packages[pack];
      if (!was || now.due <= was.due) continue;
      // 11/28 control lean: one technical ruling may move any pack (even an already extended one) to CONTROL_EXTENSION_DUE and no further.
      if (now.extendedBy === CONTROL_EXTENSION && now.due <= CONTROL_EXTENSION_DUE && was.extendedBy !== CONTROL_EXTENSION) { legal.add(pack); continue; }
      if (!mutant('M27') && was.extendedBy) { failures.push(`RATCHET_DUE_EXTENDED_TWICE:${pack} ${was.due} -> ${now.due} (already extended by ${was.extendedBy}; once per pack)`); continue; }
      if (!mutant('M26') && !String(now.extendedBy ?? '').trim()) { failures.push(`RATCHET_DUE_LATER:${pack} ${was.due} -> ${now.due} without extendedBy (a DECISIONS card)`); continue; }
      legal.add(pack);
    }
  }
  const followsExtension = row => {
    const latest = (row.packs ?? []).map(pack => current.packages?.[pack]?.due).filter(Boolean).sort().at(-1);
    return (row.packs ?? []).some(pack => legal.has(pack)) && latest !== undefined && row.until <= latest;
  };
  // D63 (2026-11-04): only the overdue C2 registration may move once from 11/02 to 11/17.
  // This is not a package extension: no command, field, pending file or other code debt inherits it.
  const followsD63 = (now, was) => now.scope === 'c2-terminal-push' && now.owner === 'N-RESULT' && was.owner === now.owner
    && was.until === '2026-11-02' && !was.extendedBy && now.until === '2026-11-17' && now.extendedBy === 'D63';
  // D67 (2026-11-11): only notify-fields may move once from 11/13 to 11/27.
  // Field groups do not follow a pack extension. No other field, code, pending file or command inherits this.
  const followsD67 = (now, was) => now.scope === 'notify-fields' && now.owner === 'W6-B' && was.owner === now.owner
    && was.until === '2026-11-13' && !was.extendedBy && now.until === '2026-11-27' && now.extendedBy === 'D67';
  const followsControl = (now, was) => now.extendedBy === CONTROL_EXTENSION && was.extendedBy !== CONTROL_EXTENSION && now.until <= CONTROL_EXTENSION_DUE;
  const later = (a, b) => a !== null && b !== null && a > b;
  const compareGroup = (kind, now, was, keyOf, label, follows = () => false) => {
    const wasByKey = new Map(was.map(entry => [keyOf(entry), entry]));
    for (const entry of now) {
      const key = keyOf(entry), prior = wasByKey.get(key);
      if (!prior) { if (!weak) failures.push(`RATCHET_NEW_LEGACY:${label(entry)} is a new legacy ${kind}; new entries start wired`); continue; }
      if (!weak && later(entry.until ?? null, prior.until ?? null) && !((follows(entry, prior) || followsControl(entry, prior)) && !mutant('M59'))) failures.push(`RATCHET_UNTIL_LATER:${label(entry)} ${prior.until} -> ${entry.until}`);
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
    if (!weak && later(row.until, prior.until) && !followsExtension(row)) failures.push(`RATCHET_UNTIL_LATER:${row.id} ${prior.until} -> ${row.until}`);
    const added = row.legacy.filter(reason => !prior.legacy.includes(reason));
    if (added.length) failures.push(`RATCHET_REASON_ADDED:${row.id} ${added.join(',')}`);
  }
  for (const prior of base.commands) if (!nowCommands.has(prior.id) && routeAlive(prior.route)) failures.push(`ROW_DELETED_LIVE:${prior.id} (${prior.route}) still exists`);
  const legacyCount = snapshot => snapshot.commands.filter(row => row.status === 'legacy').length;
  if (!weak && legacyCount(current) > legacyCount(base)) failures.push(`RATCHET_LEGACY_UP:commands ${legacyCount(base)} -> ${legacyCount(current)}`);
  // fields / codes / pending files
  compareGroup('field group', current.fields, base.fields, entry => entry.scope, entry => `fields:${entry.scope}`, followsD67);
  compareGroup('code group', current.codes, base.codes, entry => entry.scope, entry => `codes:${entry.scope}`, followsD63);
  compareGroup('pending file', current.pending, base.pending, entry => entry.file, entry => `pending:${entry.file}`);
  const queuedLabel = entry => `queues:${entry.key.split(' ')[1]}`;
  compareGroup('command route without a row', current.queued ?? [], base.queued ?? [], entry => entry.key, queuedLabel, followsExtension);
  if (!weak && (current.queued ?? []).length > (base.queued ?? []).length) failures.push(`RATCHET_LEGACY_UP:queued ${(base.queued ?? []).length} -> ${(current.queued ?? []).length}`);
  for (const group of ['fields', 'codes']) if (!weak && current[group].length > base[group].length) failures.push(`RATCHET_LEGACY_UP:${group} ${base[group].length} -> ${current[group].length}`);
  // command-actions.json going from pending to pinned is the one moment the list may be seeded.
  const seeded = base.pending.some(entry => entry.file === 'command-actions.json') && !current.pending.some(entry => entry.file === 'command-actions.json');
  const extra = seeded ? [] : current.serverOnly.filter(action => !base.serverOnly.includes(action));
  if (extra.length) failures.push(`RATCHET_SERVER_ONLY_UP:${extra.join(',')}`);
  // deadlines
  const dated = [...current.commands.filter(row => row.status === 'legacy').map(row => [row.id, row.until]),
    ...current.fields.map(entry => [`fields:${entry.scope}`, entry.until]), ...current.codes.map(entry => [`codes:${entry.scope}`, entry.until]),
    ...current.pending.map(entry => [`pending:${entry.file}`, entry.until]), ...(current.queued ?? []).map(entry => [queuedLabel(entry), entry.until])];
  for (const [label, until] of dated) if (until && until < today) failures.push(`LEGACY_EXPIRED:${label} until=${until} today=${today}`);
  return failures;
}
