#!/usr/bin/env node
// Optional F5/F6 argument runs one regression independently for pre-fail and mutation evidence.
import assert from 'node:assert/strict';
import test from 'node:test';
import { serviceEntryMessage } from '../ops/ro-stack/dashboard/service-entry-messages.mjs';

const [finding, ...extra] = process.argv.slice(2);
assert.ok(extra.length === 0 && (finding === undefined || finding === 'F5' || finding === 'F6'),
  'Usage: node scripts/test-g211-cardsyn-fix2-messages.mjs [F5|F6]');

if (!finding || finding === 'F5') {
  test('F5: storage admission rejection describes deposit restrictions and space, not opening storage', () => {
    assert.equal(
      serviceEntryMessage('STORAGE_ADMISSION_REJECTED'),
      '此道具目前無法存入倉庫，請確認道具限制與倉庫空間。',
      'The production lookup must explain item deposit rejection, not storage opening requirements.',
    );
  });
}

if (!finding || finding === 'F6') {
  test('F6: supply stage save failure describes workflow persistence, not a respawn save point', () => {
    assert.equal(
      serviceEntryMessage('SUPPLY_STAGE_SAVE_UNAVAILABLE'),
      '補給流程狀態無法保存，請核對角色現況。',
      'The production lookup must explain supply workflow persistence failure, not a save-point stage.',
    );
  });
}
