// Bounded resends belong only to game-command acceptance, never to reads/settings.
import './command-tracking.js';
import {requestResponseJson} from './http-read.mjs';
export async function requestCommandResponseJson(fetchImpl, url, options = {}) {
  const {random, isCurrent, setTimer, clearTimer, signal, ...request} = options;
  let body;
  try {body = JSON.parse(request.body);} catch {throw Error('COMMAND_BODY_INVALID');}
  const commandId = body?.commandId;
  let attempts = 0;
  const received = await globalThis.CommandTracking.post((active, retry) => {
    attempts += 1;
    // The body is byte-identical on every attempt. Only a resend says so: the server may then spend one durable read
    // to answer a request the changed world would refuse (W2 SQL boundary). A first attempt never pays that read.
    const marked = () => {
      if (typeof Headers !== 'undefined' && request.headers instanceof Headers) { const copy = new Headers(request.headers); copy.set('x-command-resend', '1'); return copy; }
      return {...request.headers, 'x-command-resend': '1'};
    };
    const headers = retry > 0 ? marked() : request.headers;
    return requestResponseJson(fetchImpl, url, {...request, ...(headers ? {headers} : {}), signal: active, isCurrent, setTimer, clearTimer});
  }, {commandId, signal, isCurrent, random, setTimer, clearTimer});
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
// Full HTTP errors stop resending. Only proven admission refusals stop observing.
export const commandAdmissionRefused = error => globalThis.CommandTracking.commandAdmissionRefused(error);
