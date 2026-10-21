// G8L-211 TT-W: C1, C3, C4 over the pinned Native reason-codes.json (docs/g211/native-contract/). Real data, real Web code:
//   C4 the UNCERTAIN / PROGRESS classification of Native's file = command-outcome.mjs = the copy inside state-delta.js (a classic
//      script cannot import the module, so the copy exists and is held equal here);
//   C1 which player codes still have no Chinese text in the tables that exist today (measured list, shrink only);
//   C3 every row's U4 `replaces[].nativeCode` is a real player code.
// Prefixes: C1_TEXT: C3_U4: C4_KIND: STALE_LEGACY: PIN_* (pins.mjs). The C2 half (Native writes a terminal frame) is Native-side (TT-N).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COMMAND_TABLE } from '../ops/ro-stack/command-table.mjs';
import { UNCERTAIN_REASONS, PROGRESS_REASONS } from '../ops/ro-stack/dashboard/command-outcome.mjs';
import { CODE_GROUPS, WEB_ONLY_UNCERTAIN } from './g211-tt/registers.mjs';
import * as registers from './g211-tt/registers.mjs';
import { checkC3, checkC4 } from './lib/g211-tt/runner.mjs';
import { allCodes, measureC1, reasonCodesFile } from './lib/g211-tt/c1-measure.mjs';
import { readRepo } from './lib/g211-tt/dashboard-slice.mjs';
import { gitShow, baseRefName, refExists } from './lib/g211-tt/base-ref.mjs';
import { createRealPage } from './lib/g211-tt/page.mjs';

const file = reasonCodesFile();
const knownGaps = CODE_GROUPS.find(group => group.scope === 'c4-classification')?.legacy ?? [];
const codes = allCodes(file);
const setOf = (re, source) => {
  const body = re.exec(source)?.[1];
  if (body === undefined) throw new Error(`ANCHOR:${re}`);
  return [...body.matchAll(/'([A-Za-z0-9_]+)'/g)].map(match => match[1]);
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

test('generated Native schema: 406 codes + 15 push-only, explicit audiences and admission', () => {
  assert.equal(Object.keys(file.codes).length, 406);
  assert.equal(Object.keys(file.pushOnly).length, 15);
  assert.deepEqual(Object.keys(file).sort(), ['_comment', 'admission', 'codes', 'pushOnly', 'sourceHashes']);
  for (const [code, entry] of Object.entries(file.codes)) {
    assert.ok(['player', 'test'].includes(entry.audience), code);
    assert.equal(codes.find(c => c.code === code && !c.pushOnly).audience, entry.audience);
  }
  assert.ok(Object.keys(file.admission).length > 0);
});

test('C4: Native UNCERTAIN / PROGRESS = command-outcome.mjs = state-delta.js copy (page-made codes declared in WEB_ONLY_UNCERTAIN)', () => {
  const delta = readRepo('ops/ro-stack/dashboard/state-delta.js');
  const sets = {
    native: { uncertain: codes.filter(entry => entry.kind === 'UNCERTAIN' && !entry.pushOnly).map(entry => entry.code),
      progress: codes.filter(entry => entry.kind === 'PROGRESS').map(entry => entry.code) },
    web: {
      outcome: { uncertain: [...UNCERTAIN_REASONS], progress: [...PROGRESS_REASONS] },
      delta: { uncertain: setOf(/const UNCERTAIN_REASONS = new Set\(\[([\s\S]*?)\]\);/, delta), progress: setOf(/const PROGRESS_REASONS = new Set\(\[([\s\S]*?)\]\);/, delta) },
    },
    webOnly: WEB_ONLY_UNCERTAIN,
  };
  assert.ok(sets.native.uncertain.length === 18 && sets.native.progress.length === 4, `ANCHOR: ${sets.native.uncertain.length}/${sets.native.progress.length}`);
  const failures = checkC4(sets, { knownGaps });
  assert.deepEqual(failures, [], failures.join('\n'));
  // the page-made code must really be made by the page (dashboard.mjs / app.js / state-delta.js), not a stale entry
  for (const code of WEB_ONLY_UNCERTAIN)
    assert.ok([readRepo('ops/ro-stack/dashboard.mjs'), readRepo('ops/ro-stack/dashboard/app.js'), delta].some(source => source.includes(`'${code}'`)), `C4_KIND:${code} is declared page-made but no page code produces it`);
});

test('the real command bus classifies every Native code the way reason-codes.json says (not only the copies of the sets)', () => {
  const { StateDelta } = createRealPage();
  for (const { code, kind, pushOnly } of codes) {
    if (pushOnly || !['UNCERTAIN', 'PROGRESS'].includes(kind)) continue;
    const outcome = StateDelta.commandOutcome({ status: 'ACCEPTED', reasonCode: code });
    const want = kind === 'UNCERTAIN' ? 'UNCERTAIN' : 'PENDING';
    if (knownGaps.includes(code)) assert.notEqual(outcome, want, `STALE_LEGACY:C4 ${code} is classified correctly now: delete it from the c4-classification group`);
    else assert.equal(outcome, want, `C4_KIND:${code}`);
  }
});

test('C1: the player codes without Chinese text are exactly the pinned list (shrink only; vs the base the list may not grow)', () => {
  const { missing, players } = measureC1(codes);
  const pinned = JSON.parse(readFileSync(new URL('./g211-tt/pins/c1-missing.json', import.meta.url), 'utf8')).codes;
  const added = missing.filter(code => !pinned.includes(code));
  const fixed = pinned.filter(code => !missing.includes(code));
  assert.deepEqual(added, [], `C1_TEXT: no player text for ${added.join(', ')} (add the sentence; do not add the code to the pin)`);
  assert.deepEqual(fixed, [], `STALE_LEGACY:T ${fixed.join(', ')} now have text: delete them from scripts/g211-tt/pins/c1-missing.json (node scripts/g211-tt/measure-c1.mjs --write)`);
  const base = refExists(baseRefName()) ? gitShow(baseRefName(), 'scripts/g211-tt/pins/c1-missing.json') : null;
  if (base) {
    const before = JSON.parse(base).codes;
    assert.deepEqual(pinned.filter(code => !before.includes(code)), [], 'RATCHET_REASON_ADDED: the C1 missing list grew');
  }
  console.log(`C1: ${missing.length} of ${players} player codes have no text in the existing tables (lower bound; W-RESULT builds the single table)`);
  assert.ok(missing.length > 0 === CODE_GROUPS.some(group => group.scope === 'c1-player-text'), 'STALE_LEGACY: group c1-player-text exists exactly while codes are missing');
});

test('C3: every U4 replaces[].nativeCode of the table is a player code of the pinned file', () => {
  const failures = checkC3(COMMAND_TABLE, codes);
  assert.deepEqual(failures, [], failures.join('\n'));
});

test('legacy groups: generated admission removes its debt; only remaining text, terminal-push and classification debts stay', () => {
  const has = Object.hasOwn(file, 'admission');
  assert.equal(has, !CODE_GROUPS.some(group => group.scope === 'admission-codes'), 'STALE_LEGACY:admission-codes group and the pinned file disagree');
  assert.deepEqual(CODE_GROUPS.map(group => group.scope).sort(), ['c1-player-text', 'c2-terminal-push', 'c4-classification']);
});
