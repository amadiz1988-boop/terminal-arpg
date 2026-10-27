// G8L-211 W1: the one reader of Native's standby-reasons.json (tools/pa-command-contract/, the authority table + generator output).
// Web only validates the artifact and compares it with another copy of itself; it never re-derives the set from C++ (no fallback).
// Pure functions over a Buffer / parsed object. Identity of a site is what Native publishes: code + qualified function (namespace
// included) + immediate consumer (via) + occurrence count + live flag; forwarders add the parameter position. C++ parameter types and
// the .inc namespace / default-type cases are proven by Native's test-standby-reasons.py, not here.
import { createHash } from 'node:crypto';

export const STANDBY_FILE = 'standby-reasons.json';
export const STANDBY_SCHEMA = 1;
export const STANDBY_CHANNEL = 'PHASE.standbyReason';
const CODE = /^[A-Z][A-Z0-9_]*$/;
const NOT_HASHED = ['_comment', 'semanticHash', 'provenance']; // Native: file/line provenance is outside semanticHash

// Same projection as Native standby_reasons.py: sha256(json.dumps(artifact, sort_keys=True, separators=(',', ':'), ensure_ascii=False)).
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
  : value && typeof value === 'object' ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
    : JSON.stringify(value);
export const semanticHashOf = artifact => createHash('sha256').update(canonical(Object.fromEntries(Object.entries(artifact).filter(([key]) => !NOT_HASHED.includes(key))))).digest('hex');

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Returns { artifact, errors }. Any error means the artifact must not be used (fail closed; nothing falls back to C++).
export function readStandbyArtifact(buffer) {
  const errors = [];
  let artifact;
  try { artifact = JSON.parse(Buffer.from(buffer).toString('utf8')); } catch (error) { return { artifact: null, errors: [`STANDBY_ARTIFACT_BAD:${STANDBY_FILE} is not JSON (${error.message})`] }; }
  if (!isObject(artifact)) return { artifact: null, errors: [`STANDBY_ARTIFACT_BAD:${STANDBY_FILE} is not an object`] };
  if (artifact.schemaVersion !== STANDBY_SCHEMA) errors.push(`STANDBY_VERSION:schemaVersion ${JSON.stringify(artifact.schemaVersion)} is not ${STANDBY_SCHEMA}`);
  if (artifact.channel !== STANDBY_CHANNEL) errors.push(`STANDBY_CHANNEL:channel ${JSON.stringify(artifact.channel)} is not ${STANDBY_CHANNEL}`);
  if (!isObject(artifact.codes) || !Object.keys(artifact.codes).length) errors.push('STANDBY_ARTIFACT_BAD:codes is missing or empty');
  if (!Array.isArray(artifact.sites)) errors.push('STANDBY_ARTIFACT_BAD:sites is not an array');
  if (!Array.isArray(artifact.forwarders)) errors.push('STANDBY_ARTIFACT_BAD:forwarders is not an array');
  if (errors.length) return { artifact, errors };
  const sited = new Set();
  for (const [code, entry] of Object.entries(artifact.codes)) {
    if (!CODE.test(code)) errors.push(`STANDBY_ARTIFACT_BAD:code ${JSON.stringify(code)} is not UPPER_SNAKE`);
    if (typeof entry?.live !== 'boolean') errors.push(`STANDBY_ARTIFACT_BAD:${code} has no boolean live`);
  }
  for (const [index, site] of artifact.sites.entries()) {
    const where = `sites[${index}]`;
    if (!Object.hasOwn(artifact.codes, site?.code)) errors.push(`STANDBY_SITE_ORPHAN:${where} names ${JSON.stringify(site?.code)} which is not in codes`);
    else sited.add(site.code);
    if (typeof site?.function !== 'string' || !site.function) errors.push(`STANDBY_ARTIFACT_BAD:${where} has no qualified function`);
    if (!Number.isInteger(site?.count) || site.count < 1) errors.push(`STANDBY_ARTIFACT_BAD:${where} count is not a positive integer`);
    if (typeof site?.live !== 'boolean') errors.push(`STANDBY_ARTIFACT_BAD:${where} has no boolean live`);
  }
  for (const [code, entry] of Object.entries(artifact.codes)) if (entry?.origin === 'site' && !sited.has(code)) errors.push(`STANDBY_SITE_MISSING:${code} is origin "site" but has no site`);
  if (artifact.semanticHash !== semanticHashOf(artifact)) errors.push('STANDBY_HASH:semanticHash does not match the artifact content (hand-edited? re-sync)');
  return { artifact, errors };
}

// The codes the player can meet as PHASE standbyReason: those the table marks live. Non-live codes (pickup-only inventory reasons) are
// in the table but never reach the channel, so they need no standby sentence.
export const liveCodes = artifact => Object.entries(artifact.codes).filter(([, entry]) => entry.live).map(([code]) => code).sort();
export const sitesOf = (artifact, code) => artifact.sites.filter(site => site.code === code).map(site => `${site.function}${site.via ? `->${site.via}` : ''} x${site.count}`);

const siteKey = site => `${site.code}|${site.function}|${site.via ?? ''}|${site.count}|${site.live}`;
const forwarderKey = fwd => `${fwd.function}#${fwd.param}->${[...(fwd.via ?? [])].sort().join(',')}`;
const multiset = keys => keys.sort();

// Code-level and site-level difference between two artifacts (sorted multisets, never a Set: a duplicated site changes the count).
export function diffStandby(committed, fresh) {
  const failures = [];
  const a = committed?.codes ?? {}, b = fresh?.codes ?? {};
  for (const code of Object.keys(b)) if (!a[code]) failures.push(`STANDBY_CODE_NEW:${code} is not in the pinned ${STANDBY_FILE}`);
  for (const code of Object.keys(a)) if (!b[code]) failures.push(`STANDBY_CODE_GONE:${code} is no longer in Native's table`);
  for (const code of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!a[code] || !b[code]) continue;
    if (a[code].live !== b[code].live) failures.push(`STANDBY_LIVE_DIFF:${code}`);
    const left = multiset((committed.sites ?? []).filter(site => site.code === code).map(siteKey));
    const right = multiset((fresh.sites ?? []).filter(site => site.code === code).map(siteKey));
    if (JSON.stringify(left) !== JSON.stringify(right)) failures.push(`STANDBY_SITE_DIFF:${code}`);
  }
  if (JSON.stringify(multiset((committed?.forwarders ?? []).map(forwarderKey))) !== JSON.stringify(multiset((fresh?.forwarders ?? []).map(forwarderKey)))) failures.push('STANDBY_FORWARDER_DIFF:forwarders changed (function, parameter position or consumers)');
  return failures;
}
