// Player text for every service-entry terminal reasonCode (Native reject/fail and Web-side): the `serviceEntry` scope of reason-text.json.
// scripts/test-service-entry-messages.mjs fails when a reachable code has no entry there.
import { ReasonText } from './reason-text.generated.mjs';
export const SERVICE_ENTRY_MESSAGES = ReasonText.scope('serviceEntry');
// Codes with player text ahead of the Native change that emits them.
export const SERVICE_ENTRY_PENDING_NATIVE_CODES = Object.freeze(['SERVICE_ENTRY_DUEL_RESTRICTED', 'SERVICE_ENTRY_PK_RESTRICTED',
  'SERVICE_ENTRY_INTERRUPTED', 'SERVICE_ENTRY_CONFIRM_FAILED', 'AGENT_QUARANTINED_INTERRUPTED', 'RUNTIME_RESTARTED_INTERRUPTED',
  'AGENT_QUARANTINED_RESULT_UNKNOWN', 'RUNTIME_RESTARTED_RESULT_UNKNOWN']);
const FALLBACK = '服務尚未就緒，請重試核對。';
// Unknown codes show the generic line only; the raw code goes to the console for support, never into player text.
export function serviceEntryMessage(code) {
  const text = String(code ?? '').trim();
  if (!text) return FALLBACK;
  const known = ReasonText.known(text, 'serviceEntry');
  if (known !== undefined) return known;
  if (/[一-鿿]/.test(text)) return text; // Dashboard already returned player text.
  console.debug?.('service-entry unknown code', text);
  return FALLBACK;
}
