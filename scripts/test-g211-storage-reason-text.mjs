// Native #245 / G8L-211: the server owns storage admission; the Web only words its pushed reasonCode.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { ReasonText } from '../ops/ro-stack/dashboard/reason-text.generated.mjs';
import { kafraReasonMessage } from '../ops/ro-stack/dashboard/kafra-ui.mjs';

const context = { setTimeout, clearTimeout, AbortController };
context.globalThis = context;
for (const file of ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js']) {
  runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url), 'utf8'), context);
}

// Expected wording is specified by prompt.txt:3, not derived from the translation table.
for (const [reasonCode, sentence] of [
  ['STORAGE_ACCESS_DENIED', '無法使用倉庫'],
  ['STORAGE_INTERACTION_REQUIRED', '倉庫需要互動確認'],
]) {
  test(`Native storage rejection ${reasonCode} displays its player sentence`, () => {
    const command = { status: 'REJECTED', reasonCode };
    assert.equal(context.StateDelta.commandOutcome(command), 'REJECTED');
    assert.equal(ReasonText.text(command.reasonCode), sentence);
    assert.equal(context.ReasonText.text(command.reasonCode), sentence);
    assert.equal(kafraReasonMessage(command.reasonCode), sentence);
    assert.equal(context.StateDelta.automationReasonText(command.reasonCode), sentence);
    assert.equal(context.StateDelta.itemRefusalText(command), sentence);
  });
}
