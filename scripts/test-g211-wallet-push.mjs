// G8L-211 wallet push: the gacha token balance Native sends as notify field `wallet` (SUPPLY bit, int; full on subscribe,
// delta when the bag changes) reaches derived.gachaTokens through the REAL relay -> StateDelta.project -> mergeDashboardState
// -> StateApply.dirtyCells. Never received = undefined (the top bar hides the cell), never 0. Model only: no cell is painted
// until the top bar (P1-A) adds one, so the push repaints nothing and reads nothing (0 fetch).
// Mutations replace text of the real sources in memory (page.mjs mutateDelta / mutateApply); each must fail a check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full as fullFrame, delta as deltaFrame } from './g211-notify-fixtures.mjs';
import { createRealPage, mutateText, startFull, CID } from './lib/g211-tt/page.mjs';

const WALLET_LINE = 'if (Number.isSafeInteger(f.wallet) && f.wallet >= 0) derived.gachaTokens = f.wallet;';

// One character's Native stream through the real relay into the real page. Returns the failure lines.
function scenario(pageOptions = {}) {
  const failures = [];
  const page = createRealPage(pageOptions);
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, commandSource: 'both' });
  const events = [];
  relay.onEvent(event => events.push(event));
  relay.subscribe(CID, 'tok');
  transport.emit(fullFrame(1, startFull())); // an older Native: the subscribe full has no wallet
  let seq = 1;
  const tokens = () => page.state?.derived?.gachaTokens;
  const forwarded = type => {
    const event = events.filter(e => e.type === type).at(-1);
    if (!event) failures.push(`RELAY:${type} not forwarded`);
    return event?.f ?? {};
  };
  const push = (f, label) => {
    events.length = 0;
    transport.emit(deltaFrame(++seq, f));
    const { dirty } = page.applyDelta(forwarded('delta'));
    // wallet alone paints nothing (model only); with other keys it never widens to the whole page
    if (dirty === page.StateApply.ALL || (Object.keys(f).join() === 'wallet' && dirty.size)) failures.push(`EXTRA_CELL:${label} ${dirty === page.StateApply.ALL ? 'all' : [...dirty].join(',')}`);
  };

  // The page entered (REST body + a full) and the relay's subscribe full had no wallet: nothing received yet.
  if (tokens() !== undefined || Object.hasOwn(page.state.derived, 'gachaTokens')) failures.push(`NEVER_RECEIVED_NOT_UNDEFINED:${tokens()}`);
  push({ zeny: 4999 }, 'other-field');
  if (tokens() !== undefined) failures.push(`OTHER_DELTA_INVENTS_TOKENS:${tokens()}`);

  // Subscribe full: Native sends the whole field map, wallet included.
  events.length = 0;
  transport.emit(fullFrame(++seq, { ...startFull(), wallet: 25 }));
  const full = forwarded('full');
  // A full is applied the way the page applies its entry full (page.mjs createRealPage): project(..., true) then merge.
  const merged = page.ctx.mergeDashboardState(page.state, page.StateDelta.project(full, CID, page.state, true, 'e1'), 'delta');
  if (merged?.derived?.gachaTokens !== 25) failures.push(`FULL_NOT_APPLIED:${merged?.derived?.gachaTokens}`);

  push({ wallet: 20, weight: [119, 2000] }, 'draw-debit');
  if (tokens() !== 20) failures.push(`DRAW_DELTA:${tokens()}`);
  push({ wallet: 32 }, 'redeem-credit');
  if (tokens() !== 32) failures.push(`REDEEM_DELTA:${tokens()}`);
  push({ hp: [9, 10] }, 'no-wallet');
  if (tokens() !== 32) failures.push(`DELTA_WITHOUT_WALLET_CHANGED:${tokens()}`);
  push({ wallet: '7' }, 'text-wallet');
  push({ wallet: -1 }, 'negative-wallet');
  if (tokens() !== 32) failures.push(`INVALID_WALLET_ACCEPTED:${tokens()}`);
  push({ wallet: 0 }, 'spent-all');
  if (tokens() !== 0) failures.push(`EMPTY_WALLET:${tokens()}`);
  if (page.StateApply.classifyNativeField('wallet') !== 'cells') failures.push(`UNREGISTERED:wallet is ${page.StateApply.classifyNativeField('wallet')}`);
  if (page.fetchLog.length) failures.push(`FETCH:${page.fetchLog.length}`);
  return failures;
}

test('wallet: full sets derived.gachaTokens, draw/redeem deltas update it, never received stays undefined, 0 cells, 0 fetch', () => {
  assert.deepEqual(scenario(), []);
});

const MUTATIONS = {
  'undefined-becomes-zero': { mutateDelta: s => mutateText(s, WALLET_LINE, 'derived.gachaTokens = Number.isSafeInteger(f.wallet) ? f.wallet : 0;') },
  'delta-ignored': { mutateDelta: s => mutateText(s, WALLET_LINE, `if (full) ${WALLET_LINE}`) },
  'full-ignored': { mutateDelta: s => mutateText(s, WALLET_LINE, `if (!full) ${WALLET_LINE}`) },
  'text-accepted': { mutateDelta: s => mutateText(s, WALLET_LINE, 'if (f.wallet !== undefined) derived.gachaTokens = f.wallet;') },
  'model-cell-missing': { mutateApply: s => mutateText(s, "    'derived.gachaTokens': {cells: []},", '') },
  'native-field-unregistered': { mutateApply: s => mutateText(s, "    wallet: ['derived.gachaTokens'],\n", '') },
};
for (const [name, options] of Object.entries(MUTATIONS))
  test(`mutant ${name} is killed`, () => {
    assert.notDeepEqual(scenario(options), [], `SURVIVED:${name}`);
  });
