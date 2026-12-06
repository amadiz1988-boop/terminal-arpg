// G8L-211 TW NPC chatter (user 12/06 R4): the rules (scripts/lib/odin-tw-chatter-rules.mjs) on the real module; the same table kills the mutants in
// test-g211-odin-tw-chatter-mutations.mjs. Pure logic on a made-up clock: no browser, no wall clock.
import test from 'node:test';
import * as chatter from '../ops/ro-stack/dashboard/odin-tw-chatter.mjs';
import { RULES } from './lib/odin-tw-chatter-rules.mjs';

for (const [name, rule] of RULES) void test(name, () => rule(chatter));
