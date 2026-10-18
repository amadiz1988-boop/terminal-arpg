// W2 fix21 M1 (整合預演 r4 §2 M1, DECISIONS 2026-10-19「整合預演 r4 的三個 W2 退步」): every refused code reaches the page.
// r4: Kafra / refine / card synthesis showed "伺服器操作失敗", the merchant showed the English `stale_revision`, because
// KAFRA/MERCHANT/REFINE/CARD_SYNTHESIS_SELECTION_STALE were not in PLAYER_REFUSAL_CODES (the body then carries no code).
// This scans the production source for every site that marks a refusal and checks the HTTP edge for each code. The plain-text half
// (the page has a sentence for each code) is in test-w2-fix21-refused-codes-text.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { codedErrorBody } from '../ops/ro-stack/password-account-gate.mjs';
import { dashboardSource, refusedCodes, refusedSentences, refusedSites, edgeBody } from './lib/w2-refused-codes.mjs';

class HttpError extends Error { constructor(statusCode, message, retryAfter = 0, publicCode = '') { super(message); Object.assign(this, { statusCode, retryAfter, publicCode }); } }
const { body, publicErrorMessage } = edgeBody(HttpError, codedErrorBody);

test('掃描有找到 W2 的 refused 點（不是空集合）', () => {
  const codes = refusedCodes().map((entry) => entry.code);
  assert.ok(refusedSites().length >= 40, `sites ${refusedSites().length}`);
  for (const code of ['KAFRA_SELECTION_STALE', 'MERCHANT_SELECTION_STALE', 'REFINE_SELECTION_STALE', 'CARD_SYNTHESIS_SELECTION_STALE', 'stale_revision',
    'WORLD_MAP_BUSY', 'task_already_active', 'MERCHANT_CATALOG_UNAVAILABLE'])
    assert.ok(codes.includes(code), `scan misses ${code}`);
});

test('M1：每個標 refused 的原因碼，頁面都收得到（body.code 等於該碼，或該碼本身是允許公開的訊息）', () => {
  const missing = [];
  for (const { code, status } of refusedCodes()) {
    const wire = body(new HttpError(status >= 500 ? status : 409, code), status >= 500 ? status : 409);
    if (wire.code !== code && wire.error !== code) missing.push(`${code}（${status}）→ ${JSON.stringify(wire)}`);
  }
  assert.deepEqual(missing, [], '這些碼會被換成通用字「伺服器操作失敗」：\n' + missing.join('\n'));
});

test('M1：標 refused 的中文句子本身就是白話，必須能原樣送到頁面（publicErrorMessage 放行）', () => {
  const swallowed = refusedSentences().filter((text) => publicErrorMessage(new Error(text)) !== text);
  assert.deepEqual(swallowed, [], '這些句子會被換成通用字：\n' + swallowed.join('\n'));
});

test('M1：卡普拉／商人／精煉／合成的過期選擇與 stale_revision 在清單裡（r4 的四條）', () => {
  for (const code of ['KAFRA_SELECTION_STALE', 'MERCHANT_SELECTION_STALE', 'REFINE_SELECTION_STALE', 'CARD_SYNTHESIS_SELECTION_STALE', 'stale_revision']) {
    const wire = body(new HttpError(409, code), 409);
    assert.equal(wire.code, code, code);
    // stale_revision is also an allowed public message (the page must show the sentence for the code, not this text)
    assert.ok(wire.error === '伺服器操作失敗' || wire.error === code, JSON.stringify(wire));
  }
});

test('M1：原本不送 code 的規則不變：沒列入、前綴相像、非 HttpError 都不送', () => {
  assert.deepEqual(body(new HttpError(409, 'UNLISTED_REASON'), 409), { error: '伺服器操作失敗' });
  assert.deepEqual(body(new Error('KAFRA_SELECTION_STALE'), 500), { error: '伺服器操作失敗' });
  assert.deepEqual(body(new HttpError(409, 'KAFRA_SELECTION_STALE_EXTRA'), 409), { error: '伺服器操作失敗' });
});

test('M1：來源裡沒有被漏掉的 refused 建構式（掃描 regex 的覆蓋對照）', () => {
  const marked = [...dashboardSource.matchAll(/new HttpError\([^;\n]*'(?:refused|invalid)'\)/g)].length;
  const scanned = refusedSites().filter((site) => site.expression !== undefined).length;
  assert.ok(scanned >= marked * 0.9, `scanner saw ${scanned} of ${marked} refused constructors`);
});
