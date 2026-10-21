// W2 fix21 M1 (整合預演 r4 §2 M1, DECISIONS 2026-10-19「整合預演 r4 的三個 W2 退步」): 「凡是明標 refused 的碼，都必須有白話文字」.
// The server half (every refused code reaches the page as body.code) is test-w2-fix21-refused-codes-reach.mjs. This is the page half:
// scan the production source for every refused code and require a plain sentence for it in the page's shared reason table.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { refusedCodes } from './lib/w2-refused-codes.mjs';
import { WEB_ADMISSION_REASON_TEXT } from '../ops/ro-stack/dashboard/standby-reason-text.mjs';

const context = { setTimeout, clearTimeout };
context.globalThis = context;
context.WebAdmissionReasonText = WEB_ADMISSION_REASON_TEXT;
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

// ---- refusalReason (command-post.mjs): what the four service surfaces call on a refused POST ----------------------------------------
import { refusalReason } from '../ops/ro-stack/dashboard/command-post.mjs';
const withShared = (fn) => { const before = globalThis.StateDelta; globalThis.StateDelta = context.StateDelta; try { return fn(); } finally { if (before === undefined) delete globalThis.StateDelta; else globalThis.StateDelta = before; } };
const wire = (code, message = '伺服器操作失敗') => Object.assign(new Error(message), { code, data: { error: message, code, admission: 'refused' } });

test('refusalReason：未知的原因碼（英文）→ 通用白話，不把英文碼顯示在畫面', () => withShared(() => {
  for (const error of [wire('BRAND_NEW_REFUSAL'), wire('brand_new_refusal', 'brand_new_refusal'), new Error('SOME_CODE_ONLY')]) {
    const text = refusalReason(error);
    assert.ok(cjk.test(text) && !/[A-Za-z]{4,}_|_[A-Za-z]{4,}/.test(text), text);
  }
}));
test('refusalReason：已知碼用共用表；自己的表優先；伺服器給的中文句子照原樣；碼優先於訊息', () => withShared(() => {
  assert.equal(refusalReason(wire('REFINE_SELECTION_STALE')), knownReasonText('REFINE_SELECTION_STALE'));
  assert.equal(refusalReason(wire('stale_revision'), { stale_revision: '自己的句子' }), '自己的句子');
  assert.equal(refusalReason(wire('UNLISTED', '操作太快，這次沒有送出')), '操作太快，這次沒有送出');
  assert.equal(refusalReason(wire('KAFRA_SELECTION_STALE', 'stale_revision')), knownReasonText('KAFRA_SELECTION_STALE'));
}));
test('refusalReason：沒有共用表（StateDelta 未載入）也不當機，回自己的表或通用白話', () => {
  const before = globalThis.StateDelta; delete globalThis.StateDelta;
  try {
    assert.equal(refusalReason(wire('KAFRA_SELECTION_STALE'), { KAFRA_SELECTION_STALE: '自己的句子' }), '自己的句子');
    assert.ok(cjk.test(refusalReason(wire('KAFRA_SELECTION_STALE'))));
  } finally { if (before !== undefined) globalThis.StateDelta = before; }
});

// W2 fix23 (review22 M-2): the scan reached two more classes (gacha codes passed as variables, item-action-admission's attribute mark and its
// retryAfter constructor). These are the codes it found that had no sentence; they are listed here so the sentences stay even if the scan is changed.
test('fix23 M-2：gacha、操作太快、操作人數已滿的原因碼都有白話中文，不是英文碼本身', () => {
  const codes = ['PLAYER_COMMAND_RATE_LIMITED', 'ITEM_ACTION_ADMISSION_CAPACITY', 'GACHA_NATIVE_CONTRACT_PENDING', 'GACHA_CHARACTER_UNAVAILABLE',
    'GACHA_COSTUME_LOCKED', 'GACHA_INSUFFICIENT_CURRENCY', 'GACHA_COINS_REQUIRED', 'GACHA_POLICY_PENDING'];
  for (const code of codes) {
    const text = knownReasonText(code);
    assert.ok(typeof text === 'string' && cjk.test(text) && !/[A-Z_]{6,}/.test(text), `${code} → ${text}`);
  }
  assert.equal(knownReasonText('GACHA_INSUFFICIENT_CURRENCY'), '轉蛋代幣不足', '和轉蛋頁自己顯示的句子一致');
});
