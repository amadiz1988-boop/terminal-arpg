// G8L-211 TT: framework mutation switch. G211_TT_MUTANT=<id> weakens exactly ONE check of the framework, in memory, for the
// mutation run (scripts/g211-tt/mutants.mjs); the repo files are never touched. Unset = every check at full strength.
export const MUTANT = process.env.G211_TT_MUTANT ?? '';
export const mutant = id => MUTANT === id;
// id -> what is weakened -> which test file must go red (PLAN §8.1). The runner of mutants checks this list is complete.
export const FRAMEWORK_MUTANTS = Object.freeze({
  M1: 'A1 does not count SQL statements', M2: 'A2 allows 2 writes', M3: 'A2 ignores world reads', M4: 'A2 ignores Native waits',
  M5: 'A2 does not compare the written action', M6: 'A3a does not compare relay bytes', M7: 'A3a does not limit cells',
  M8: 'A3b accepts code-looking text', M9: 'A3c accepts UNCERTAIN shown as success', M10: 'A3d allows duplicate notifications',
  M11: 'A4 does not count GETs after a result', M12: 'B1 skips unmapped keys', M13: 'B2 does not limit cells',
  M14: 'B3 does not compare sizes', M15: 'C1 accepts empty text', M16: 'C3 does not look up nativeCode',
  M17: 'C4 does not compare the three classifications', M18: 'ratchet does not compare legacy count / deadline',
  M19: 'pin does not verify the manifest hashes', M20: 'row completeness skips the examples',
  M21: 'A2b does not count the resend', M22: 'legacy evidence never reports stale', M23: 'wired rows may stay in the allowlist',
  M24: 'a row deadline may be earlier than its owner packs', M25: 'a row deadline may be later than its owner packs', M26: 'a package due date may move later without a decision card',
  M27: 'a package may be extended more than once', M28: 'A3e lets the 202 start the film', M29: 'A3e does not require the stage frame to start the film',
  M30: 'A3e allows a film to start twice', M31: 'F numbers are not compared with the registry route entries', M32: 'registryFlow strays are not reported',
  M33: 'A4 ignores the fixture IDLE_REPEAT_READ verdict', M34: 'film column accepts any value', M35: 'register group deadlines are not compared with their owner pack', M36: 'A4 does not check the page took the result',
  M37: 'the route scan finds no path to the Native command queue', M38: 'a route that reaches the queue and has no row is only ROUTE_UNCLASSIFIED', M39: 'a NOT_COMMAND entry may also have a row',
  M40: 'a NOT_COMMAND route that reaches the queue need not say queues:true', M41: 'a stale NOT_COMMAND entry is not reported', M42: 'a row native action is not looked up in the Native registry',
  M43: 'the accepted action values of a route are not read', M44: 'a row action the route does not accept is not reported', M45: 'an accepted action with no row is not reported',
  M46: 'filmFollow accepts any value anywhere', M47: 'A3e follow-up: the phase name or a wrong stage starts the film', M48: 'A3e follow-up: a system trip (dest.by not player) starts the film',
  M49: 'A3e follow-up: the PHASE marker may fail to start the film', M50: 'A3e follow-up: a second film for the same command', M51: 'a queues:true debt may be listed without an owner pack deadline',
});
