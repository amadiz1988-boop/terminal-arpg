// One-off capture (run at origin/main a91d7cba6, before command-table.mjs existed): evaluates the ORIGINAL literals of
// item-action-admission.mjs (commandRoutes + the two regexes) and dashboard.mjs (the ownershipActions literal, before the
// later .add() calls) and writes scripts/g211-tt/pins/base-sets.json. Q1: test-g211-tt-table compares the table-derived
// sets with this file and with `git show <ref>:` when that object exists (extractBaseSets is shared with the test).
// Usage: node scripts/g211-tt/capture-base-pins.mjs <repo> [ref]
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export function extractBaseSets(admissionSource, dashboardSource, deps) {
  const routes = /const commandRoutes = new Set\(\[([\s\S]*?)\]\);/.exec(admissionSource)?.[1];
  const fn = /export function isPlayerCommandRoute[\s\S]*?\n\}/.exec(admissionSource)?.[0];
  const actions = /const ownershipActions = new Set\((\[[\s\S]*?\n\])\);/.exec(dashboardSource)?.[1];
  if (!routes || !fn || !actions) throw new Error('ANCHOR:base literals');
  return {
    commandRoutes: [...routes.matchAll(/'([^']+)'/g)].map(match => match[1]),
    commandRoutePatterns: [...fn.matchAll(/(\/\^[^\n]*?\/)\.test\(path\)/g)].map(match => match[1]),
    ownershipActions: vm.runInNewContext(actions, deps),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const repo = process.argv[2] ?? '.', ref = process.argv[3] ?? 'a91d7cba6';
  const show = path => execFileSync('git', ['-C', repo, 'show', `${ref}:${path}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const base = new URL('../../', import.meta.url);
  const { AUCTION_ACTIONS } = await import(new URL('ops/ro-stack/dashboard/auction-contract.mjs', base));
  const { CHAT_ACTIONS } = await import(new URL('ops/ro-stack/dashboard/public-chat-contract.mjs', base));
  const { VOICE_ACTION } = await import(new URL('ops/ro-stack/dashboard/voice-message-contract.mjs', base));
  const sets = extractBaseSets(show('ops/ro-stack/item-action-admission.mjs'), show('ops/ro-stack/dashboard.mjs'),
    { AUCTION_ACTIONS, CHAT_ACTIONS, VOICE_ACTION });
  writeFileSync(new URL('./pins/base-sets.json', import.meta.url), JSON.stringify({ ref, ...sets }, null, 1) + '\n');
  console.log(sets.commandRoutes.length, sets.commandRoutePatterns.length, sets.ownershipActions.length);
}
