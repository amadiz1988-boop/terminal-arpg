import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { KRM } from './krm-release-identity.mjs';
import { boundedPath } from './legacy-production-baseline.mjs';

export const WEB_RECOVERY_TRANSACTION = 'CI824_KRM_SERVICE_SUCCESSOR_20260929_07';
export const WEB_RECOVERY_BUNDLE = '843F15D1379856E216F8B035CB0B5C94B9ABCDA4CE3B7B85102C67EC14D9D31E';
export const WEB_RECOVERY_TOOLING_BASE = 'cf5e76a62db6676beaf8a07ba66383a0225a826b';
export const WEB_RECOVERY_DIR = 'web-recovery/attempt-1';

const REF = 'refs/heads/codex/refine-fixture-tooling-v1';
const REMOTE = 'https://github.com/amadiz1988-boop/terminal-arpg.git';
const RETAINED_ROOT = 'C:/Users/Administrator/.codex/artifacts/ci824-g8l70/option1/sealed-executor-source';
const RETAINED_PROVENANCE = RETAINED_ROOT + '/provenance.json';
const RETAINED_PROVENANCE_SHA = 'C217C6A7C4358A450B8640C437213D9ED6F50DE52E257CD080269088A270D2D2';
const LEASE_ID = '90a7785d-c967-40e0-963e-249b3ec2a6b9';
const FENCE = 6;
const FAILURE = 'failure-f22e1ec11e5c45d38bcda269c68e5966.json';
const STAGES = ['sql-0','sql-1','sql-2','sql-3','config','native','assets'];
const ALLOWED = new Set([
  'ops/ro-stack/krm-web-recovery.mjs',
  'ops/ro-stack/krm-release-bundle.mjs',
  'ops/ro-stack/krm-release-executor.mjs',
  'ops/ro-stack/krm-dashboard-phase.ps1',
  'ops/ro-stack/deploy-dashboard-manifest.ps1',
  'ops/ro-stack/krm-launch-ownership.mjs',
  'ops/ro-stack/dashboard-caller-job.ps1',
  'ops/ro-stack/tests/test-dashboard-caller-job.ps1',
  'ops/ro-stack/tests/test-krm-web-recovery.mjs',
  'ops/ro-stack/tests/test-krm-launch-ownership.mjs',
  'ops/ro-stack/tests/test-governed-start-ownership.ps1',
  'docs/project-control/g8l70-ordinary-web-ownership.md',
]);
const BUILD_INPUTS = ['scripts/build-native-candidate.py', 'scripts/test-krm-native-release.ps1',
  'scripts/krm-native-restart-contract.ps1',
  'docs/project-control/ci824-krm-release-contract.json'];
const ORIGINAL_EXECUTORS = ['ops/ro-stack/job-breakaway-launch.ps1',
  'ops/ro-stack/native-runtime-adapter.ps1', 'ops/ro-stack/deploy-native-candidate.mjs'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex').toUpperCase();
const check = (ok,code) => {if(!ok)throw Error(code);};
const sameHash = (a,b) => /^[a-f0-9]{64}$/i.test(a || '') && a.toUpperCase() === String(b).toUpperCase();
const hash = file => sha(fs.readFileSync(file));
const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
function at(root,relative) {
  let parent = path.resolve(root),prefix = '';
  while (!fs.existsSync(parent)) {
    const next = path.dirname(parent);
    check(next !== parent,'KRM_WEB_RECOVERY_PATH_ESCAPE');
    prefix = path.basename(parent) + '/' + prefix;
    parent = next;
  }
  return boundedPath(parent,prefix + relative);
}
function reference(root,file) {
  const relative = path.relative(root,file).replaceAll('\\','/');
  check(at(root,relative) === path.resolve(file),'KRM_WEB_RECOVERY_REFERENCE_ESCAPE');
  return {path:relative,sha256:hash(file)};
}
function verifyReference(root,r) {
  check(r?.path && sameHash(r.sha256,hash(at(root,r.path))),'KRM_WEB_RECOVERY_EVIDENCE_HASH_CHANGED');
  return read(at(root,r.path));
}
const phaseRows = (b,s) => b.files.filter(r => (s === 'assets') ===
  (r.source_class === 'PRIVATE_ASSET_RELEASE') &&
  (s !== 'assets' || !b.asset_delta || b.asset_delta.added.some(x=>x.path===r.path)) &&
  !(b.config||[]).some(c=>c.path.toLowerCase()===r.path.toLowerCase()));
const adoptsStage = (b,s) => !!b.predecessor && (s.startsWith('sql-')
  ? Number(s.slice(4)) < (b.sql_adoption_count ?? 3) : s === 'config'
    ? b.config_mode === 'ADOPT' : s === 'native'
      ? b.native_mode === 'ADOPT' : s === 'assets' && !b.asset_delta);
function run(root, args, binary = false) {
  const r = spawnSync('git', args, { cwd: root, windowsHide: true, timeout: 30000,
    encoding: binary ? null : 'utf8', maxBuffer: 64 * 1024 * 1024 });
  check(r.status === 0 && !r.error, 'KRM_WEB_RECOVERY_GIT_FAILED:' + args[0]);
  return binary ? r.stdout : r.stdout.trim();
}
const ref = (root, file) => reference(root, file);
const txRel = id => `.local/ro-stack/krm-transactions/${id}`;

// The retained files are the exact bytes from the sealed executor receipt.
// Git's historical checkout filters are used only to prove each file's blob
// identity; neither the retained bytes nor their receipt SHA is transformed.
export function verifyRetainedExecutorSource({bundle,toolingRoot,executorFiles}) {
  check(Array.isArray(executorFiles) && executorFiles.length === 18 &&
    bundle?.executor_tooling?.length === executorFiles.length &&
    sameHash(hash(RETAINED_PROVENANCE),RETAINED_PROVENANCE_SHA),
    'KRM_WEB_RECOVERY_RETAINED_PROVENANCE_INVALID');
  const provenance=read(RETAINED_PROVENANCE);
  check(provenance.schema_version === 'krm-sealed-executor-retained-source-v1' &&
    sameHash(provenance.bundle_sha256,WEB_RECOVERY_BUNDLE) &&
    provenance.source_commit === WEB_RECOVERY_TOOLING_BASE &&
    provenance.repository === REMOTE &&
    provenance.method === 'RETAINED_AUTHORITATIVE_CHECKOUT_EXACT_RECEIPT_BYTES_NO_NORMALIZATION' &&
    provenance.files?.length === executorFiles.length,
    'KRM_WEB_RECOVERY_RETAINED_PROVENANCE_INVALID');
  for(const [i,p] of executorFiles.entries()) {
    const row=provenance.files[i],sealed=bundle.executor_tooling[i];
    check(row?.path === p && sealed?.path === p &&
      row.source_commit === WEB_RECOVERY_TOOLING_BASE &&
      typeof row.source_root === 'string' && row.source_root.length > 0 &&
      sameHash(row.sha256,sealed.sha256) && /^[a-f0-9]{40}$/.test(row.source_blob_oid || ''),
      'KRM_WEB_RECOVERY_RETAINED_ROW_INVALID:' + p);
    const file=boundedPath(RETAINED_ROOT,p);
    check(sameHash(hash(file),row.sha256),'KRM_WEB_RECOVERY_RETAINED_BYTES_CHANGED:' + p);
    const baseOid=run(toolingRoot,['rev-parse',`${WEB_RECOVERY_TOOLING_BASE}:${p}`]);
    const retainedOid=run(toolingRoot,['hash-object','--path',p,file]);
    check(baseOid === row.source_blob_oid && retainedOid === baseOid,
      'KRM_WEB_RECOVERY_RETAINED_BLOB_CHANGED:' + p);
  }
  return {path:RETAINED_PROVENANCE,sha256:RETAINED_PROVENANCE_SHA};
}

export function verifyWebRecoveryTooling({ bundle, bundleHash, toolingRoot, executorFiles }) {
  check(sameHash(bundleHash, WEB_RECOVERY_BUNDLE) && bundle?.tooling?.git_sha === WEB_RECOVERY_TOOLING_BASE,
    'KRM_WEB_RECOVERY_TOOLING_NOT_AUTHORIZED');
  check(Array.isArray(executorFiles) && executorFiles.length > 0 &&
    new Set(executorFiles).size === executorFiles.length &&
    bundle.executor_tooling?.length === executorFiles.length,
    'KRM_WEB_RECOVERY_EXECUTOR_LIST_INVALID');
  check(run(toolingRoot, ['status','--porcelain=v1','--untracked-files=all']) === '',
    'KRM_WEB_RECOVERY_TOOLING_DIRTY');
  const head = run(toolingRoot, ['rev-parse','HEAD']);
  check(head !== WEB_RECOVERY_TOOLING_BASE && run(toolingRoot, ['symbolic-ref','HEAD']) === REF &&
    run(toolingRoot, ['rev-parse', REF]) === head && run(toolingRoot, ['remote','get-url','origin']) === REMOTE &&
    run(toolingRoot, ['merge-base', WEB_RECOVERY_TOOLING_BASE, head]) === WEB_RECOVERY_TOOLING_BASE,
    'KRM_WEB_RECOVERY_REF_OR_BASE_CHANGED');
  const published = run(toolingRoot, ['ls-remote','--refs','origin',REF]);
  check(published === `${head}\t${REF}`, 'KRM_WEB_RECOVERY_REF_NOT_PUBLISHED');
  const deltas = run(toolingRoot, ['diff','--name-status','--no-renames',WEB_RECOVERY_TOOLING_BASE,head])
    .split(/\r?\n/).filter(Boolean).map(line => line.split('\t'));
  check(deltas.every(([status,p]) => ['A','M'].includes(status) && ALLOWED.has(p)),
    'KRM_WEB_RECOVERY_DELTA_INVALID');
  const changed = deltas.map(([,p]) => p);
  check(changed.length > 0 && changed.includes('ops/ro-stack/krm-web-recovery.mjs') &&
    changed.every(p => ALLOWED.has(p)) && BUILD_INPUTS.every(p => !changed.includes(p)) &&
    ORIGINAL_EXECUTORS.every(p => !changed.includes(p)), 'KRM_WEB_RECOVERY_DELTA_INVALID');
  const retained_source=verifyRetainedExecutorSource({bundle,toolingRoot,executorFiles});
  const sealed = bundle.executor_tooling;
  executorFiles.forEach((p, i) => {
    check(p === sealed[i]?.path && /^(?:ops\/ro-stack\/)[A-Za-z0-9_./-]+$/.test(p),
      'KRM_WEB_RECOVERY_EXECUTOR_LIST_CHANGED');
    if(!changed.includes(p)) {
      const current=at(toolingRoot,p);
      check(sameHash(hash(current),sealed[i].sha256) &&
        run(toolingRoot,['hash-object','--path',p,current]) ===
          run(toolingRoot,['rev-parse',`${WEB_RECOVERY_TOOLING_BASE}:${p}`]),
        'KRM_WEB_RECOVERY_UNCHANGED_EXECUTOR_CHANGED:' + p);
    }
  });
  // The caller helper is a required dependency even when this amendment reuses
  // its unchanged source. Bind it explicitly instead of relying on diff rows.
  const callerHelper='ops/ro-stack/dashboard-caller-job.ps1';
  const files = [...new Set([...executorFiles,...changed,callerHelper])].map(p => {
    const current = fs.readFileSync(at(toolingRoot,p));
    const currentOid=run(toolingRoot,['hash-object','--no-filters',at(toolingRoot,p)]);
    const headOid=run(toolingRoot,['rev-parse',`${head}:${p}`]);
    if(changed.includes(p) || p===callerHelper)check(currentOid === headOid,
      'KRM_WEB_RECOVERY_CHECKOUT_BLOB_CHANGED:' + p);
    return {path:p,sha256:sha(current)};
  });
  for (const p of BUILD_INPUTS) {
    const file=at(toolingRoot,p),current=run(toolingRoot,['hash-object','--no-filters',file]);
    check(current === run(toolingRoot,['rev-parse',`${WEB_RECOVERY_TOOLING_BASE}:${p}`]) &&
      current === run(toolingRoot,['rev-parse',`${head}:${p}`]),
      'KRM_WEB_RECOVERY_BUILD_INPUT_CHANGED:' + p);
  }
  return { git_sha: head, ref: REF, base_sha: WEB_RECOVERY_TOOLING_BASE, changed, files,
    build_inputs_unchanged: true, retained_source };
}

function identity(value, ctx, name) {
  check(value?.transaction_id === ctx.transactionId && value.lease_id === ctx.lease.lease_id &&
    value.owner_task_id === KRM.owner && sameHash(value.bundle_sha256,ctx.bundleHash) &&
    value.fencing_generation === ctx.lease.fencing_generation &&
    sameHash(value.config_identity_sha256,ctx.bundle.config_identity_sha256),
    'KRM_WEB_RECOVERY_' + name + '_IDENTITY_CHANGED');
}
function exactRef(root, file) {
  check(fs.existsSync(file), 'KRM_WEB_RECOVERY_EVIDENCE_MISSING');
  return ref(root,file);
}
function verifyAdoptedStage(ctx,s,actual) {
  const p = ctx.bundle.predecessor,old = verifyReference(ctx.bundleRoot,p.journal);
  const expected = old.stages?.[s],reuse = actual?.reused_from;
  check(expected && reuse?.transaction_id === p.transaction_id &&
    sameHash(reuse.bundle_sha256,p.bundle_sha256) &&
    reuse.receipt?.path === expected.path && sameHash(reuse.receipt?.sha256,expected.sha256),
    'KRM_WEB_RECOVERY_ADOPTION_CHANGED:' + s);
  const sealed = p.history?.find(r => r.original_path === expected.path && sameHash(r.sha256,expected.sha256));
  check(sealed && verifyReference(ctx.bundleRoot,sealed).result === 'COMPLETE',
    'KRM_WEB_RECOVERY_ADOPTION_NOT_SEALED:' + s);
}

export function inspectWebRecoveryHistory(ctx, journal) {
  check(ctx?.root && ctx?.txRoot && ctx?.bundle && ctx?.lease && ctx?.transactionId &&
    ctx?.bundleHash, 'KRM_WEB_RECOVERY_CONTEXT_INVALID');
  if (!ctx.testMode) check(ctx.transactionId === WEB_RECOVERY_TRANSACTION &&
    sameHash(ctx.bundleHash, WEB_RECOVERY_BUNDLE) && ctx.lease.lease_id === LEASE_ID &&
    ctx.lease.fencing_generation === FENCE, 'KRM_WEB_RECOVERY_TRANSACTION_NOT_PINNED');
  const txRoot = at(ctx.root,txRel(ctx.transactionId));
  if (ctx.testMode) check(path.resolve(ctx.root).toLowerCase() !==
    path.resolve('C:/Users/Administrator/ghost-island-production/ro-stack').toLowerCase(),
    'KRM_WEB_RECOVERY_TEST_PRODUCTION_FORBIDDEN');
  check(path.resolve(ctx.txRoot).toLowerCase() === txRoot.toLowerCase() &&
    journal?.schema_version === 'krm-executor-journal-v1' && journal.status === 'READY' &&
    journal.revision === 8 && Object.keys(journal.stages || {}).length === STAGES.length &&
    STAGES.every(s => journal.stages[s]) && !journal.stages.web,
    'KRM_WEB_RECOVERY_READY_REV8_REQUIRED');
  check(ctx.bundle.sql?.length === 4 && ctx.bundle.predecessor &&
    ctx.lease.status === 'ACTIVE' && journal.lease &&
    JSON.stringify(ctx.lease) === JSON.stringify(journal.lease),
    'KRM_WEB_RECOVERY_LEASE_CHANGED');
  identity(journal,ctx,'JOURNAL');
  check(JSON.stringify(read(at(txRoot,'journal.json'))) === JSON.stringify(journal),
    'KRM_WEB_RECOVERY_JOURNAL_CONTEXT_CHANGED');
  check(sameHash(hash(at(txRoot,'bundle/bundle.json')),ctx.bundleHash),
    'KRM_WEB_RECOVERY_BUNDLE_CHANGED');
  check(JSON.stringify(read(at(txRoot,'bundle/bundle.json'))) === JSON.stringify(ctx.bundle),
    'KRM_WEB_RECOVERY_BUNDLE_CONTEXT_CHANGED');
  const prior = ctx.bundle.predecessor;
  const oldJournal = verifyReference(ctx.bundleRoot,prior.journal);
  const oldLease = verifyReference(ctx.bundleRoot,prior.lease);
  check(prior.transaction_id && prior.transaction_id !== ctx.transactionId &&
    prior.journal.original_path === `${txRel(prior.transaction_id)}/journal.json` &&
    prior.lease.original_path === '.local/ro-stack/production-deployment-lease/lease.json' &&
    oldJournal.transaction_id === prior.transaction_id &&
    sameHash(oldJournal.bundle_sha256,prior.bundle_sha256) &&
    oldJournal.status === 'APPLIED' && JSON.stringify(oldJournal.lease) === JSON.stringify(oldLease) &&
    oldLease.transaction_id === prior.transaction_id && oldLease.lease_id === ctx.lease.lease_id &&
    oldLease.owner_task_id === KRM.owner && oldLease.status === 'ACTIVE' &&
    sameHash(oldLease.bundle_sha256,prior.bundle_sha256) &&
    Number.isSafeInteger(oldLease.fencing_generation) &&
    oldLease.fencing_generation + 1 === ctx.lease.fencing_generation &&
    ctx.lease.predecessor_transaction_id === prior.transaction_id,
    'KRM_WEB_RECOVERY_PREDECESSOR_CHANGED');
  const root = ctx.root;
  const stageRefs = {};
  for (const s of STAGES) {
    const expected = exactRef(root,at(txRoot,`stages/${s}.json`));
    check(journal.stages[s].path === expected.path && sameHash(journal.stages[s].sha256,expected.sha256),
      'KRM_WEB_RECOVERY_COMPLETED_REFERENCE_CHANGED:' + s);
    const receipt = verifyReference(root,journal.stages[s]);
    identity(receipt,ctx,'STAGE');
    check(receipt.stage === s && receipt.result === 'COMPLETE' &&
      !!receipt.actual?.reused_from === adoptsStage(ctx.bundle,s),
      'KRM_WEB_RECOVERY_COMPLETED_STAGE_INVALID:' + s);
    if (receipt.actual?.reused_from) verifyAdoptedStage(ctx,s,receipt.actual);
    if (s.startsWith('sql-') && !receipt.actual?.reused_from) check(receipt.actual.state === 'AFTER' &&
      (ctx.testMode || sameHash(receipt.actual.evidence?.sha256,ctx.bundle.sql[Number(s.slice(4))].sha256)),
      'KRM_WEB_RECOVERY_SQL_RECEIPT_INVALID');
    if (s === 'config' && !receipt.actual?.reused_from) check(
      sameHash(receipt.actual.config_identity_sha256,ctx.bundle.config_identity_sha256) &&
      JSON.stringify(receipt.actual.files) === JSON.stringify(ctx.bundle.config.map(
        ({path,sha256,preimage_sha256}) => ({path,sha256,preimage_sha256}))),
      'KRM_WEB_RECOVERY_CONFIG_RECEIPT_INVALID');
    if (s === 'native' && !receipt.actual?.reused_from) check(
      receipt.actual.result === 'COMPLETE' &&
      receipt.actual.transaction_id === ctx.transactionId &&
      receipt.actual.lease_id === ctx.lease.lease_id &&
      receipt.actual.artifacts?.length === ctx.bundle.native.length &&
      ctx.bundle.native.every(r => receipt.actual.artifacts.some(a =>
        a.path === r.path && sameHash(a.sha256,r.sha256) &&
        sameHash(a.preimage_sha256,r.preimage_sha256))),
      'KRM_WEB_RECOVERY_NATIVE_RECEIPT_INVALID');
    if (s === 'assets' && !receipt.actual?.reused_from) {
      const child = verifyReference(root,receipt.actual.receipt);
      identity(child,ctx,'ASSET');
      const rows = phaseRows(ctx.bundle,'assets');
      check(child.result === 'COMPLETE' && child.phase === 'assets' &&
        child.files?.length === rows.length && rows.every(r => child.files.some(f =>
          f.path === r.path && sameHash(f.sha256,r.sha256))),
        'KRM_WEB_RECOVERY_ASSET_RECEIPT_INVALID');
    }
    stageRefs[s] = expected;
  }
  const webIntentFile = at(txRoot,'stages/web.intent.json');
  const originalIntent = exactRef(root,webIntentFile);
  const intent = verifyReference(root,originalIntent);
  identity(intent,ctx,'WEB_INTENT');
  check(intent.stage === 'web' && intent.recovery_decision === 'STOP_IF_NO_AUTHORITATIVE_COMPLETION' &&
    intent.expected?.files?.length === phaseRows(ctx.bundle,'web').length &&
    phaseRows(ctx.bundle,'web').every(r => intent.expected.files.some(f => f.path === r.path &&
      (r.preimage_sha256 === null ? f.sha256 === null : sameHash(f.sha256,r.preimage_sha256)))) &&
    !journal.stages.web && !fs.existsSync(at(txRoot,'stages/web.json')),
    'KRM_WEB_RECOVERY_WEB_STAGE_AMBIGUOUS');
  const payloadDir = at(txRoot,'payload/web');
  const originalPayloadIntent = exactRef(root,at(payloadDir,'deploy-intent.json'));
  const payloadIntent = verifyReference(root,originalPayloadIntent);
  identity(payloadIntent,ctx,'PAYLOAD_INTENT');
  const originalFailure = exactRef(root,at(payloadDir,FAILURE));
  const failure = verifyReference(root,originalFailure);
  identity(failure,ctx,'FAILURE');
  const rows = phaseRows(ctx.bundle,'web');
  const manifest = verifyReference(ctx.bundleRoot,ctx.bundle.manifest);
  check(manifest.files?.length >= rows.length &&
    rows.every(r => manifest.files.some(m => m.path === r.path &&
      sameHash(m.sha256,r.sha256) && Number.isSafeInteger(m.size) && m.size >= 0)),
    'KRM_WEB_RECOVERY_MANIFEST_COVERAGE_INVALID');
  const matchRows = f => Array.isArray(f) && f.length === rows.length &&
    new Set(f.map(x => x.path.toLowerCase())).size === rows.length && rows.every(r =>
      f.some(x => x.path === r.path && sameHash(x.sha256,r.sha256) &&
        (r.preimage_sha256 === null ? x.preimage_sha256 === null :
          sameHash(x.preimage_sha256,r.preimage_sha256))));
  check(payloadIntent.schema_version === 'krm-payload-receipt-v1' &&
    payloadIntent.phase === 'web' && payloadIntent.result === 'INTENT' && matchRows(payloadIntent.files) &&
    failure.schema_version === 'krm-payload-receipt-v1' && failure.phase === 'web' &&
    failure.result === 'FAILED' && failure.automatic_rollback_attempted === true &&
    failure.automatic_rollback_result === 'PREIMAGE_RESTORED' &&
    failure.recovery_required === true && matchRows(failure.files) &&
    JSON.stringify(failure.files) === JSON.stringify(payloadIntent.files),
    'KRM_WEB_RECOVERY_ORIGINAL_ATTEMPT_INVALID');
  check(sameHash(payloadIntent.manifest_sha256,ctx.bundle.manifest.sha256) &&
    sameHash(failure.manifest_sha256,ctx.bundle.manifest.sha256) &&
    payloadIntent.predeploy_baseline === failure.predeploy_baseline &&
    payloadIntent.test_mode === !!ctx.testMode && failure.test_mode === !!ctx.testMode,
    'KRM_WEB_RECOVERY_HEADER_CHANGED');
  const mutated = failure.files_mutated, restored = failure.files_restored;
  check(Array.isArray(mutated) && mutated.length > 0 &&
    JSON.stringify(mutated) === JSON.stringify(restored) &&
    new Set(mutated.map(p => p.toLowerCase())).size === mutated.length &&
    mutated.every(p => rows.some(r => r.path === p)),
    'KRM_WEB_RECOVERY_RESTORED_SET_INVALID');
  for (const r of rows) {
    const file = at(root,r.path);
    const source = at(ctx.bundleRoot,r.source);
    const admitted = manifest.files.find(m => m.path === r.path);
    check(sameHash(hash(source),r.sha256) && fs.statSync(source).size === admitted.size,
      'KRM_WEB_RECOVERY_PAYLOAD_CHANGED:' + r.path);
    check(r.preimage_sha256 === null ? !fs.existsSync(file) :
      fs.existsSync(file) && sameHash(hash(file),r.preimage_sha256),
      'KRM_WEB_RECOVERY_PREIMAGE_CHANGED:' + r.path);
    if (r.preimage_sha256 !== null) {
      const backup = payloadIntent.files.find(f => f.path === r.path)?.backup_path;
      check(backup === `${txRel(ctx.transactionId)}/payload/web/backup/${r.path}` &&
        sameHash(hash(at(root,backup)),r.preimage_sha256),
        'KRM_WEB_RECOVERY_BACKUP_CHANGED:' + r.path);
    }
  }
  check(!fs.existsSync(at(payloadDir,'deploy-receipt.json')) &&
    fs.readdirSync(payloadDir).filter(x => /^failure-.*\.json$/.test(x)).length === 1,
    'KRM_WEB_RECOVERY_PRIOR_ATTEMPT_AMBIGUOUS');
  const topFailuresDir = at(txRoot,'failures');
  const topFailures = fs.existsSync(topFailuresDir) ? fs.readdirSync(topFailuresDir).sort()
    .map(name => {
      check(/^[A-Za-z0-9_.-]+\.json$/.test(name),
        'KRM_WEB_RECOVERY_TOP_FAILURE_PATH_INVALID');
      const file = at(topFailuresDir,name);
      check(fs.lstatSync(file).isFile(), 'KRM_WEB_RECOVERY_TOP_FAILURE_PATH_INVALID');
      const evidence = read(file);
      check(evidence.transaction_id === ctx.transactionId &&
        evidence.lease_id === ctx.lease.lease_id &&
        sameHash(evidence.bundle_sha256,ctx.bundleHash) &&
        [...STAGES,'web'].includes(evidence.stage) &&
        evidence.result === 'STOP_RECOVER' &&
        evidence.recovery_decision ===
          'RETAIN_LEASE_AND_DRIFT; VERIFY_DURABLE_RECEIPT_OR_EXPLICIT_RECOVERY',
      'KRM_WEB_RECOVERY_TOP_FAILURE_IDENTITY_CHANGED');
      return exactRef(root,file);
    }) : [];
  return { stages: stageRefs, original_intent: originalIntent,
    original_payload_intent: originalPayloadIntent, original_failure: originalFailure,
    originals: [originalIntent,originalPayloadIntent,originalFailure,...topFailures],
    journal: exactRef(root,at(txRoot,'journal.json')) };
}
