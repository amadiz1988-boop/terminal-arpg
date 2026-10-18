// W2 fix21 M1 (整合預演 r4 §2 M1, DECISIONS 2026-10-19「整合預演 r4 的三個 W2 退步」): 「凡是明標 refused 的碼，都必須有白話文字」.
// The server half (every refused code reaches the page as body.code) is test-w2-fix21-refused-codes-reach.mjs. This is the page half:
// scan the production source for every refused code and require a plain sentence for it in the page's shared reason table.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { refusedCodes } from './lib/w2-refused-codes.mjs';

const context = { setTimeout, clearTimeout };
context.globalThis = context;
const stateDelta = process.env.STATE_DELTA ? readFileSync(process.env.STATE_DELTA, 'utf8') : readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8');
runInNewContext(stateDelta, context);
const { knownReasonText } = context.StateDelta;
const cjk = /[一-鿿]/;

test('M1：每個標 refused 的原因碼，頁面都有白話中文（不是空的、不是英文碼本身）', () => {
  const codes = refusedCodes();
  assert.ok(codes.length >= 40, `scan found ${codes.length} codes`);
  const missing = codes.filter(({ code }) => { const text = knownReasonText(code); return !(typeof text === 'string' && cjk.test(text) && text !== code); }).map(({ code }) => code);
  assert.deepEqual(missing, [], '這些 refused 碼在頁面沒有白話文字：\n' + missing.join('\n'));
});

test('M1：白話文字不含英文原因碼（畫面不出現英文代碼）', () => {
  const leaking = refusedCodes().filter(({ code }) => /[A-Z_]{6,}|stale_revision/.test(String(knownReasonText(code) ?? '')) ).map(({ code }) => code);
  assert.deepEqual(leaking, []);
});

test('M1：r4 的五條：卡普拉／商人／精煉／合成的過期選擇與 stale_revision', () => {
  for (const code of ['KAFRA_SELECTION_STALE', 'MERCHANT_SELECTION_STALE', 'REFINE_SELECTION_STALE', 'CARD_SYNTHESIS_SELECTION_STALE', 'stale_revision'])
    assert.ok(cjk.test(String(knownReasonText(code))), code);
});
