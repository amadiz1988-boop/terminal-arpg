// Read-only durable-state rows for the collect-all preflight: fence, lease and
// pending marker must belong to this release (or be absent) before apply.
import fs from 'node:fs';
import path from 'node:path';
import {bytesHash} from './krm-release-data.mjs';
import {STATE} from './krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from './krm-successor-contract.mjs';

const readJson=(root,rel)=>{const f=path.join(root,...rel.split('/'));return fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8').replace(/^﻿/,'')):null;};
export function pinnedLimits(file,sha256){
  const bytes=fs.readFileSync(file);
  if(!/^[a-f0-9]{64}$/i.test(sha256||'')||bytesHash(bytes)!==sha256.toUpperCase())throw Error('KRM_SEAL_CAPACITY_ARCHIVE_LIMITS_HASH');
  return JSON.parse(bytes.toString('utf8').replace(/^﻿/,''));
}
// Same admission rule as the executor's V2_DURABLE_FENCE_CHANGED gate.
export function stateChecks(root){
  return [
    ['state.fence',['release.data'],s=>{
      const st=readJson(root,STATE),id=s.d.release_id,fence=s.d.predecessor.transaction.fence;
      const ok=st&&(st.fencing_generation===fence||(st.pending_krm_transaction===id||st.current_deploy_id===id)&&st.fencing_generation===fence+1);
      return ok?[]:[{error_code:'V2_DURABLE_FENCE_CHANGED',details:{state_fence:st?.fencing_generation??null,release_fence:fence}}];
    }],
    ['state.lease',['release.data'],s=>{
      const lease=readJson(root,KRM_LEASE);
      return !lease||lease.transaction_id===s.d.release_id?[]:[{error_code:'KRM_FOREIGN_LEASE',details:{lease_transaction:lease.transaction_id??null}}];
    }],
    ['state.pending',['release.data'],s=>{
      const pending=readJson(root,KRM_PENDING);
      return !pending||pending.transaction_id===s.d.release_id?[]:[{error_code:'KRM_FOREIGN_PENDING',details:{pending_transaction:pending.transaction_id??null}}];
    }],
  ];
}
