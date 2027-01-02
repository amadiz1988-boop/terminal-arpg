import assert from 'node:assert/strict';
import {collectionExchange} from '../ops/ro-stack/dashboard/equipment-collection-entry.mjs';

for (const outcome of ['BAG','MAIL','CANCEL','UNKNOWN','wrong key','disconnect','stale','refresh error']) {
  const saved = {volume: 131, query: '吉芬', scroll: 174};
  const events = [];
  const visit = collectionExchange({
    async openExchange({equipmentId, returnKey}) {
      events.push(equipmentId);
      if (outcome === 'disconnect') throw Error('lost');
      return {returnKey: outcome === 'wrong key' ? 'other' : returnKey,
        status: ['wrong key','refresh error'].includes(outcome) ? 'BAG' : outcome};
    }
  }, {
    leave: () => saved,
    current: value => value === saved && outcome !== 'stale',
    refresh(id) { events.push('refresh ' + id); if (outcome === 'refresh error') throw Error('offline'); },
    restore(value, status) { assert.equal(value, saved); events.push(status); }
  });
  await visit(-1);
  await Promise.all([visit(1556),visit(1556)]);
  const expected = {
    BAG: ['refresh 1556','BAG'], MAIL: ['MAIL'], CANCEL: ['CANCEL'], stale: [],
    'refresh error': ['refresh 1556','REFRESH_FAILED'],
  };
  assert.deepEqual(events, [1556,...(expected[outcome] ?? ['UNKNOWN'])]);
}
console.log('G8L-300 exchange return PASS');
