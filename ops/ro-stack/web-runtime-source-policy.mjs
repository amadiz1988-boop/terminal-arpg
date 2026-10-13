import path from 'node:path';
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
// Modules outside the path classes ship only when a shipped module imports them.
export const WEB_RUNTIME_IMPORT_CLASS = 'DASHBOARD_WEB_IMPORT';
const IMPORT_PATTERN = /^ops\/ro-stack\/.+\.(mjs|js|json)$/;
// Executor and tooling modules never ship as Web imports: krm-*, tests, the
// server manager, the policies themselves and the fixedExecutorIdentity graph
// (krm-release-data.mjs). A test pins this list against the live graph.
const TOOLING_PATTERN = /^ops\/ro-stack\/(?:krm-[^/]*\.mjs|(?:.+\/)?tests\/.*|server-manager\/.*)$/;
const EXECUTOR_GRAPH_MODULES = new Set(['web-runtime-source-policy.mjs', 'local-ingest-policy.mjs',
  'deploy-native-candidate.mjs', 'exact-native-replacement.mjs', 'legacy-production-baseline.mjs',
  'manifest-runtime-closure.mjs', 'native-amendment-chain.mjs', 'native-command-contract-amendment.mjs',
  'native-promotion-contract.mjs', 'native-runtime-contract-artifact.mjs', 'post-debt-eol-proof.mjs',
  'post-debt-successor-gate.mjs', 'private-asset-release-gate.mjs', 'web-complete-manifest.mjs']
  .map(f => 'ops/ro-stack/' + f));
const toolingPath = p => TOOLING_PATTERN.test(p) || EXECUTOR_GRAPH_MODULES.has(p);
const safePath = p => typeof p === 'string' && !isLocalIngestPath(p) &&
  !/[\\:\x00-\x1f<>"|?*]/.test(p) && !p.split('/').some(x =>
    !x || x === '.' || x === '..' || /[. ]$/.test(x) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(x));
// POC pages never ship, except these exact files the live gacha page loads
// (dashboard/gacha-shell.mjs navigates to live.html; live.html loads only
// styles.css and app.js; app.js has no relative imports). preview-server.mjs
// and every other /poc/ file stay out.
export const POC_RELEASE_ALLOWLIST = Object.freeze(['live.html', 'app.js', 'styles.css']
  .map(f => 'ops/ro-stack/dashboard/poc/gacha-v1/' + f));
const excluded = p => p.split('/').includes('poc') && !POC_RELEASE_ALLOWLIST.includes(p);
// Allowlisted POC bytes must not carry absolute local paths (C:/, Users/).
const LOCAL_PATH_RE = /(?<![A-Za-z])[A-Za-z]:[\\/]|\bUsers[\\/]/i;
export function webRuntimeSourceClass(p) {
  if (!safePath(p) || excluded(p)) return null;
  if (WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_RUNTIME_SUPPORT.paths.includes(p))
    return 'DASHBOARD_WEB_RUNTIME_SUPPORT';
  if (WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_SOURCE.paths.includes(p))
    return 'DASHBOARD_WEB_SOURCE';
  if (new RegExp(WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_SOURCE.pattern).test(p))
    return 'DASHBOARD_WEB_SOURCE';
  return null;
}
// Path-only boundary for validators without the Git tree. The exact set is the
// import closure below, re-derived from source by every release builder.
export function webRuntimeReleaseClass(p) {
  const c = webRuntimeSourceClass(p);
  if (c) return c;
  return safePath(p) && !excluded(p) && IMPORT_PATTERN.test(p) && !toolingPath(p) ? WEB_RUNTIME_IMPORT_CLASS : null;
}
const IMPORT_RE = /^[ \t]*(?:import|export)\b[^'";]*?\bfrom\s*(['"])([^'"\r\n]+)\1|^[ \t]*import\s*(['"])([^'"\r\n]+)\3|\bimport\(\s*(['"])([^'"\r\n]+)\5\s*\)/gm;
export function staticImportSpecifiers(text) {
  return [...String(text).matchAll(IMPORT_RE)].map(m => m[2] ?? m[4] ?? m[6]);
}
// Path-classified files plus every module they statically import (transitively).
// Fails closed listing each import that is absent, excluded or outside the boundary.
export function webRuntimeReleasePaths(paths, read) {
  const tree = new Set(paths), out = new Set(paths.filter(p => webRuntimeSourceClass(p)));
  const queue = [...out].filter(p => /\.(mjs|js)$/.test(p)), errors = [];
  while (queue.length) {
    const from = queue.shift();
    for (const spec of staticImportSpecifiers(read(from).toString('utf8'))) {
      if (!/^\.\.?\//.test(spec)) continue;
      const to = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec.replace(/[?#].*$/, '')));
      const why = !tree.has(to) ? 'MISSING' : excluded(to) ? 'EXCLUDED' : !webRuntimeReleaseClass(to) ? 'OUTSIDE_BOUNDARY' : null;
      if (why) { errors.push(`${why} ${from} -> ${spec}`); continue; }
      if (out.has(to)) continue;
      out.add(to);
      if (/\.(mjs|js)$/.test(to)) queue.push(to);
    }
  }
  if (errors.length) throw Error('WEB_RUNTIME_IMPORT_CLOSURE: ' + [...new Set(errors)].sort().join('; '));
  const leaks = POC_RELEASE_ALLOWLIST.filter(p => out.has(p) && LOCAL_PATH_RE.test(read(p).toString('utf8')));
  if (leaks.length) throw Error('WEB_RUNTIME_POC_LOCAL_PATH: ' + leaks.join('; '));
  return [...out].sort();
}
export function cachedReader(read) {
  const seen = new Map();
  return p => { if (!seen.has(p)) seen.set(p, read(p)); return seen.get(p); };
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
