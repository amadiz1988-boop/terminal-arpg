// G8L-211 TT: C1 measures known generated player sentences against the pinned Native contract.
// pins/c1-missing.json can only SHRINK: a new missing sentence or a lost sentence fails the ratchet.
import { readFileSync } from 'node:fs';
import { ReasonText } from '../../../ops/ro-stack/dashboard/reason-text.generated.mjs';
import { checkC1 } from './runner.mjs';
import { reasonText } from './reason-text.mjs';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
export const reasonCodesFile = () => read('../../../docs/g211/native-contract/reason-codes.json');

export function allCodes(file = reasonCodesFile()) {
  const codes = new Map();
  // A command result wins over push-only, which wins over admission. In particular STORAGE_ACCOUNT_CONFLICT
  // is UNCERTAIN after acceptance but REJECT at admission. Never infer the audience from the code's casing.
  for (const section of ['codes', 'pushOnly', 'admission']) {
    for (const [code, entry] of Object.entries(file[section] ?? {})) {
      if (!codes.has(code)) codes.set(code, { code, kind: entry.kind, audience: entry.audience, pushOnly: section === 'pushOnly' });
    }
  }
  return [...codes.values()];
}

export function measureC1(codes = allCodes()) {
  const generic = { UNCERTAIN: ReasonText.OUTCOME_TEXT.UNCERTAIN, PROGRESS: ReasonText.PROGRESS_TEXT };
  const failures = checkC1(codes, reasonText, generic);
  const missing = failures.map(line => /^C1_TEXT:(\S+)/.exec(line)[1]).sort();
  return { failures, missing, players: codes.filter(entry => entry.audience === 'player').length };
}
