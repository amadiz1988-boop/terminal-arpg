import { it } from 'vitest';
import { directionCase } from './fixtures/ro-appearance-r3-dir-case.mjs';

it('r3 splits only oversized groups by original ACT direction, preserving mixed group refs and actual h16 accounting', directionCase, 60000);
