// G8L-211 W-RESULT-a (M1 PLAN §3.6, K4, K5): ONE reason table. The Native kinds (UNCERTAIN / PROGRESS) come from the pinned
// docs/g211/native-contract/reason-codes.json, the player wording from dashboard/reason-text.json; scripts/gen-reason-text.mjs
// generates the module and the page block. These tests run the real generator, the real command-outcome.mjs and the real
// state-delta.js (vm); the cases are plain data so the TT tables (C1 "every player code has Chinese", C4 "classification parity") can read them.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { check, project, render, spliceBlock, BEGIN, END } from './gen-reason-text.mjs';
import * as outcome from '../ops/ro-stack/dashboard/command-outcome.mjs';
import { ReasonText as ModuleReasonText } from '../ops/ro-stack/dashboard/reason-text.generated.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const read = (rel) => readFileSync(new URL('../' + rel, import.meta.url), 'utf8');
const codesJson = JSON.parse(read('docs/g211/native-contract/reason-codes.json'));
const textJson = JSON.parse(read('ops/ro-stack/dashboard/reason-text.json'));
const native = { ...codesJson.codes, ...codesJson.pushOnly };
const context = { setTimeout, clearTimeout, AbortController };
context.globalThis = context;
loadDashboardCore({files: ['state-delta'], autoRequires: false, context: context});
const { StateDelta } = context;
const PageReasonText = context.ReasonText;
const kindOf = (kind) => Object.entries(native).filter(([, info]) => info.kind === kind).map(([code]) => code);
const WEB_UNCERTAIN = ['MANUAL_TRAVEL_RESULT_UNKNOWN'];

test('pin: manifest.json names the Native sha and the sha256 of the pinned reason-codes.json', () => {
  const manifest = JSON.parse(read('docs/g211/native-contract/manifest.json'));
  assert.match(manifest.nativeSha, /^[0-9a-f]{40}$/);
  assert.equal(manifest.files['reason-codes.json'], createHash('sha256').update(read('docs/g211/native-contract/reason-codes.json')).digest('hex'));
});

test('generator --check is clean: module, page block and data complete', () => {
  const { errors } = check();
  assert.deepEqual(errors, []);
});

test('K4: every Native UNCERTAIN code is UNCERTAIN in the module, the page and command-outcome.mjs (incl. WORLD_MAP_TELEPORT_RESULT_UNKNOWN)', () => {
  const expected = [...kindOf('UNCERTAIN'), ...WEB_UNCERTAIN].sort();
  assert.ok(expected.includes('WORLD_MAP_TELEPORT_RESULT_UNKNOWN'));
  assert.deepEqual([...ModuleReasonText.UNCERTAIN].sort(), expected);
  assert.deepEqual([...PageReasonText.UNCERTAIN].sort(), expected);
  assert.deepEqual([...outcome.UNCERTAIN_REASONS].sort(), expected);
  for (const code of expected) {
    assert.equal(StateDelta.commandOutcome({ status: 'ACCEPTED', reasonCode: code }), 'UNCERTAIN', `page: ACCEPTED/${code}`);
    assert.equal(StateDelta.commandOutcome({ status: 'CANCELLED', reasonCode: code }), 'UNKNOWN_CLOSED', `page: CANCELLED/${code}`);
    assert.equal(outcome.commandOutcome({ status: 'ACCEPTED', reasonCode: code }), 'UNCERTAIN', `module: ACCEPTED/${code}`);
    assert.equal(outcome.commandOutcome({ status: 'CANCELLED', reasonCode: code }), 'UNKNOWN_CLOSED', `module: CANCELLED/${code}`);
  }
});

test('K4: a Native UNCERTAIN code is no longer an unregistered PENDING row (no COMMAND_REASON_UNREGISTERED)', () => {
  const unregistered = [];
  assert.equal(outcome.commandOutcome({ status: 'ACCEPTED', reasonCode: 'WORLD_MAP_TELEPORT_RESULT_UNKNOWN' }, { onUnregistered: (r) => unregistered.push(r) }), 'UNCERTAIN');
  assert.deepEqual(unregistered, []);
});

test('K4: the PROGRESS codes are the Native PROGRESS kind in all three places and stay PENDING', () => {
  const expected = kindOf('PROGRESS').sort();
  assert.deepEqual(expected, ['AUCTION_SAVE_PENDING', 'GACHA_EXECUTING', 'STORAGE_EXECUTING', 'STORAGE_LOADING', 'STORAGE_SAVE_PENDING']);
  assert.deepEqual([...ModuleReasonText.PROGRESS].sort(), expected);
  assert.deepEqual([...PageReasonText.PROGRESS].sort(), expected);
  assert.deepEqual([...outcome.PROGRESS_REASONS].sort(), expected);
  for (const code of expected) assert.equal(StateDelta.commandOutcome({ status: 'ACCEPTED', reasonCode: code }), 'PENDING');
});

test('K5/C1: every player REJECT code of the pinned Native table has a Chinese sentence, and no code reaches the text', () => {
  const excluded = new Set([...textJson.notCodes, ...textJson.testOnly]);
  const codes = Object.entries(native).filter(([code, info]) => info.kind === 'REJECT' && !excluded.has(code)).map(([code]) => code);
  assert.ok(codes.length >= 40, `checked ${codes.length} codes`);
  for (const code of codes) {
    for (const reasonText of [ModuleReasonText, PageReasonText]) {
      const sentence = reasonText.text(code);
      assert.match(sentence, /[一-鿿]/, code);
      assert.doesNotMatch(sentence, /[A-Z_]{4,}/, `${code} shows a code: ${sentence}`);
      assert.notEqual(sentence, reasonText.GENERIC, `${code} falls to the generic line`);
    }
  }
});

test('K5: UNCERTAIN and PROGRESS codes without their own sentence show the kind line; an unknown code shows the generic line, never itself', () => {
  for (const reasonText of [ModuleReasonText, PageReasonText]) {
    assert.equal(reasonText.text('GACHA_RESULT_UNKNOWN', 'base'), reasonText.OUTCOME_TEXT.UNCERTAIN);
    assert.equal(reasonText.text('GACHA_EXECUTING', 'base'), reasonText.PROGRESS_TEXT);
    for (const unknown of ['SOME_NEW_NATIVE_CODE', 'some_new_code', '', null, undefined, '  ']) {
      assert.equal(reasonText.text(unknown), reasonText.GENERIC);
      assert.equal(reasonText.known(unknown), undefined);
    }
  }
});

test('K5: module and page expose the same table: known() agrees for every code in every chain', () => {
  const codes = new Set([...Object.keys(native), ...Object.keys(textJson.text), ...Object.values(textJson.scopes).flatMap((s) => Object.keys(s)), 'NOPE']);
  const chains = Object.keys(textJson.chains);
  assert.ok(chains.length >= 10);
  for (const chain of chains) for (const code of codes) assert.equal(PageReasonText.known(code, chain), ModuleReasonText.known(code, chain), `${chain}/${code}`);
  assert.deepEqual({ ...PageReasonText.OUTCOME_TEXT }, { ...ModuleReasonText.OUTCOME_TEXT });
  assert.deepEqual({ ...PageReasonText.OUTCOME_TEXT }, { ...StateDelta.COMMAND_OUTCOME_TEXT });
  assert.deepEqual({ ...outcome.COMMAND_OUTCOME_TEXT }, { ...StateDelta.COMMAND_OUTCOME_TEXT });
});

// Generator self-mutations: each broken input must be reported (the check is real, not decoration).
const SELF_MUTATIONS = [
  ['a REJECT code loses its sentence', (c, t) => { delete t.scopes.serviceEntry.SERVICE_CHARACTER_DEAD; delete t.text.SERVICE_NPC_NOT_FOUND; }, /NO_TEXT SERVICE_NPC_NOT_FOUND/],
  ['a sentence carries a code', (c, t) => { t.text.LEVEL_TOO_LOW = '等級不足 LEVEL_TOO_LOW'; }, /CODE_IN_TEXT base\.LEVEL_TOO_LOW/],
  ['a sentence carries a lowercase code', (c, t) => { t.text.LEVEL_TOO_LOW = '等級不足 level_too_low'; }, /CODE_IN_TEXT base\.LEVEL_TOO_LOW/],
  ['an empty sentence', (c, t) => { t.text.LEVEL_TOO_LOW = ' '; }, /EMPTY_TEXT base\.LEVEL_TOO_LOW/],
  ['a stale exclusion', (c, t) => { t.testOnly.push('NOT_A_NATIVE_CODE'); }, /STALE_EXCLUSION NOT_A_NATIVE_CODE/],
  ['a chain names a missing scope', (c, t) => { t.chains.teleport.push('nope'); }, /CHAIN_SCOPE teleport names unknown scope nope/],
  ['a web code that Native owns', (c, t) => { t.web.UNCERTAIN.push('WORLD_MAP_TELEPORT_RESULT_UNKNOWN'); }, /WEB_CODE_IN_NATIVE WORLD_MAP_TELEPORT_RESULT_UNKNOWN/],
  ['the fixed outcome text is missing', (c, t) => { delete t.outcome.CHECKING; }, /MISSING_FIXED_TEXT/],
];
for (const [name, mutate, pattern] of SELF_MUTATIONS) {
  test(`generator rejects: ${name}`, () => {
    const codes = structuredClone(codesJson), texts = structuredClone(textJson);
    mutate(codes, texts);
    const { errors } = project(codes, texts);
    assert.ok(errors.some((line) => pattern.test(line)), errors.join('\n') || 'no error reported');
  });
}

test('generator: a Native UNCERTAIN code that the table adds is classified without editing any hand list (K4 by construction)', () => {
  const codes = structuredClone(codesJson);
  codes.codes.BRAND_NEW_RESULT_UNKNOWN = { kind: 'UNCERTAIN', sources: [] };
  const { data, errors } = project(codes, textJson);
  assert.deepEqual(errors, []);
  assert.ok(data.uncertain.includes('BRAND_NEW_RESULT_UNKNOWN'));
});

test('generator: a stale page block or module is reported by check()', () => {
  const { data } = project(codesJson, textJson);
  const { block } = render(data);
  const page = read('ops/ro-stack/dashboard/state-delta.js');
  assert.equal(spliceBlock(page, block), page, 'committed block is current');
  const broken = page.replace(BEGIN, BEGIN + '\n  // tampered');
  assert.notEqual(spliceBlock(broken, block), broken, 'a tampered block is replaced, so check() would flag it');
  assert.throws(() => spliceBlock(page.replace(END, ''), block), /markers missing/);
});
