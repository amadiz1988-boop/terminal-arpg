// G8L-211 TT: C1 measured on the pinned reason-codes.json: which player codes have no Chinese player text today. Until W-RESULT
// builds the single text function this is the union of the tables that exist (reason-text.mjs), i.e. a lower bound on what is
// missing. The list is pinned in pins/c1-missing.json and can only SHRINK (a code fixed must be deleted from the pin; a new
// code without text, or a code that lost its text, fails).
import { readFileSync } from 'node:fs';
import { checkC1 } from './runner.mjs';
import { createRealPage } from './page.mjs';
import { reasonText } from './reason-text.mjs';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
export const reasonCodesFile = () => read('../../../docs/g211/native-contract/reason-codes.json');
// reason-codes.json has no `audience` yet (TT-N adds it): lower-case keys are test fixtures / variable names, upper-case are player codes.
export const audienceOf = code => (code === code.toUpperCase() ? 'player' : 'test');

export function allCodes(file = reasonCodesFile()) {
  return [...Object.entries(file.codes).map(([code, entry]) => ({ code, kind: entry.kind, audience: entry.audience ?? audienceOf(code), pushOnly: false })),
    ...Object.entries(file.pushOnly ?? {}).map(([code, entry]) => ({ code, kind: entry.kind, audience: entry.audience ?? audienceOf(code), pushOnly: true }))];
}

export function measureC1(codes = allCodes()) {
  const { StateDelta } = createRealPage();
  const generic = { UNCERTAIN: StateDelta.COMMAND_OUTCOME_TEXT.UNCERTAIN, PROGRESS: StateDelta.COMMAND_OUTCOME_TEXT.CHECKING };
  const failures = checkC1(codes, reasonText, generic);
  const missing = failures.map(line => /^C1_TEXT:(\S+)/.exec(line)[1]).sort();
  return { failures, missing, players: codes.filter(entry => entry.audience === 'player').length };
}
