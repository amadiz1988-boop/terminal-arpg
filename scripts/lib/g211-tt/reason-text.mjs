// G8L-211 TT: "the text a player reads for a reason code". PLAN §2.1 wants ONE entry (`ReasonText.text(code, context)`,
// W-RESULT builds it). Until ops/ro-stack/dashboard/reason-text.mjs exists this resolves through the union of the tables that
// exist today (state-delta.js AUTOMATION_REASON_TEXT, SERVICE_ENTRY_MESSAGES, the teleport table) - a lower bound: a code with
// no text in any of them is reported by C1. As soon as the module exists it is the ONLY source, so wiring W-RESULT
// automatically tightens every check (and the old tables no longer hide a gap).
import { existsSync } from 'node:fs';
import { createRealPage } from './page.mjs';
import { SERVICE_ENTRY_MESSAGES } from '../../../ops/ro-stack/dashboard/service-entry-messages.mjs';
import { teleportCodeMessage } from '../../../ops/ro-stack/dashboard/teleport-reason-messages.mjs';

const REASON_TEXT_MODULE = new URL('../../../ops/ro-stack/dashboard/reason-text.mjs', import.meta.url);
export const hasReasonTextModule = existsSync(REASON_TEXT_MODULE);
const single = hasReasonTextModule ? (await import(REASON_TEXT_MODULE)).ReasonText : null;
const { StateDelta } = createRealPage();

export const reasonTextSource = hasReasonTextModule ? 'ReasonText' : 'union-of-existing-tables';
export function reasonText(code, context) {
  if (single) return single.text(code, context);
  const key = String(code ?? '').trim();
  return StateDelta.knownReasonText(key) ?? (Object.hasOwn(SERVICE_ENTRY_MESSAGES, key) ? SERVICE_ENTRY_MESSAGES[key] : undefined)
    ?? teleportCodeMessage(key);
}
