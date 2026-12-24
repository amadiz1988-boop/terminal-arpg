// G8L-211 TT-W: C1/C3/C4 against the exact synced Native contract and the real generated ReasonText.
// No literal-set parser or union of legacy tables: both module exports and browser VM must agree with Native.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COMMAND_TABLE } from '../ops/ro-stack/command-table.mjs';
import { UNCERTAIN_REASONS, PROGRESS_REASONS } from '../ops/ro-stack/dashboard/command-outcome.mjs';
import { ReasonText } from '../ops/ro-stack/dashboard/reason-text.generated.mjs';
import { CODE_GROUPS, WEB_ONLY_UNCERTAIN } from './g211-tt/registers.mjs';
import * as registers from './g211-tt/registers.mjs';
import { checkC3, checkC4 } from './lib/g211-tt/runner.mjs';
import { allCodes, measureC1, reasonCodesFile } from './lib/g211-tt/c1-measure.mjs';
import { reasonText, reasonTextSource } from './lib/g211-tt/reason-text.mjs';
import { readRepo } from './lib/g211-tt/dashboard-slice.mjs';
import { gitShow, baseRefName, refExists } from './lib/g211-tt/base-ref.mjs';
import { createRealPage } from './lib/g211-tt/page.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const file = reasonCodesFile();
const knownGaps = CODE_GROUPS.find(group => group.scope === 'c4-classification')?.legacy ?? [];
const codes = allCodes(file);
// One code may be emitted both as a command result and at admission. The command result's kind wins
// (STORAGE_ACCOUNT_CONFLICT is UNCERTAIN after acceptance but REJECT before it); audience always comes from Native.
const expectedCodes = new Map();
for (const section of ['codes', 'pushOnly', 'admission']) for (const [code, entry] of Object.entries(file[section])) {
  if (!expectedCodes.has(code)) expectedCodes.set(code, { code, kind: entry.kind, audience: entry.audience, pushOnly: section === 'pushOnly' });
}
const sortCodes = entries => [...entries].sort((a, b) => a.code.localeCompare(b.code));
const nativeKinds = {
  uncertain: Object.entries(file.codes).filter(([, entry]) => entry.kind === 'UNCERTAIN').map(([code]) => code),
  progress: Object.entries(file.codes).filter(([, entry]) => entry.kind === 'PROGRESS').map(([code]) => code),
};

test('W3-HF3: Web busy refusal is registered in TT-W and uses the single player text table', () => {
  const entry = registers.WEB_ADMISSION_REASONS?.FARM_START_REQUIRES_STOP;
  assert.deepEqual(entry, { http: 409, outcome: 'REJECTED', text: '掛機中，請先停止再換掛機圖' });
  const { StateDelta } = createRealPage();
  assert.equal(StateDelta.knownReasonText('FARM_START_REQUIRES_STOP'), entry.text);
  assert.equal(StateDelta.commandOutcome({ status: entry.outcome, reasonCode: 'FARM_START_REQUIRES_STOP' }), 'REJECTED');
});

test('card synthesis contract covers partial deletion rejection and removes the fee rejection', () => {
  assert.equal(file.codes.CARD_SYNTHESIS_INPUT_DELETE_FAILED.kind, 'REJECT');
  assert.equal(Object.hasOwn(file.codes, 'ZENY_INSUFFICIENT'), false);
  const rejects = readRepo('docs/g211/native-contract/reject-sites.json');
  assert.match(rejects, /CARD_SYNTHESIS_INPUT_DELETE_FAILED/);
  assert.doesNotMatch(rejects, /all rejections before.*draw|ZENY_INSUFFICIENT/);
});

test('pinned reason-codes.json: exact sections and Native artifact counts, authoritative audience, admission included once', () => {
  assert.deepEqual(Object.keys(file).sort(), ['_comment', 'admission', 'codes', 'pushOnly', 'sourceHashes']);
  // Equality with Native is the manifest SHA-256 check (verifyManifest / compareWithNative): this file is a byte copy, so a
  // count compared with the same file proves nothing (DECISIONS 11/01 #508 review). Here: every section is present and non-empty.
  for (const section of ['codes', 'admission', 'pushOnly', 'sourceHashes'])
    assert.ok(Object.keys(file[section]).length > 0, `reason-codes.json ${section} is empty`);
  for (const added of ['src/map/persistent_agent_command_exit.inc', 'src/map/persistent_agent_command_result.hpp']) assert.ok(Object.hasOwn(file.sourceHashes, added), `sourceHashes missing ${added} (Native #102)`);
  for (const added of ['src/map/persistent_agent_types_execution.hpp', 'src/map/persistent_agent_types_farm_arrival.hpp', 'src/map/persistent_agent_types_farm_engagement_policy.hpp', 'src/map/persistent_agent_types_fly_rejection_policy.hpp', 'src/map/persistent_agent_types_gacha_hint.hpp', 'src/map/persistent_agent_types_hunt_safety.hpp', 'src/map/persistent_agent_types_live_export_policy.hpp']) assert.ok(Object.hasOwn(file.sourceHashes, added), `sourceHashes missing ${added} (Native #132 M1a-values-2: 00e0f7f3, c462e2fe)`);
  for (const section of ['codes', 'admission', 'pushOnly']) for (const [code, entry] of Object.entries(file[section])) {
    assert.ok(['player', 'test'].includes(entry.audience), `C1_TEXT:${section}.${code} has no Native audience`);
    assert.ok(['REJECT', 'UNCERTAIN', 'PROGRESS'].includes(entry.kind), `C4_KIND:${section}.${code}`);
  }
  assert.ok(expectedCodes.size > 0, 'reason-codes.json has no codes');
  assert.deepEqual(sortCodes(codes), sortCodes(expectedCodes.values()), 'C1_TEXT: allCodes must include admission and use Native audience, not code casing');
});

test('C4: Native UNCERTAIN / PROGRESS = actual module exports = actual generated browser VM sets', () => {
  const { ctx } = createRealPage();
  const sets = {
    native: nativeKinds,
    web: {
      outcome: { uncertain: [...UNCERTAIN_REASONS], progress: [...PROGRESS_REASONS] },
      generated: { uncertain: [...ReasonText.UNCERTAIN], progress: [...ReasonText.PROGRESS] },
      delta: { uncertain: [...ctx.ReasonText.UNCERTAIN], progress: [...ctx.ReasonText.PROGRESS] },
    },
    webOnly: WEB_ONLY_UNCERTAIN,
  };
  assert.equal(nativeKinds.uncertain.length, 18);
  assert.equal(nativeKinds.progress.length, 5);
  const failures = checkC4(sets, { knownGaps });
  assert.deepEqual(failures, [], failures.join('\n'));
  for (const code of WEB_ONLY_UNCERTAIN)
    assert.ok([readRepo('ops/ro-stack/dashboard.mjs'), playerPageSource().replaceAll('\r\n', '\n'), readRepo('ops/ro-stack/dashboard/state-delta.js')].some(source => source.includes(`'${code}'`)), `C4_KIND:${code} is declared page-made but no page code produces it`);
});

test('the real command bus classifies every Native code the way reason-codes.json says; fixed C4 debt must be removed', () => {
  const { StateDelta } = createRealPage();
  for (const [code, entry] of Object.entries(file.codes)) {
    if (!['UNCERTAIN', 'PROGRESS'].includes(entry.kind)) continue;
    assert.equal(StateDelta.commandOutcome({ status: 'ACCEPTED', reasonCode: code }), entry.kind === 'UNCERTAIN' ? 'UNCERTAIN' : 'PENDING', `C4_KIND:${code}`);
  }
  assert.deepEqual(knownGaps, [], 'STALE_LEGACY:C4 every Native classification is now wired; remove c4-classification, do not preserve a fixed gap');
});

test('C1 helper uses only the actual generated ReasonText known sentences; a generic fallback cannot hide a missing code', () => {
  assert.equal(reasonTextSource, 'ReasonText');
  for (const { code } of expectedCodes.values())
    assert.equal(reasonText(code), ReasonText.known(code), `C1_TEXT:${code} TT must use the generated single source`);
  const unknown = 'TT_UNREGISTERED_REASON_WITHOUT_TEXT';
  assert.equal(reasonText(unknown), undefined, 'C1_TEXT: generic ReasonText.text fallback must not count as a known sentence');
  assert.deepEqual(measureC1([{ code: unknown, kind: 'REJECT', audience: 'player', pushOnly: false }]).missing, [unknown]);
  assert.deepEqual(measureC1([{ code: unknown, kind: 'REJECT', audience: 'test', pushOnly: false }]).missing, []);
});

test('C1: the player codes without Chinese text are exactly the tool-generated pin (shrink only, no new debt)', () => {
  const { missing, players } = measureC1(codes);
  const nativePlayerCodes = [...expectedCodes.values()].filter(entry => entry.audience === 'player');
  assert.equal(players, nativePlayerCodes.length);
  const expectedMissing = nativePlayerCodes.filter(({ code, kind }) => {
    const text = ReasonText.known(code) ?? (kind === 'UNCERTAIN' ? ReasonText.OUTCOME_TEXT.UNCERTAIN : kind === 'PROGRESS' ? ReasonText.PROGRESS_TEXT : undefined);
    return !text || !/[一-鿿]/.test(text) || /^[A-Za-z0-9_.:-]+$/.test(text);
  }).map(entry => entry.code).sort();
  assert.deepEqual(missing, expectedMissing, 'C1_TEXT: measure must count actual generated text, not legacy tables or generic fallback');
  const pinned = JSON.parse(readFileSync(new URL('./g211-tt/pins/c1-missing.json', import.meta.url), 'utf8')).codes;
  assert.deepEqual(pinned, [...new Set(pinned)].sort(), 'C1_TEXT: pin must be sorted and unique');
  const added = missing.filter(code => !pinned.includes(code));
  const fixed = pinned.filter(code => !missing.includes(code));
  assert.deepEqual(added, [], `C1_TEXT: no player text for ${added.join(', ')} (add sentences, never grow the pin)`);
  assert.deepEqual(fixed, [], `STALE_LEGACY:T ${fixed.join(', ')} now have text: run node scripts/g211-tt/measure-c1.mjs --write`);
  const base = refExists(baseRefName()) ? gitShow(baseRefName(), 'scripts/g211-tt/pins/c1-missing.json') : null;
  if (base) assert.deepEqual(pinned.filter(code => !JSON.parse(base).codes.includes(code)), [], 'RATCHET_REASON_ADDED: the C1 missing list grew');
  console.log(`C1: ${missing.length} of ${players} Native player codes lack a known generated sentence`);
  assert.equal(missing.length > 0, CODE_GROUPS.some(group => group.scope === 'c1-player-text'), 'STALE_LEGACY: c1-player-text exists exactly while codes are missing');
});

test('C3: every U4 replaces[].nativeCode of the table is a player code of the pinned file', () => {
  const failures = checkC3(COMMAND_TABLE, codes);
  assert.deepEqual(failures, [], failures.join('\n'));
});

test('legacy groups: synced admission, fixed C1/C4 and C2 (result-sites.json) are retired', () => {
  assert.ok(Object.hasOwn(file, 'admission'));
  assert.deepEqual(CODE_GROUPS.map(group => group.scope).sort(), []);
});
