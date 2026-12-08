// G8L-211 沉浸模式 第一期: the director's rules on the real module (scripts/lib/odin-immersive-rules.mjs is the table; the same table kills the
// mutants in test-g211-odin-immersive-mutations.mjs). Pure logic on a made-up clock: no browser, no wall clock.
import test from 'node:test';
import * as director from '../ops/ro-stack/dashboard/odin-immersive.mjs';
import { RULES } from './lib/odin-immersive-rules.mjs';
import { COMBO_RULES } from './lib/odin-immersive-combo-rules.mjs';
import { KIT_RULES } from './lib/odin-immersive-kit-rules.mjs';
import { MELEE_RULES } from './lib/odin-immersive-melee-rules.mjs';
import { INSERT_RULES } from './lib/odin-immersive-insert-rules.mjs';

for (const [name, rule] of [...RULES, ...COMBO_RULES, ...KIT_RULES, ...MELEE_RULES, ...INSERT_RULES]) void test(name, () => rule(director));
