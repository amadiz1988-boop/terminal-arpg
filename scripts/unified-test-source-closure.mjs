#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { resolve, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hash } from './lib/unified-test/contracts.mjs';

const git=(root,args,encoding='utf8')=>execFileSync('git',args,{cwd:root,encoding,windowsHide:true,timeout:20000,maxBuffer:8*1024*1024});
export function buildSourceClosure(root,{sourceSha,remoteRef,verifyRemote=true}) {
  if(!/^[a-f0-9]{40}$/.test(sourceSha)||!/^refs\/heads\/codex\/[a-zA-Z0-9/_-]+$/.test(remoteRef))throw new Error('EXACT_SOURCE_REFERENCE_REQUIRED');
  if(git(root,['rev-parse',sourceSha+'^{commit}']).trim()!==sourceSha)throw new Error('SOURCE_COMMIT_MISMATCH');
  const remoteSha=verifyRemote?git(root,['ls-remote','--heads','origin',remoteRef]).trim().split(/\s+/)[0]:null;
  if(verifyRemote&&remoteSha!==sourceSha)throw new Error('REMOTE_EXACT_SHA_MISMATCH');
  const get=path=>git(root,['show',sourceSha+':'+path],null);
  const manifestPath='schemas/unified-test/executor.json',manifest=JSON.parse(get(manifestPath));
  const seen=new Set(),files=[];
  const visit=path=>{
    path=posix.normalize(path.replaceAll('\\','/'));
    if(path.startsWith('../')||path.startsWith('/')||path.includes(':'))throw new Error('SOURCE_CLOSURE_PATH_ESCAPE');
    if(seen.has(path))return;seen.add(path);
    const bytes=get(path);files.push({path,sha256:hash(bytes),gitBlob:git(root,['rev-parse',sourceSha+':'+path]).trim()});
    if(/\.m?js$/.test(path))for(const m of bytes.toString('utf8').matchAll(/(?:from\s*|import\s*(?:\(\s*)?)['"](\.[^'"]+)['"]/g))visit(posix.join(posix.dirname(path),m[1]));
  };
  for(const path of manifest.executionFiles)visit(path);
  files.sort((a,b)=>a.path.localeCompare(b.path));
  const executionFiles=files.map(({path,sha256})=>({path,sha256}));
  const executorSha=hash({manifest,files:executionFiles});
  const adapterText=get('scripts/lib/unified-test/adapters.mjs').toString('utf8');
  const adapters=[...adapterText.matchAll(/^    ([A-Z_]+):/gm)].map(m=>m[1]);
  const legacyText=get('scripts/lib/unified-test/legacy.mjs').toString('utf8');
  const legacyEntrypoints=[...new Set([...legacyText.matchAll(/['"](scripts\/test-[^'"]+\.mjs)['"]/g)].map(m=>m[1]))];
  // Legacy child-process sources have their own closure, outside the fixed
  // executor digest. Their runtime data is explicitly not fully hashed.
  for(const path of legacyEntrypoints)visit(path);
  const additionalPaths=[manifestPath,...git(root,['ls-tree','-r','--name-only',sourceSha,'--','specs/unified-test','schemas/unified-test']).trim().split('\n')].filter(Boolean);
  for(const path of additionalPaths)visit(path);
  const closure={schema:'ghost-island.test-source-closure.v1',sourceSha,remoteRef,remoteSha,
    remoteVerification:verifyRemote?'EXACT_MATCH':'NOT_RUN',executorVersion:manifest.version,executorSha,
    testSpecSchema:manifest.specSchema,reportSchema:manifest.reportSchema,
    receiptSchema:manifest.receiptSchema??'NOT_AVAILABLE_IN_SOURCE_VERSION',
    replaySchema:'ghost-island.test-replay.v1',evidenceSchema:manifest.version==='1.0.0'?'INLINE_REPORT_ATTEMPTS_V1':'ghost-island.test-evidence.v1',
    files:files.sort((a,b)=>a.path.localeCompare(b.path)),
    adapterSource:'scripts/lib/unified-test/adapters.mjs',adapters,legacyEntrypoints,executionFiles,
    reproduction:{sourceBytes:'exact Git object bytes, no checkout CRLF conversion',checkout:'git -c core.autocrlf=false worktree add --detach <new-empty-path> <sourceSha>',dependencies:'npm ci --no-audit --no-fund in the isolated checkout; use its existing lockfile only',sourceHashMode:'RAW_GIT_BLOB_BYTES',runtimeBoundary:'Node version and installed Browser version must be captured separately'},
    dependencyBoundary:{runtime:'Node built-ins + installed Chrome/Edge',lockfileSha256:hash(get('package-lock.json')),packageSha256:hash(get('package.json'))},
    externalDataBoundary:{status:'LEGACY_MANAGED_NOT_FULLY_HASHED',items:['licensed private Merchant icons','Native map caches/warp definitions/map flags','Dashboard/Native contract source used by legacy parity','Production DB/API/log observations','Browser installed executable and environment']},
    authority:'SOURCE_PROVENANCE_ONLY',deploymentAuthority:false};
  closure.digest=hash(closure);return closure;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const args=Object.fromEntries(process.argv.slice(2).reduce((all,value,i,array)=>i%2?all:[...all,[value,array[i+1]]],[]));
  const closure=buildSourceClosure(process.cwd(),{sourceSha:args['--source-sha'],remoteRef:args['--remote-ref']});
  await writeFile(resolve(args['--out']),JSON.stringify(closure,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({sourceSha:closure.sourceSha,remoteRef:closure.remoteRef,remoteSha:closure.remoteSha,executorVersion:closure.executorVersion,executorSha:closure.executorSha,files:closure.files.length,digest:closure.digest}));
}
