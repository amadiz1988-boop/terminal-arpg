// G8L-211 TT: "origin/main" for the ratchet = the merge-base with it (scripts/lib/main-baseline.mjs). The same convention as P-GUARD: compare with `git show <ref>:<file>`; a ref that cannot be
// resolved is a FAILURE (never a skip). While the table itself is not on origin/main yet (the first merge) the committed
// pins/initial-ratchet.json is the baseline; after that merge origin/main always has the table and the pin is unused.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { snapshotOf } from './ratchet.mjs';
import { mainBaselineSha } from '../main-baseline.mjs';

const root = new URL('../../../', import.meta.url);
const cwd = root.pathname.replace(/^\/([A-Za-z]:)/, '$1');
export const baseRefName = () => process.env.G211_TT_BASE_REF || mainBaselineSha(cwd);
const git = args => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
export const refExists = ref => { try { git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]); return true; } catch { return false; } };
export function gitShow(ref, path) { try { return git(['show', `${ref}:${path}`]); } catch { return null; } }
export const today = () => process.env.G211_TT_TODAY || new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });

const TABLE = 'ops/ro-stack/command-table.mjs', REGISTERS = 'scripts/g211-tt/registers.mjs';
// True once origin/main (the base ref) has the command table: from then on the ratchet, not the Q1 pins, is the comparison.
// Only "the base commit has no such file" is false; an unresolvable base or any git failure THROWS (same fail-closed rule as loadBaseSnapshot).
export const tableInBase = () => {
  const ref = baseRefName();
  if (!refExists(ref)) throw new Error(`RATCHET_BASE_MISSING:${ref} cannot be resolved (CI: git fetch origin main first)`);
  return git(['ls-tree', '--name-only', ref, '--', TABLE]).trim() !== '';
};
export async function loadBaseSnapshot() {
  const ref = baseRefName();
  if (!refExists(ref)) throw new Error(`RATCHET_BASE_MISSING:${ref} cannot be resolved (CI: git fetch origin main first)`);
  const table = gitShow(ref, TABLE), registers = gitShow(ref, REGISTERS);
  if (table === null || registers === null) {
    const pinned = JSON.parse(readFileSync(new URL('scripts/g211-tt/pins/initial-ratchet.json', root), 'utf8'));
    return { snapshot: pinned, source: `initial pin (${ref} has no command table yet)` };
  }
  const dir = mkdtempSync(join(tmpdir(), 'g211-tt-base-'));
  // Preserve relative imports when a base register re-exports the runtime route table (G0).
  mkdirSync(join(dir, 'ops/ro-stack'), { recursive: true });
  mkdirSync(join(dir, 'scripts/g211-tt'), { recursive: true });
  writeFileSync(join(dir, TABLE), table);
  writeFileSync(join(dir, REGISTERS), registers);
  const routes = gitShow(ref, 'ops/ro-stack/route-table.mjs');
  if (routes !== null) writeFileSync(join(dir, 'ops/ro-stack/route-table.mjs'), routes);
  const [{ COMMAND_TABLE, PACKAGE_DUE, REASON_OWNER }, regs] = await Promise.all([import(pathToFileURL(join(dir, TABLE))), import(pathToFileURL(join(dir, REGISTERS)))]);
  return { snapshot: snapshotOf(COMMAND_TABLE, { fields: regs.FIELD_GROUPS, codes: regs.CODE_GROUPS, pending: regs.PENDING, serverOnly: regs.SERVER_ONLY, queued: (regs.NOT_COMMAND_ROUTES ?? []).filter(entry => entry.queues === true) },
    { packageDue: PACKAGE_DUE, reasonOwner: REASON_OWNER }), source: ref };
}
