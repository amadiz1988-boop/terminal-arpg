// G8L-211 J-D3 S4: in-memory (registerHooks) mutants of the values consumer, the Web values lift and the both-period comparison.
// Each mutant runs scripts/test-jd3-s4-values.mjs in a child; a kill is an AssertionError (never a syntax/reference error).
import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const file = name => new URL(`../ops/ro-stack/${name}`, import.meta.url).href;
const CONTRACT = file('dashboard/auction-contract.mjs'), CLIENT = file('dashboard/auction-client.mjs'), PUSH = file('command-result-push.mjs');
export const MUTANTS = [
  // consumer: values application, completion, live fold, wait, Q1 re-entry, no GET
  ['values not applied', CLIENT, [['if (applyAuctionValues(raw, values)) latestRead += 1;', 'latestRead += 1;']]],
  ['values applied twice', CLIENT, [['if (values && !valuesApplied.has(command.commandId)) {', 'if (values) {']]],
  ['row version ignored', CONTRACT, [['const newer = (row, next) => !row.version || BigInt(next.version) > BigInt(row.version);', 'const newer = () => true;']]],
  ['sold row stays on market', CONTRACT, [["merge('market', row, active); merge('watchListings', row);", "merge('market', row); merge('watchListings', row);"]]],
  ['new listing not shown', CONTRACT, [["raw.myListings = [{ ...row, own: true }, ...raw.myListings].slice(0, PAGE_ROWS); changed = true;", 'changed = true;']]],
  ['new order not shown', CONTRACT, [["raw.myOrders = [{ ...row, own: true }, ...raw.myOrders].slice(0, PAGE_ROWS); changed = true;", 'changed = true;']]],
  ['mail inserted twice', CONTRACT, [["!raw.mail.some((m) => String(m.id) === mail.id)", 'true']]],
  ['claimed attachment keeps unclaimed count', CONTRACT, [["bump('unclaimed', -1);", 'void 0;']]],
  ['claimed mail stays protected', CONTRACT, [["own.some((a) => a.state !== 'CLAIMED')", 'true']]],
  ['bag generation ignored', CONTRACT, [['live.gen >= values.gen &&', '']]],
  ['zeny equality ignored', CONTRACT, [['(live.revision > revision || (live.revision === revision && live.zeny === values.zeny))', 'live.revision >= revision']]],
  ['cancel waits for a wallet push', CONTRACT, [["if (['auction_cancel', 'auction_order_cancel'].includes(command?.action)) return true;", '']]],
  ['foreign action values accepted', CONTRACT, [["!Object.hasOwn(VALUE_ROW_OF, action ?? '') ||", '']]],
  ['unknown value key accepted', CONTRACT, [["Object.keys(values).some((key) => !['listings', 'orders', 'mails', 'attachments', 'mailsPruned', 'zeny', 'gen'].includes(key))", 'false']]],
  ['row id unchecked', CONTRACT, [['!object(row) || !decimalId(row.id) ||', '!object(row) ||']]],
  ['row version unchecked', CONTRACT, [['(versioned && (!decimalId(row.version) || typeof row.state !== \'string\')) ||', '']]],
  ['pruned list unbounded', CONTRACT, [['pruned.ids.length > 16 ||', '']]],
  ['zeny/gen unchecked', CONTRACT, [['if ((values.zeny !== undefined && !integer(values.zeny)) || (values.gen !== undefined && !integer(values.gen))) return null;', '']]],
  ['confirmed revision not adopted', CLIENT, [['if (values && state === \'CONFIRMED\' && command.resultingRevision > raw.revision) raw.revision = command.resultingRevision;', '']]],
  ['live not folded', CLIENT, [["if (values?.zeny !== undefined && state === 'CONFIRMED') foldLive();", '']]],
  ['cancel folds the wallet', CLIENT, [["if (values?.zeny !== undefined && state === 'CONFIRMED') foldLive();", "if (state === 'CONFIRMED') foldLive();"]]],
  ['identity across a changed slot', CLIENT, [['itemIdentity: same ? old.itemIdentity : null,', 'itemIdentity: old?.itemIdentity,']]],
  ['receipt-first does not wait for the push', CLIENT, [['      if (values) {\n        const ready', '      if (false) {\n        const ready']]],
  ['receipt-first reads the snapshot again', CLIENT, [['      if (values) {\n        const ready', '      if (values) { await refresh(filter, {signal: scope.signal});\n        const ready']]],
  ['complete without values', CLIENT, [[": !characterLive || auctionValuesComplete(command, values, live) ? 'CONFIRMED' : 'AWAITING_READBACK';", ": 'CONFIRMED';"]]],
  ['re-entry repeated', CLIENT, [['if (!resynced) { resynced = true; resync(); }', 'resync();']]],
  ['no re-entry when no terminal', CLIENT, [['update(result); } stall(); }', 'update(result); } }']]],
  ['no re-entry when values wait', CLIENT, [['onDeadline: () => { update(result); stall(); }', 'onDeadline: () => { update(result); }']]],
  // R2 (12/16): identity read on the press, lists the values cannot place, card counts, page size, old close-v1
  ['press sends without reading', CLIENT, [['        await refresh(filter);\n        const slot', '        const slot']]],
  ['slot matched by index only', CLIENT, [['v.inventoryIndex === fields.inventoryIndex && Number(v.itemId) === Number(fields.itemId)', 'v.inventoryIndex === fields.inventoryIndex']]],
  ['read generation dropped', CLIENT, [['...(slot ? {inventoryGeneration: slot.inventoryGeneration} : {})', '']]],
  ['missing identity sent on', CLIENT, [["if (!fields.itemIdentity) throw new Error('AUCTION_READ_MODEL_STALE');", '']]],
  ['identity read skipped', CLIENT, [["if (fields && 'itemIdentity' in fields && !fields.itemIdentity) {", 'if (false) {']]],
  ['new listing not marked for the market', CLIENT, [["if (p.action === 'service_auction_list' || shrank('market'))", "if (shrank('market'))"]]],
  ['new order not marked for the orders list', CLIENT, [["if (p.action === 'service_auction_order_create' || shrank('orders') ||", "if (shrank('orders') ||"]]],
  ['full page shrink not marked', CLIENT, [['(paged || before[field] >= 100)', 'paged']]],
  ['every shrink marked', CLIENT, [['(paged || before[field] >= 100)', 'true']]],
  ['later page not marked', CLIENT, [['(paged || before[field] >= 100)', 'before[field] >= 100']]],
  ['later page mail not marked', CLIENT, [["if (paged && values.mails?.length) stale.add('mail');", '']]],
  ['bag filter not marked', CLIENT, [['|| (filter?.orders?.mine && values.gen !== undefined)', '']]],
  ['bag filter always marked', CLIENT, [['(filter?.orders?.mine && values.gen !== undefined)', '(values.gen !== undefined)']]],
  ['a read leaves the mark', CLIENT, [['if (!sections) stale.clear();', '']]],
  ['card counts kept', CONTRACT, [['if (prior && active(prior) && !active(row) && newer(prior, row)) leaveCardCounts(raw, prior);', '']]],
  ['card counted per slot', CONTRACT, [['new Set((Array.isArray(cards) ? cards : []).map(Number).filter((c) => c > 0))', '(Array.isArray(cards) ? cards : []).map(Number).filter((c) => c > 0)']]],
  ['card counts across items', CONTRACT, [['Number(r.itemId) === Number(listing.itemId) && Number(r.cardId) === card', 'Number(r.cardId) === card']]],
  ['card count left at zero', CONTRACT, [['(r.count > 1 ? [{ ...r, count: r.count - 1 }] : [])', '[{ ...r, count: r.count - 1 }]']]],
  ['my listings over a page', CONTRACT, [['...raw.myListings].slice(0, PAGE_ROWS)', '...raw.myListings]']]],
  ['my orders over a page', CONTRACT, [['...raw.myOrders].slice(0, PAGE_ROWS)', '...raw.myOrders]']]],
  ['mail over a page', CONTRACT, [['if (raw.mail.length > PAGE_ROWS) {', 'if (false) {']]],
  ['mail page keeps dropped attachments', CONTRACT, [['if (Array.isArray(raw.attachments)) raw.attachments = raw.attachments.filter((a) => !gone.has(String(a.mailId)));', '']]],
  ['old close never settles', CONTRACT, [["rows.some((row) => String(row.id) === String(receipt.targetId) && row.state === 'CANCELLED') ? 'CONFIRMED'", "false ? 'CONFIRMED'"]]],
  ['old close settles on any row', CONTRACT, [["String(row.id) === String(receipt.targetId) && row.state === 'CANCELLED'", "row.state === 'CANCELLED'"]]],
  ['old close settles on an open row', CONTRACT, [["String(row.id) === String(receipt.targetId) && row.state === 'CANCELLED'", 'String(row.id) === String(receipt.targetId)']]],
  ['old close reads the wrong list', CONTRACT, [["receipt.action === 'auction_cancel' ? snapshot?.myListings : snapshot?.myOrders", 'snapshot?.myOrders']]],
  ['no Q1 without values', CLIENT, [["} else if (row && row !== command && ['AWAITING_READBACK', 'AWAITING_RECORD_READBACK'].includes(result.state)) stall();", '}']]],
  ['Q1 again on the player read', CLIENT, [['row && row !== command && [', 'row && [']]],
  ['no Q1 for a missing receipt', CLIENT, [["['AWAITING_READBACK', 'AWAITING_RECORD_READBACK'].includes(result.state)) stall();", "result.state === 'AWAITING_RECORD_READBACK') stall();"]]],
  // Web values lift
  ['values lifted outside a terminal', PUSH, [["if (['CONFIRMED', 'REJECTED'].includes(row.status) && bytes(receipt.values) <= COMMAND_VALUES_MAX_BYTES) values = receipt.values;", 'if (bytes(receipt.values) <= COMMAND_VALUES_MAX_BYTES) values = receipt.values;']]],
  ['oversized values cut through', PUSH, [['bytes(receipt.values) <= COMMAND_VALUES_MAX_BYTES', 'true']]],
  ['values left in the receipt', PUSH, [['    delete receipt.values;\n', '']]],
  // comparison
  ['status/reason-only comparison', PUSH, [['web.view.values === native.view.values ? null', 'true ? null']]],
  ['owner not compared', PUSH, [["!owner ? 'owner' :", '']]],
  ['one-sided value counted as a match', PUSH, [["? 'uncomparable' : 'values'", "? null : 'values'"]]],
  ['web side compared without its values', PUSH, [['const values = raw && comparing() ? buildCommandView(row, raw, allowed).values : undefined;', 'const values = undefined;']]],
  ['compared entries keep the slot', PUSH, [['if (sources.size >= globalLimit && compared.size) { const oldest = compared.values().next().value; compared.delete(oldest); sources.delete(oldest); }', '']]],
  ['open entries evicted', PUSH, [['if (sources.size >= globalLimit && compared.size) { const oldest = compared.values().next().value;', 'if (sources.size >= globalLimit && sources.size) { const oldest = sources.keys().next().value;']]],
  ['coverage not counted', PUSH, [["{ metrics.sourceMatched += 1; tally(entry.action, 'matched'); }", '{ metrics.sourceMatched += 1; }']]],
  ['coverage logged with no change', PUSH, [['if (coverageDirty && now - coverageAt >= ttlMs) {', 'if (now - coverageAt >= ttlMs) {']]],
];

function run(target, replacements) {
  const hook = `import {registerHooks} from 'node:module';registerHooks({load(url,context,next){const result=next(url,context);
    if(url!==${JSON.stringify(target)})return result;let source=String(result.source);
    for(const [from,to] of ${JSON.stringify(replacements)})source=source.replace(from,to);return {...result,source};}});`;
  const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'),
    '--test', '--test-isolation=none', '--test-reporter=tap', 'scripts/test-jd3-s4-values.mjs'], {cwd: root, encoding: 'utf8', timeout: 120_000, windowsHide: true});
  return {status: child.status, error: child.error, output: (child.stdout ?? '') + (child.stderr ?? '')};
}

test('control: the unmutated modules pass', {timeout: 150_000}, () => {
  const result = run(CLIENT, []);
  assert.equal(result.status, 0, result.output.slice(-2000));
});
for (const [name, target, replacements] of MUTANTS) test(`J-D3 S4 mutant killed: ${name}`, {timeout: 150_000}, () => {
  const source = readFileSync(fileURLToPath(target), 'utf8');
  for (const [from] of replacements) assert.equal(source.split(from).length, 2, `anchor must be unique: ${from}`);
  const result = run(target, replacements);
  assert.equal(result.error, undefined);
  assert.doesNotMatch(result.output, /SyntaxError|ReferenceError/, 'a broken mutant is not a kill');
  assert.equal(result.status, 1, `SURVIVED: ${name}`);
  assert.match(result.output, /AssertionError|ERR_ASSERTION/);
});
