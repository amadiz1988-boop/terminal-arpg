// G8L-211 TT: C1 counts only registered sentences from the same generated ReasonText as the server/browser.
// ReasonText.text() always has a generic fallback; using it here would hide missing player text.
import { ReasonText } from '../../../ops/ro-stack/dashboard/reason-text.generated.mjs';

export const hasReasonTextModule = true;
export const reasonTextSource = 'ReasonText';
export function reasonText(code, context) {
  return ReasonText.known(code, context);
}
