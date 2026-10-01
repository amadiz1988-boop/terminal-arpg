// Exact command allowlist. The spec selects an existing source test; it cannot
// supply a shell command, executable, arguments, runtime path or mutation flag.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { Blocked,hash } from './contracts.mjs';
import { sourceClosure } from './evidence.mjs';

const exec=promisify(execFile);
export const LEGACY_SOURCE_TESTS=Object.freeze({
  'g93-formatter-probe-source':'scripts/test-g93-formatter-readonly-probe.mjs',
  'g93-formatter-characterization':'scripts/test-g93-formatter-probe-characterization.mjs',
  'pa-native-source':'scripts/test-pa-native-source.mjs',
  'pa-release-step':'scripts/test-pa-release-step.mjs',
  'pa-release-receipt':'scripts/test-pa-release-receipt.mjs',
  'pa-supply-trigger':'scripts/test-auto-farm-supply-trigger.mjs',
  'pa-supply-matrix':'scripts/test-auto-farm-supply-matrix.mjs',
  'pa-farm-validation':'scripts/test-auto-farm-validation.mjs',
  'pa-runtime-source':'scripts/test-pa-runtime-verification.mjs',
  'pa-live-readback-source':'scripts/test-pa-live-readback.mjs',
  'pa-registration-source':'scripts/test-pa-registration-result.mjs',
  'unified-platform-source':'scripts/test-pa-platform-regression.mjs',
  merchant:'scripts/test-diagnose-merchant-catalog.mjs',
  teleport:'scripts/test-teleport-validation.mjs',
  'auto-farm':'scripts/test-auto-farm-validation.mjs',
  storage:'scripts/test-service-scenarios.mjs',
  refine:'scripts/test-service-scenarios.mjs',
});
export function legacyAdapter(root) {
  return {layers:['L1'],operations:['source-test'],async run(op,input,ctx){
    const path=LEGACY_SOURCE_TESTS[input.feature];if(!path)throw new Blocked('LEGACY_TEST_NOT_REGISTERED');
    const files=await sourceClosure(root,[path]);
    const provenance={files,sourceSha256:hash(files),runtimeDataProvenance:'LEGACY_MANAGED_NOT_FULLY_HASHED'};
    try {
      const result=await exec(process.execPath,[join(root,path)],{cwd:root,windowsHide:true,timeout:55000,maxBuffer:1024*1024,signal:ctx.signal});
      const after=await sourceClosure(root,[path]);if(hash(after)!==provenance.sourceSha256)throw new Blocked('LEGACY_SOURCE_CHANGED_DURING_RUN');
      return {value:{feature:input.feature,source:path,exitCode:0,stdout:result.stdout,stderr:result.stderr},evidence:{LEGACY_SOURCE_TEST:{path,exitCode:0,stdout:result.stdout,...provenance}}};
    }catch(error){return {value:{feature:input.feature,source:path,exitCode:error.code??null,stdout:error.stdout??'',stderr:error.stderr??''},result:error instanceof Blocked?'BLOCKED':'FAIL',reason:error instanceof Blocked?error.message:'LEGACY_SOURCE_TEST_FAILED:'+input.feature,evidence:{LEGACY_SOURCE_TEST:{path,exitCode:error.code??null,...provenance}}};}
  }};
}
