import {isLocalIngestPath} from './local-ingest-policy.mjs';
// Fixed, versioned executor policy. Never loaded from a Production policy file.
export const WEB_RUNTIME_POLICY_VERSION = 'web-runtime-source-policy-v1';
export const WEB_RUNTIME_SOURCE_CLASSES = Object.freeze({
  DASHBOARD_WEB_SOURCE: Object.freeze({
    paths: Object.freeze(['ops/ro-stack/dashboard.mjs', 'docs/ro-asset-index/equipment.json',
      'docs/ro-asset-index/items.json', 'ops/ro-stack/merchant-category-projection.mjs',
      'ops/ro-stack/player-gameplay-log.mjs',
      'ops/ro-stack/dashboard/app-icon/apple-touch-icon.png',
      'ops/ro-stack/dashboard/app-icon/icon-192.png',
      'ops/ro-stack/dashboard/app-icon/icon-512.png']),
    pattern: '^ops/ro-stack/dashboard/.+\\.(js|mjs|json|css|html)$',
  }),
  DASHBOARD_WEB_RUNTIME_SUPPORT: Object.freeze({
    paths: Object.freeze(['ops/ro-stack/dashboard-db.mjs']),
    source_class: 'GIT_SOURCE',
    evidence_schema: 'dashboard-formatter-contract-v1',
    cases: Object.freeze(['accepted_1', 'rejected', 'normal_result', 'header_first_result',
      'empty_result', 'malformed_result', 'unexpected_shape']),
    expected: Object.freeze({accepted_1:'1\t3\t2', rejected:'0\t3\t2',
      normal_result:'1\ttwo\tNULL', header_first_result:'1', empty_result:'',
      malformed_result:'', unexpected_shape:''}),
  }),
});
export function webRuntimeSourceClass(p) {
  if (isLocalIngestPath(p)) return null;
  if (typeof p !== 'string' || /[\\:\x00-\x1f<>"|?*]/.test(p) || p.split('/').some(x =>
    !x || x === '.' || x === '..' || /[. ]$/.test(x) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(x)))
    return null;
  if (WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_RUNTIME_SUPPORT.paths.includes(p))
    return 'DASHBOARD_WEB_RUNTIME_SUPPORT';
  if (WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_SOURCE.paths.includes(p))
    return 'DASHBOARD_WEB_SOURCE';
  if (new RegExp(WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_SOURCE.pattern).test(p))
    return 'DASHBOARD_WEB_SOURCE';
  return null;
}
export function runtimeSupportChanges(release) {
  return release.changes.filter(r => webRuntimeSourceClass(r.path) === 'DASHBOARD_WEB_RUNTIME_SUPPORT');
}
// Extra evidence travels in the existing hash-bound evidence array. Old releases
// and historical receipts keep their original shape and validation.
export function assertRuntimeSupportEvidence(release, report, phase, {readEvidence, deployedHash}) {
  const changes = runtimeSupportChanges(release);
  if (!changes.length) return;
  const policy = WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_RUNTIME_SUPPORT;
  const fail = (ok, code) => { if (!ok) throw Error('V2_FORMATTER_' + code); };
  const refs = report.evidence.filter(e => e.kind === policy.evidence_schema);
  fail(refs.length === 1, 'CONTRACT_REQUIRED');
  const e = readEvidence(refs[0]);
  fail(e.schema_version === policy.evidence_schema && e.phase === phase &&
    e.release_id === release.release_id && e.owner_task_id === release.owner_task_id &&
    e.web_sha === release.sources.web.sha && e.manifest_digest === release.digest, 'IDENTITY');
  fail(changes.length === 1 && e.path === changes[0].path &&
    e.formatter_sha256 === changes[0].after_sha256, 'FILE_IDENTITY');
  fail(e.cases && Object.keys(e.cases).length === policy.cases.length &&
    policy.cases.every(k => e.cases[k]?.pass === true &&
      e.cases[k].expected === policy.expected[k] && e.cases[k].actual === policy.expected[k]), 'CASES');
  // Source logs and API/readback records are separately hash-bound; a parser
  // PASS boolean alone never satisfies the extra contract.
  fail(e.source_log && readEvidence(e.source_log, false).trim().length > 0, 'SOURCE_LOG');
  if (phase === 'live') {
    fail(deployedHash(e.path) === e.formatter_sha256, 'DEPLOYED_IDENTITY');
    const api = readEvidence(e.api_readback);
    fail(api.schema_version === 'dashboard-formatter-readback-v1' &&
      api.release_id === release.release_id && api.owner_task_id === release.owner_task_id &&
      api.manifest_digest === release.digest && api.formatter_sha256 === e.formatter_sha256 &&
      api.execution === 'READ_ONLY' && api.registration_retried === false &&
      api.autofarm_identity_created === false && Number.isFinite(Date.parse(api.observed_at)) &&
      ['accepted', 'rejected'].every(k => api[k]?.observed === true &&
        api[k].accepted === (k === 'accepted') &&
        typeof api[k].request_id === 'string' && api[k].request_id.length > 0 &&
        typeof api[k].readback === 'string' && api[k].readback.length > 0), 'API_READBACK');
  }
}
