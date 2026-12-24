#!/usr/bin/env node
// 倉庫 with the shared list (user, 12/24): what may be stored, the same item after Native moved it, a batch that goes one after another and names where it stopped.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mountKafraSurface} from './lib/kafra-surface-fixture.mjs';
import {snapshot, identity} from './kafra-test-data.mjs';

const bag = (inventoryIndex, itemId, amount, over = {}) => ({inventoryIndex, inventoryGeneration: 10, itemId, amount, name: `物${itemId}`, itemIdentity: {...identity(itemId), ...over}});
function rig(rows) {
  const sent = [], c = {state: 'READY', detail: null, busy: false, pending: null, staleSnapshot: null, snapshot: {...snapshot(), inventory: rows}, open() {}, check() {},
    async submit(row, operation, amount) { sent.push([operation, row.itemId, amount]); c.last = row; c.busy = true; c.state = 'SUBMITTING'; c.update('SUBMITTING', c.snapshot, null); return true; }};
  const ui = mountKafraSurface(c), emit = state => { c.state = state; c.update(state, c.snapshot, c.detail); };
  c.settle = async (state = 'CONFIRMED', detail = null) => {
    c.detail = detail; if (state === 'CONFIRMED') c.snapshot = {...c.snapshot, inventory: c.snapshot.inventory.filter(row => row !== c.last)};
    emit(state); c.busy = false; emit(state); await new Promise(setImmediate); }; // drawn twice, as kafra-ui.mjs submit() does
  return {c, ui, sent};
}

test('存入: worn items are not listed; a locked one is, marked, and stays possible', () => {
  const {ui} = rig([bag(2, 501, 5), bag(3, 1202, 1, {equip: 2}), bag(4, 1203, 1, {equipSwitch: 2}), bag(5, 914, 9, {favorite: 1})]), rows = ui.rows('DEPOSIT');
  assert.deepEqual(rows.map(r => [r.line.item.itemId, r.group, r.line.locked, r.disabled]), [[501, '消耗', false, false], [914, '雜物', true, false]]);
  assert.ok(rows.every(r => !r.line.ticked && !r.line.valuable), 'nothing is ticked beforehand');
  assert.ok(ui.rows('WITHDRAW').every(r => !r.line.locked), 'a storage keeps no lock');
});
test('a batch: one after another, each once; a full storage stops there, by name, in Chinese', async () => {
  const {c, ui, sent} = rig([bag(2, 501, 5), bag(3, 502, 7), bag(4, 503, 1), bag(5, 504, 1)]), list = ui.side('DEPOSIT');
  list.options.start(list.lines.map((line, i) => (i ? line : {...line, quantity: 2}))); await new Promise(setImmediate);
  assert.deepEqual(sent, [['DEPOSIT', 501, 2]]); await c.settle(); assert.equal(sent.length, 2); await c.settle(); assert.equal(sent.length, 3);
  assert.equal(ui.notice.hidden, true, 'the list tells the progress'); await c.settle('REJECTED', 'STORAGE_FULL');
  const end = list.log.at(-1); assert.deepEqual([end.done, end.left, end.running], [2, 2, false]); assert.match(end.reason, /^「物503」倉庫/); assert.doesNotMatch(end.reason, /[A-Z]/);
  assert.equal(ui.notice.hidden, true, 'said once'); await c.settle(); assert.equal(sent.length, 3, 'nothing more is sent');
});
test('取出: Native closed the gap in the storage, the same item is still found; another item in that slot is not taken', async () => {
  const {c, ui, sent} = rig([]), slot = (storageIndex, itemId, refine = 0) => ({storageIndex, itemId, amount: 1, name: `物${itemId}`, itemIdentity: identity(itemId, refine)});
  c.snapshot = {...c.snapshot, storage: [slot(1, 501), slot(2, 1202, 4), slot(3, 1202, 7)]}; c.update('READY', c.snapshot, null);
  const list = ui.side('WITHDRAW'); list.options.start(list.lines.slice(0, 1).concat(list.lines[2])); await new Promise(setImmediate);
  c.snapshot = {...c.snapshot, storage: [slot(1, 1202, 4), slot(2, 1202, 7)]}; await c.settle();
  assert.equal(sent.length, 2); assert.equal(c.last.itemIdentity.refine, 7); assert.equal(c.last.storageIndex, 2);
});
test('closing the window ends the batch', async () => {
  const {c, ui, sent} = rig([bag(2, 501, 5), bag(3, 502, 7)]), list = ui.side('DEPOSIT'); list.options.start(list.lines); await new Promise(setImmediate);
  ui.scene.dispose(); await c.settle(); assert.equal(sent.length, 1);
});
