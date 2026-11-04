// Independent oracle: D61 prompt (2026-11-04), WCAG 2.2 SC 1.4.3 / G18 (4.5:1).
import test from 'node:test';
import {checkListContrast} from './lib/lobby-list-contrast-check.mjs';

test('lobby list follows the film brightness without changing layout or labels', {timeout: 120000}, async () => {
  await checkListContrast();
});
