// Bounded resends belong only to game-command acceptance, never to reads/settings.
import './command-tracking.js';
import {requestResponseJson} from './http-read.mjs';
import {stateFetch} from './state-write.mjs';
// C8 and its one-shot delivery control share the existing command address.
export const commandPath = (charId, commandId) => `/api/ro/agents/${charId}/ownership/commands${commandId ? '/' + commandId : ''}`;
// Exactly one control attempt; never feed abandon back into the original-operation resend loop.
export async function abandonCommand(charId, commandId, {signal, setTimer, clearTimer, deadline, isCurrent} = {}) {
  const {response, data} = await requestResponseJson(stateFetch,
    commandPath(charId), {method: 'POST', signal, setTimer, clearTimer, deadline, isCurrent,
      headers: {'Content-Type': 'application/json'}, body: JSON.stringify({action: 'abandon', commandId})});
  if (!response.ok) throw Object.assign(Error('COMMAND_ABANDON_UNKNOWN'), {status: response.status});
  return data.command ?? null;
}
export async function requestCommandResponseJson(fetchImpl, url, options = {}) {
  const {random, isCurrent, setTimer, clearTimer, signal, firstDeadline, charId: requestedCharId, ...request} = options;
  let body;
  try {body = JSON.parse(request.body);} catch {throw Error('COMMAND_BODY_INVALID');}
  const commandId = body?.commandId;
  const pathCharId = /\/agents\/(\d+)\//.exec(String(url))?.[1];
  const charId = requestedCharId ?? globalThis.StateDelta?.commands?.charOf?.(commandId) ??
    (pathCharId === undefined ? null : Number(pathCharId));
  let attempts = 0;
  // web-perf-bisect r6: every command the page sends passes here; the page's roTravelCover (app.js) turns the eye black now if it is a travel to
  // another map, and takes the black away again on a refusal.
  const cover = globalThis.roTravelCover?.sent?.(url, body, commandId) === true ? globalThis.roTravelCover : null;
  let received;
  try { received = await globalThis.CommandTracking.post((active, retry) => {
    attempts += 1;
    // The body is byte-identical on every attempt. Only a resend says so: the server may then spend one durable read
    // to answer a request the changed world would refuse (W2 SQL boundary). A first attempt never pays that read.
    const marked = () => {
      if (typeof Headers !== 'undefined' && request.headers instanceof Headers) { const copy = new Headers(request.headers); copy.set('x-command-resend', '1'); return copy; }
      return {...request.headers, 'x-command-resend': '1'};
    };
    const headers = retry > 0 ? marked() : request.headers;
    return requestResponseJson(fetchImpl, url, {...request, ...(headers ? {headers} : {}), signal: active, isCurrent, setTimer, clearTimer, deadline: retry === 0 ? firstDeadline : null});
  }, {commandId, charId, signal, isCurrent, random, setTimer, clearTimer}); }
  catch (error) { cover?.refused?.(commandId); throw error; }
  if (!received.response.ok) cover?.refused?.(commandId);
  // A later refusal says nothing about an earlier POST whose acknowledgement was lost, unless the server says it checked:
  // admission: 'refused' (a first attempt, or a refusal decided by the request body alone). An empty lookup proves nothing (fix13): it is unknown.
  return attempts > 1 && !received.response.ok && !globalThis.CommandTracking.bodyAdmissionRefused(received.data) ? {...received, acceptanceUnknown: true} : received;
}
export async function requestCommandJson(fetchImpl, url, options) {
  const {response, data, acceptanceUnknown} = await requestCommandResponseJson(fetchImpl, url, options);
  if (!response.ok) throw Object.assign(Error(data?.error || '指令回覆尚未確認'),
    {status: response.status, code: data?.code ?? data?.error, data, acceptanceUnknown});
  return data;
}
// W2 fix21 (整合預演 r4 M1): the plain-language reason of a refused POST. The server sends the reason as body.code (error.code); the shared
// table (StateDelta.knownReasonText) or the caller's own table turns it into a sentence. A Chinese sentence from the server is shown as it is;
// anything else gets the generic line. An English code never reaches the screen.
const GENERIC_REFUSAL = '這次操作沒有完成，請稍後再試';
export function refusalReason(error, own = {}) {
  for (const raw of [error?.code, error?.data?.code, error?.message]) {
    const code = String(raw ?? '').trim();
    if (!code) continue;
    if (Object.hasOwn(own, code)) return own[code];
    const known = globalThis.StateDelta?.knownReasonText?.(code);
    if (known) return known;
  }
  const message = String(error?.message ?? '').trim();
  return /[一-鿿]/.test(message) ? message : GENERIC_REFUSAL;
}
// Full HTTP errors stop resending. Only proven admission refusals stop observing.
export const commandAdmissionRefused = error => globalThis.CommandTracking.commandAdmissionRefused(error);
