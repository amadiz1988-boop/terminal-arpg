// Runs the real page against the existing in-memory HTTP fixture, never Native/DB/production.
import {it} from 'vitest';
import {withDraconia, checkDefault} from '../../scripts/lib/draconia-check.mjs';

it('a player with no saved showcase sees Draconia v3', async () => {
  await withDraconia(checkDefault);
}, 90000);
