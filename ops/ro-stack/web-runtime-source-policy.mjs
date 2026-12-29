import path from 'node:path';
import {isLocalIngestPath} from './local-ingest-policy.mjs';
import gachaRecord from '../../docs/project-control/world-tree-gacha-v1-private-assets.json' with {type:'json'};
export const GACHA_ASSET_RECORD_PATH='docs/project-control/world-tree-gacha-v1-private-assets.json';
export const GACHA_PRIVATE_PROFILE='world-tree-gacha-v1-private-assets';
export const GACHA_PRIVATE_ASSET_ROWS=Object.freeze(gachaRecord.files.map(r=>Object.freeze({
  path:'ops/ro-stack/gacha-private-assets/'+r.path,size:r.bytes,sha256:r.sha256.toUpperCase(),source_class:'PRIVATE_ASSET_RELEASE'})));
const gachaPaths=new Set(GACHA_PRIVATE_ASSET_ROWS.map(r=>r.path));
export const isGachaPrivateAssetPath=p=>gachaPaths.has(p);
// The exact Git record defines required paths; it does not authorize a new
// private release. Every row must also exist in the authenticated inventory.
export function assertGachaPrivateAssetInventory(paths,read,inventory){
  if(!paths.includes(GACHA_ASSET_RECORD_PATH))return;
  const record=JSON.parse(read(GACHA_ASSET_RECORD_PATH).toString('utf8'));
  if(JSON.stringify(record)!==JSON.stringify(gachaRecord))throw Error('GACHA_ASSET_RECORD_CHANGED');
  const rows=new Map(inventory.map(r=>[r.path??r.relative_path,r]));
  for(const pin of GACHA_PRIVATE_ASSET_ROWS){
    const r=rows.get(pin.path);
    if(!r)throw Error('GACHA_PRIVATE_ASSET_REQUIRED:'+pin.path);
    if(!['PRIVATE_ASSET_RELEASE','PRIVATE_PACKAGE_REQUIRED'].includes(r.source_class)||
      r.size!==pin.size||r.sha256?.toUpperCase()!==pin.sha256)throw Error('GACHA_PRIVATE_ASSET_IDENTITY:'+pin.path);
  }
}
// Fixed, versioned executor policy. Never loaded from a Production policy file.
export const WEB_RUNTIME_POLICY_VERSION = 'web-runtime-source-policy-v1';
const AUCTION_LAUNCHER = 'ops/ro-stack/dashboard-service.ps1';
const AUCTION_CONFIG = 'ops/ro-stack/stack.config.psd1';
export const WEB_RUNTIME_SOURCE_CLASSES = Object.freeze({
  DASHBOARD_WEB_SOURCE: Object.freeze({
    paths: Object.freeze([GACHA_ASSET_RECORD_PATH, 'ops/ro-stack/dashboard.mjs', 'docs/ro-asset-index/equipment.json',
      'docs/ro-asset-index/items.json', 'ops/ro-stack/merchant-category-projection.mjs',
      'ops/ro-stack/player-gameplay-log.mjs',
      'ops/ro-stack/dashboard/app-icon/apple-touch-icon.png',
      'ops/ro-stack/dashboard/app-icon/icon-192.png',
      'ops/ro-stack/dashboard/app-icon/icon-512.png']),
    pattern: '^ops/ro-stack/dashboard/.+\\.(js|mjs|json|css|html)$',
    pinned_docs: Object.freeze({auctionRecord: Object.freeze({reader:AUCTION_LAUNCHER, config:AUCTION_CONFIG})}),
  }),
  // Exact non-imported data read by dashboard.mjs at startup (Native-wait guard, first-job content).
  DASHBOARD_WEB_RUNTIME_ASSET: Object.freeze({
    paths: Object.freeze(['ops/ro-stack/persistent-agent/handler-native-wait-manifest.json',
      'ops/ro-stack/persistent-agent/first-job.json']),
    // Exact fs-read registrations for Git inventory. KRM retains its existing
    // predecessor inheritance / ADD-REPLACE boundary; this does not expand it.
    inventory_paths: Object.freeze([
      'ops/ro-stack/ro-stack.ps1',
      'ops/ro-stack/persistent-agent/standard-farm-map-release-registry.json',
      'ops/ro-stack/persistent-agent/world-map-teleport-source.json',
      'ops/ro-stack/web-experience/action-registry.json',
      'ops/ro-stack/world-tree-services/services/merchant.json',
      'ops/ro-stack/config/voice-limits.json']),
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
// Modules outside the path classes ship only from this fixed list: the
// import-only closure of the shipped tree (dashboard.mjs and dashboard/**).
// A test pins it to the recomputed closure. An unlisted import fails closed
// with OUTSIDE_BOUNDARY until it is reviewed and listed here.
export const WEB_RUNTIME_IMPORT_CLASS = 'DASHBOARD_WEB_IMPORT';
const IMPORT_MODULES = {
  '': 'account-admission account-is-test-login account-external-identity admin-access-auth admin-agent-control admin-fixture-routes admin-roster auction-media auction-read-model auction-service auction-web-store ' +
    'character-query combat-sse command-abandon command-admission command-admission-mark command-gate command-queue-writer command-replay command-request-intent command-result-push command-table route-table cr-supply-config-test dashboard-background dashboard-read-routes dashboard-push-read-model dashboard-query-monitor dashboard-static-files dashboard-write-scheduler database-write-admission ' +
    'discord-account-auth discord-oauth gacha-media gacha-read-model gacha-transaction google-account-auth google-oauth grind-hub-routing guarded-column-alter ' +
    'http-compression http-error-status isolated-runtime item-action-admission job-name-resolver local-admin-player-session npc-answers npc-backup npc-chat npc-chat-locals.json npc-chat-people.json npc-fixed-voice npc-live-voice npc-lore npc-lore-data.json npc-story npc-voice-store oauth-account-auth ops-control-plane pa-live-projection pa-notify-relay password-account-gate pet-feature player-preferences player-settings player-stats-read production-item-drop-files retired-items ro-asset-resolver ' +
    'service-entry-admission session-capability-cache ship-lines social-chat static-file-content-cache state-load-context state-route state-sse state-sse-helpers state-sse-rollout story-engine story-films story-service story-text support-session test-fixture-command voice-message-service web-auth-session web-auth-throttle ' +
    'view-spots weather-force web-latency-trace web-observation web-own-command-admission web-own-command-executor zh-tw zh-tw.json',
  'config/': 'voice-limits',
  'persistent-agent/': 'admin-fixture-navigation admin-live await-live-revision canonical-route-capability-filter ' +
    'canonical-route-execution-classification canonical-route-execution-metadata canonical-route-model ' +
    'canonical-route-pa-adapter canonical-route-requirement-context canonical-standard-farm-route ' +
    'canonical-transport-enrichment card-synthesis-read-model command-wakeup farm-map-supply-preflight first-job-content gacha-push handler-native-wait-context handler-native-wait-source kafra-content map-route move-direct ' +
    'native-supply-policy novice-onboarding-spawn player-world-map-projection portable-window ' +
    'refine-read-model relocation-command-surface relocation-executor relocation-policy rollout-gate ' +
    'service-snapshots service-window-push south-gate-spawn standard-farm-map-availability stat-command-queue supply-town-services svcsnap-rows system-message-read-model teleport-request-dedupe web-canary world-map-destination-list ' +
    'world-map-teleport-catalog world-map-teleport-policy',
  'web-experience/': 'action-labels experience-health health-thresholds.json player-web-observatory ' +
    'production-telemetry telemetry-aggregator',
};
export const WEB_RUNTIME_IMPORT_PATHS = Object.freeze(Object.entries(IMPORT_MODULES).flatMap(([dir, names]) =>
  names.split(' ').map(n => 'ops/ro-stack/' + dir + (n.endsWith('.json') ? n : n + '.mjs'))).sort());
// Tooling never ships as a Web import, even if listed above: krm-*, native-*,
// deploy-*, test-*, *-policy.mjs, tests/, server-manager/ and the
// fixedExecutorIdentity graph (krm-release-data.mjs; a test pins this set).
const TOOLING_PATTERN = /^ops\/ro-stack\/(?:server-manager\/.*|(?:.+\/)?tests\/.*|(?:.+\/)?(?:(?:krm|native|deploy|test)-[^/]*|[^/]*-policy\.mjs|cr-supply-config-test\.mjs))$/;
const EXECUTOR_GRAPH_MODULES = new Set(['web-runtime-source-policy.mjs', 'local-ingest-policy.mjs',
  'deploy-native-candidate.mjs', 'exact-native-replacement.mjs', 'legacy-production-baseline.mjs',
  'manifest-runtime-closure.mjs', 'native-amendment-chain.mjs', 'native-command-contract-amendment.mjs',
  'native-promotion-contract.mjs', 'native-runtime-contract-artifact.mjs', 'post-debt-eol-proof.mjs',
  'post-debt-successor-gate.mjs', 'private-asset-release-gate.mjs', 'web-complete-manifest.mjs']
  .map(f => 'ops/ro-stack/' + f));
export const isWebToolingPath = p => TOOLING_PATTERN.test(p) || EXECUTOR_GRAPH_MODULES.has(p);
// Tooling-named modules dashboard.mjs imports at startup. Without them the
// dashboard cannot load, so they ship by exact name; no pattern admits more.
export const RUNTIME_REQUIRED_TOOLING = Object.freeze(['cr-supply-config-test.mjs', 'test-fixture-command.mjs',
  'persistent-agent/native-supply-policy.mjs', 'persistent-agent/relocation-policy.mjs',
  'persistent-agent/world-map-teleport-policy.mjs'].map(f => 'ops/ro-stack/' + f));
const IMPORT_SET = new Set(WEB_RUNTIME_IMPORT_PATHS.filter(p => !isWebToolingPath(p) || RUNTIME_REQUIRED_TOOLING.includes(p)));
const safePath = p => typeof p === 'string' && !isLocalIngestPath(p) &&
  !/[\\:\x00-\x1f<>"|?*]/.test(p) && !p.split('/').some(x =>
    !x || x === '.' || x === '..' || /[. ]$/.test(x) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(x));
// POC pages never ship, except these exact files the live gacha page loads
// (dashboard/gacha-shell.mjs navigates to live.html; live.html loads only
// styles.css and app.js; app.js imports the exact gacha-client.mjs) and the live auction
// page loads (dashboard/auction-shell.mjs imports live-bootstrap.mjs, which imports app.js,
// and links styles.css). preview-server.mjs
// and every other /poc/ file stay out.
export const POC_RELEASE_ALLOWLIST = Object.freeze(['gacha-v1/live.html', 'gacha-v1/app.js', 'gacha-v1/styles.css', 'gacha-v1/gacha-client.mjs',
  'auction-v1/live-bootstrap.mjs', 'auction-v1/app.js', 'auction-v1/styles.css'].map(f => 'ops/ro-stack/dashboard/poc/' + f));
const excluded = p => p.split('/').includes('poc') && !POC_RELEASE_ALLOWLIST.includes(p);
// Allowlisted POC bytes must not carry absolute local paths (C:/, Users/).
const LOCAL_PATH_RE = /(?<![A-Za-z])[A-Za-z]:[\\/]|\bUsers[\\/]/i;
export function webRuntimeSourceClass(p) {
  if (!safePath(p) || excluded(p)) return null;
  if (WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_RUNTIME_ASSET.paths.includes(p))
    return 'DASHBOARD_WEB_RUNTIME_ASSET';
  if (WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_RUNTIME_SUPPORT.paths.includes(p))
    return 'DASHBOARD_WEB_RUNTIME_SUPPORT';
  if (WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_SOURCE.paths.includes(p))
    return 'DASHBOARD_WEB_SOURCE';
  if (new RegExp(WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_SOURCE.pattern).test(p))
    return 'DASHBOARD_WEB_SOURCE';
  return null;
}
// Path-only boundary for validators without the Git tree: path classes plus the
// fixed import list. Builders re-derive the exact closure below from source.
export function webRuntimeReleaseClass(p) {
  const c = webRuntimeSourceClass(p);
  if (c) return c;
  return safePath(p) && !excluded(p) && IMPORT_SET.has(p) ? WEB_RUNTIME_IMPORT_CLASS : null;
}
// Historical IMPORT_MODULES retired by P4 W-b. Deletion-only: these paths must
// never re-enter the ADD/REPLACE allowlist. No directory sweep is authorized.
export const RETIRED_WEB_RUNTIME_PATHS = Object.freeze((
  'agent-events assassin-adapter assassin-service contracts crusader-adapter crusader-service ' +
  'event-log first-job-content job-adapter-contract job-quest-service knight-adapter knight-service ' +
  'mission-interaction-contract rogue-adapter rogue-service runtime server-agent-bridge service store'
).split(' ').map(n => 'ops/ro-stack/quest-runtime/' + n + '.mjs'));
// Previously shipped source may be retired, while ADD/REPLACE keeps the current
// exact allowlist. Builders require a GIT_SOURCE predecessor row.
export function webRuntimeDeletionClass(p) {
  if (RETIRED_WEB_RUNTIME_PATHS.includes(p)) return WEB_RUNTIME_IMPORT_CLASS;
  return webRuntimeReleaseClass(p) || (safePath(p) && excluded(p) &&
    new RegExp(WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_SOURCE.pattern).test(p) ? 'DASHBOARD_WEB_SOURCE' : null);
}
const IMPORT_RE = /^[ \t]*(?:import|export)\b[^'";]*?\bfrom\s*(['"])([^'"\r\n]+)\1|^[ \t]*import\s*(['"])([^'"\r\n]+)\3|\bimport\(\s*(['"])([^'"\r\n]+)\5\s*\)/gm;
export function staticImportSpecifiers(text) {
  return [...String(text).matchAll(IMPORT_RE)].map(m => m[2] ?? m[4] ?? m[6]);
}
// granny-ro-js-wasm.js is bundled into odin-rbl-bundle/ and its run-time import stays external beside the bundle
// (scripts/gen-odin-rbl-bundle.mjs GRANNY_FILE), so it resolves there, not beside the source.
const BUNDLE_RUNTIME_IMPORTS = Object.freeze({
  'ops/ro-stack/dashboard/odin-rbl-env/granny-ro.wasm.esm.js': 'ops/ro-stack/dashboard/odin-rbl-bundle/granny-ro.wasm.esm.js',
});
// Path-classified files plus every module they statically import (transitively).
// Fails closed listing each import that is absent, excluded or outside the boundary.
export function webRuntimeReleasePaths(paths, read) {
  const tree = new Set(paths), out = new Set(paths.filter(p => p!==GACHA_ASSET_RECORD_PATH&&webRuntimeSourceClass(p)));
  const queue = [...out].filter(p => /\.(mjs|js)$/.test(p)), errors = [];
  while (queue.length) {
    const from = queue.shift();
    for (const spec of staticImportSpecifiers(read(from).toString('utf8'))) {
      if (!/^\.\.?\//.test(spec)) continue;
      const at = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec.replace(/[?#].*$/, '')));
      const to = BUNDLE_RUNTIME_IMPORTS[at] ?? at;
      const why = !tree.has(to) ? 'MISSING' : excluded(to) ? 'EXCLUDED' : !webRuntimeReleaseClass(to) ? 'OUTSIDE_BOUNDARY' : null;
      if (why) { errors.push(`${why} ${from} -> ${spec}`); continue; }
      if (out.has(to)) continue;
      out.add(to);
      if (/\.(mjs|js)$/.test(to)) queue.push(to);
    }
  }
  if (errors.length) throw Error('WEB_RUNTIME_IMPORT_CLOSURE: ' + [...new Set(errors)].sort().join('; '));
  if(out.has('ops/ro-stack/gacha-media.mjs')){
    if(!tree.has(GACHA_ASSET_RECORD_PATH))throw Error('GACHA_ASSET_RECORD_REQUIRED');
    out.add(GACHA_ASSET_RECORD_PATH);
  }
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
