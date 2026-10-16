// G8L-257: auction read rows must expose frozen/protected as real booleans.
// MariaDB JSON_OBJECT returned EXISTS() as "0", which the buy sheet read as frozen
// (truthy) and so blocked every purchase with "Zeny 不足".
import assert from 'node:assert/strict';
import { decodeAuctionRows } from '../ops/ro-stack/auction-read-model.mjs';

const hex = (o) => Buffer.from(JSON.stringify(o), 'utf8').toString('hex');
const rows = decodeAuctionRows([
  hex({ id: '1', frozen: '0' }), hex({ id: '2', frozen: '1' }), hex({ id: '3', frozen: 0 }), hex({ id: '4', frozen: 1 }),
  hex({ id: '5', frozen: true }), hex({ id: '6', frozen: false }), hex({ id: '7', protected: '0' }), hex({ id: '8', protected: '1' }),
  hex({ id: '9', read: '0' }),
].join('\n'));
assert.deepEqual(rows.map((r) => r.frozen), [false, true, false, true, true, false, undefined, undefined, undefined]);
assert.deepEqual(rows.slice(6, 8).map((r) => r.protected), [false, true]);
assert.equal('frozen' in rows[6], false);
assert.equal(rows[8].read, '0');
assert.equal(!rows[0].frozen, true);
assert.deepEqual(decodeAuctionRows(''), []);
assert.throws(() => decodeAuctionRows('zz'), /AUCTION_READ_ENCODING_INVALID/);
console.log('test-auction-read-model-flags: PASS');
