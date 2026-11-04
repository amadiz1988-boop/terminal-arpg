import {it} from 'vitest';
import {runMountFailureCase, runDeferredResolverCase} from '../../scripts/lib/charselect-readiness-case.mjs';

for(const scenario of ['no-root-link','root-404','root-reject','root-invalid-json','body-shard-404','body-shard-reject','body-shard-invalid-json','body-entry-missing','body-object-404','body-object-reject','hidden-root-404']) {
  it(`public selection with real A0 loader: ${scenario}`,async()=>{await runMountFailureCase(scenario);},30000);
}

it('cold gameplay recovers when the real resolver completes after manifest/state',async()=>{await runDeferredResolverCase();},30000);
