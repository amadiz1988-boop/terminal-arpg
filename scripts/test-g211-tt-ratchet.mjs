// G8L-211 TT-W: the ratchet and the pinned Native copies, on the REAL table. Baseline = the same files on origin/main
// (`git show`, like P-GUARD); a ref that cannot be resolved FAILS (CI fetches it first); while origin/main has no command table
// yet (the first merge) the committed pins/initial-ratchet.json is the baseline. G211_TT_BASE_REF / G211_TT_TODAY override for tests.
// Prefixes: RATCHET_* LEGACY_EXPIRED: ROW_DELETED_LIVE: PIN_* DOCS_MISSING:
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { COMMAND_TABLE, PACKAGE_DUE, REASON_OWNER } from '../ops/ro-stack/command-table.mjs';
import { FIELD_GROUPS, CODE_GROUPS, PENDING, SERVER_ONLY, NOT_COMMAND_ROUTES } from './g211-tt/registers.mjs';
import { snapshotOf, checkRatchet } from './lib/g211-tt/ratchet.mjs';
import { verifyManifest, compareWithNative } from './lib/g211-tt/pins.mjs';
import { loadBaseSnapshot, today } from './lib/g211-tt/base-ref.mjs';
import { readNativeFiles, CONTRACT_FILES } from './g211-tt/sync-native-contract.mjs';
import { readRepo, routeBlock } from './lib/g211-tt/dashboard-slice.mjs';

test('D63: only the approved C2 registration gets one extension, keeps its owner and expires after 11/17', () => {
  const debt = { scope: 'c2-terminal-push', owner: 'N-RESULT', status: 'legacy', until: '2026-11-02', legacy: ['no-command-frame'] };
  const snapshot = codes => ({ commands: [], fields: [], codes, pending: [], serverOnly: [] });
  const base = snapshot([debt]);
  const extended = { ...debt, until: '2026-11-17', extendedBy: 'D63' };
  const check = (entry, prior = base, today = '2026-11-04') => checkRatchet({ current: snapshot([entry]), base: prior, today });
  assert.deepEqual(check(extended), [], 'D63_EXTENSION: the approved C2 extension must be accepted');
  assert.deepEqual(check(extended, snapshot([extended]), '2026-11-17'), []);
  assert.deepEqual(check(extended, snapshot([extended]), '2026-11-18'), ['LEGACY_EXPIRED:codes:c2-terminal-push until=2026-11-17 today=2026-11-18']);
  for (const entry of [
    { ...extended, extendedBy: undefined }, { ...extended, extendedBy: 'D64' },
    { ...extended, until: '2026-11-18' }, { ...extended, owner: 'J1' },
    { ...extended, scope: 'another-code-group' },
  ]) assert.notDeepEqual(check(entry), [], `D63_EXTENSION: refuse ${JSON.stringify(entry)}`);
  assert.notDeepEqual(check({ ...extended, until: '2026-11-18', extendedBy: 'D64' }, snapshot([extended])), [], 'D63_EXTENSION: never extend twice');
  assert.notDeepEqual(check(extended, snapshot([{ ...debt, extendedBy: 'D62' }])), [], 'D63_EXTENSION: a prior extension cannot be replaced');
  assert.notDeepEqual(check(extended, snapshot([{ ...debt, until: '2026-11-03' }])), [], 'D63_EXTENSION: only the 11/02 debt was approved');
  assert.notDeepEqual(check({ ...extended, owner: 'J1' }, snapshot([{ ...debt, owner: 'J1' }])), [], 'D63_EXTENSION: another owner cannot inherit the approval');
  assert.notDeepEqual(check(extended, snapshot([{ ...debt, owner: 'J1' }])), [], 'D63_EXTENSION: the original owner must be retained');
  assert.notDeepEqual(check({ ...extended, scope: 'another-code-group' }, snapshot([{ ...debt, scope: 'another-code-group' }])), [], 'D63_EXTENSION: another code group cannot inherit the approval');
  const fields = { ...base, codes: [], fields: [debt] };
  assert.notDeepEqual(checkRatchet({ current: { ...fields, fields: [extended] }, base: fields, today: '2026-11-04' }), [], 'D63_EXTENSION: no field-group extension');
  assert.ok(check({ ...extended, legacy: [...extended.legacy, 'another-gap'] }).some(line => line.startsWith('RATCHET_REASON_ADDED:')), 'D63_EXTENSION: no new reasons');
});

test('D67: only the approved notify-fields registration gets one extension, keeps its owner and expires after 11/27', () => {
  const debt = { scope: 'notify-fields', owner: 'W6-B', status: 'legacy', until: '2026-11-13', legacy: ['app-not-applying-state-apply'] };
  const snapshot = fields => ({ commands: [], fields, codes: [], pending: [], serverOnly: [] });
  const base = snapshot([debt]);
  const extended = { ...debt, until: '2026-11-27', extendedBy: 'D67' };
  const check = (entry, prior = base, today = '2026-11-14') => checkRatchet({ current: snapshot([entry]), base: prior, today });
  assert.deepEqual(check(extended), [], 'D67_EXTENSION: the approved notify-fields extension must be accepted');
  assert.deepEqual(check(extended, snapshot([extended]), '2026-11-27'), []);
  assert.deepEqual(check(extended, snapshot([extended]), '2026-11-28'), ['LEGACY_EXPIRED:fields:notify-fields until=2026-11-27 today=2026-11-28']);
  for (const entry of [
    { ...extended, extendedBy: undefined }, { ...extended, extendedBy: 'D64' },
    { ...extended, until: '2026-11-28' }, { ...extended, owner: 'J1' },
    { ...extended, scope: 'another-field-group' },
  ]) assert.notDeepEqual(check(entry), [], `D67_EXTENSION: refuse ${JSON.stringify(entry)}`);
  assert.notDeepEqual(check({ ...extended, until: '2026-11-28', extendedBy: 'D68' }, snapshot([extended])), [], 'D67_EXTENSION: never extend twice');
  assert.notDeepEqual(check(extended, snapshot([{ ...debt, extendedBy: 'D64' }])), [], 'D67_EXTENSION: a prior extension cannot be replaced');
  assert.notDeepEqual(check(extended, snapshot([{ ...debt, until: '2026-11-12' }])), [], 'D67_EXTENSION: only the 11/13 debt was approved');
  assert.notDeepEqual(check({ ...extended, owner: 'J1' }, snapshot([{ ...debt, owner: 'J1' }])), [], 'D67_EXTENSION: another owner cannot inherit the approval');
  assert.notDeepEqual(check(extended, snapshot([{ ...debt, owner: 'J1' }])), [], 'D67_EXTENSION: the original owner must be retained');
  assert.notDeepEqual(check({ ...extended, scope: 'another-field-group' }, snapshot([{ ...debt, scope: 'another-field-group' }])), [], 'D67_EXTENSION: another field group cannot inherit the approval');
  const codes = { ...base, fields: [], codes: [debt] };
  assert.notDeepEqual(checkRatchet({ current: { ...codes, codes: [extended] }, base: codes, today: '2026-11-14' }), [], 'D67_EXTENSION: no code-group extension');
  assert.ok(check({ ...extended, legacy: [...extended.legacy, 'another-gap'] }).some(line => line.startsWith('RATCHET_REASON_ADDED:')), 'D67_EXTENSION: no new reasons');
});

const root = new URL('../', import.meta.url);
const current = snapshotOf(COMMAND_TABLE, { fields: FIELD_GROUPS, codes: CODE_GROUPS, pending: PENDING, serverOnly: SERVER_ONLY, queued: NOT_COMMAND_ROUTES.filter(entry => entry.queues === true) }, { packageDue: PACKAGE_DUE, reasonOwner: REASON_OWNER });
const dashboard = readRepo('ops/ro-stack/dashboard.mjs'), gacha = readRepo('ops/ro-stack/gacha-transaction.mjs');
const routeAlive = route => {
  const [method, path] = route.split(' ');
  return path.includes(':id') ? /ownership\\\/commands/.test(dashboard) : Boolean(routeBlock(dashboard, path, method) ?? routeBlock(gacha, path, method));
};

test('ratchet: legacy only goes down, deadlines only earlier, reasons only fewer, new rows wired, nothing live deleted', async () => {
  const { snapshot: base, source } = await loadBaseSnapshot();
  const failures = checkRatchet({ current, base, today: today(), routeAlive });
  assert.deepEqual(failures, [], failures.join('\n'));
  const legacy = current.commands.filter(row => row.status === 'legacy').length;
  console.log(`RATCHET: ${legacy}/${current.commands.length} command rows legacy (base: ${source}); today ${today()}`);
});

test('ratchet: the committed initial pin equals the current table until the first merge (regenerate with snapshot-ratchet.mjs, never edit)', async () => {
  const { source } = await loadBaseSnapshot();
  if (!source.startsWith('initial pin')) return; // origin/main has the table: the pin is history now
  const pinned = JSON.parse(readFileSync(new URL('scripts/g211-tt/pins/initial-ratchet.json', root), 'utf8'));
  // The pin is the baseline for the first merge: the current table may only be better than it, never worse.
  assert.deepEqual(checkRatchet({ current, base: pinned, today: today(), routeAlive }), []);
});

const dir = new URL('docs/g211/native-contract/', root);
const copies = () => new Map(readdirSync(dir).filter(name => name !== 'manifest.json').map(name => [name, readFileSync(new URL(name, dir))]));
const manifest = () => JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
test('pins: every copy equals its manifest hash; the manifest says exactly which Native files are still pending', () => {
  const failures = verifyManifest({ files: copies(), manifest: manifest() });
  assert.deepEqual(failures, [], failures.join('\n'));
  const pending = manifest().pending;
  assert.deepEqual([...pending].sort(), CONTRACT_FILES.filter(name => !copies().has(name)).sort(), 'PIN_MISSING: manifest.pending and the directory disagree');
  assert.deepEqual([...pending].sort(), PENDING.map(entry => entry.file).sort(), 'RATCHET_*: registers.mjs PENDING and manifest.pending disagree');
});

test('Native56a1: command-actions/notify-fields are pinned, only result-sites remains pending in both registers and manifest', () => {
  for (const name of ['command-actions.json', 'notify-fields.json'])
    assert.ok(copies().has(name), `PIN_MISSING:${name} must remain the synced Native copy`);
  assert.deepEqual(manifest().pending, []);
  assert.deepEqual(PENDING.map(entry => entry.file), [], 'STALE_LEGACY:remove pending entries that are now pinned, never alter Native manifest to match stale debt');
});

test('pins vs Native: with NATIVE_REPO the copies equal NATIVE_REF (default origin/main) byte for byte; without it only the hashes run (WARN)', { skip: process.env.NATIVE_REPO ? false : 'NATIVE_REPO not set: copies were not compared with Native (hashes only)' }, () => {
  const native = readNativeFiles(process.env.NATIVE_REPO, process.env.NATIVE_REF || 'origin/main');
  const failures = compareWithNative({ files: copies(), native: native.files });
  for (const name of manifest().pending) if (native.files.has(name)) failures.push(`PIN_DIFF:${name} exists in Native now but is still pending in the Web copy (sync)`);
  assert.deepEqual(failures, [], failures.join('\n'));
});

test('a pending Native file is a deadline: past `until` it is red', () => {
  const late = PENDING.filter(entry => entry.until < today());
  assert.deepEqual(late, [], `LEGACY_EXPIRED: pending ${late.map(entry => entry.file).join(',')} - sync the Native file or move the work`);
});

test('docs/g211/tt.md exists and names every failure prefix the framework can print', () => {
  assert.ok(existsSync(new URL('docs/g211/tt.md', root)), 'DOCS_MISSING:docs/g211/tt.md');
  const docs = readFileSync(new URL('docs/g211/tt.md', root), 'utf8');
  const sources = ['runner', 'table-model', 'ratchet', 'pins', 'base-ref', 'deadlines', 'command-page', 'route-scan'].map(name => readFileSync(new URL(`scripts/lib/g211-tt/${name}.mjs`, root), 'utf8')).join('\n');
  const prefixes = new Set([...sources.matchAll(/[`'"]([A-Z][A-Z0-9_]{3,}):/g)].map(match => match[1]));
  assert.ok(prefixes.size >= 30, `ANCHOR: found ${prefixes.size} prefixes`);
  const missing = [...prefixes].filter(prefix => !docs.includes(`${prefix}:`));
  assert.deepEqual(missing, [], `DOCS_MISSING: tt.md does not explain ${missing.join(', ')}`);
});
