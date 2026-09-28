import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {validateKrmBuilderCheckoutReuse} from '../krm-successor-contract.mjs';
import {krmDigest} from '../krm-release-identity.mjs';
import {assertFiles} from '../krm-executor-contract.mjs';

function input(historical='first\r\nsecond\n',checkout='first\r\nsecond\r\n') {
  const historicalBytes=Buffer.from(historical),checkoutBytes=Buffer.from(checkout),blob='a'.repeat(40);
  return {file:'scripts/build-native-candidate.py',expectedSha256:krmDigest(historicalBytes),
    expectedBlob:blob,historicalBlob:blob,checkoutBlob:blob,historicalBytes,checkoutBytes};
}
for(const [label,oldText,newText] of [
  ['mixed to CRLF','first\r\nsecond\n','first\r\nsecond\r\n'],
  ['LF to CRLF','first\nsecond\n','first\r\nsecond\r\n'],
  ['CRLF to LF','first\r\nsecond\r\n','first\nsecond\n'],
  ['identical bytes','first\n','first\n'],
])test('builder checkout accepts identical blob and '+label,()=>{
  assert.equal(validateKrmBuilderCheckoutReuse(input(oldText,newText)),true);
});
for(const [label,mutate,code] of [
  ['real source modification',x=>x.checkoutBytes=Buffer.from('changed\r\nsecond\r\n'),/CONTENT_CHANGED/],
  ['unexpected checkout blob',x=>x.checkoutBlob='b'.repeat(40),/BLOB_CHANGED/],
  ['historical provenance mismatch',x=>x.historicalBlob='b'.repeat(40),/BLOB_CHANGED/],
  ['historical receipt bytes drift',x=>x.historicalBytes=Buffer.from('first\nsecond\n'),/HISTORY_BYTES_CHANGED/],
  ['standalone CR change',x=>x.checkoutBytes=Buffer.from('first\rsecond\r\n'),/CONTENT_CHANGED/],
  ['added BOM',x=>x.checkoutBytes=Buffer.from('\ufefffirst\r\nsecond\r\n'),/CONTENT_CHANGED/],
  ['invalid UTF8',x=>x.checkoutBytes=Buffer.from([0xff]),/CONTENT_CHANGED/],
])test('builder checkout rejects '+label,()=>{
  const x=input();mutate(x);assert.throws(()=>validateKrmBuilderCheckoutReuse(x),code);
});
for(const file of ['ops/ro-stack/dashboard/app.js','ops/ro-stack/stack.config.psd1',
  'scripts/../scripts/build-native-candidate.py','docs/project-control/ci824-krm-release-contract.json'])
  test('builder normalization cannot admit '+file,()=>{
    assert.throws(()=>validateKrmBuilderCheckoutReuse({...input(),file}),/SCOPE_INVALID/);
  });
for(const file of ['ops/ro-stack/dashboard/app.js','.local/ro-stack/rathena/map-server.exe',
  'public/ro/asset.dat','ops/ro-stack/stack.config.psd1','sql/0.sql','manifest.json','receipt.json'])
  test('existing exact-byte gate rejects line-ending-only drift: '+file,t=>{
    const temp=fs.realpathSync.native(os.tmpdir()),root=fs.mkdtempSync(path.join(temp,'krm-byte-gate-'));
    t.after(()=>{assert.equal(path.dirname(root),temp);assert.ok(path.basename(root).startsWith('krm-byte-gate-'));
      fs.rmSync(root,{recursive:true,force:true});});
    const target=path.join(root,file);fs.mkdirSync(path.dirname(target),{recursive:true});
    const before='accepted\n';fs.writeFileSync(target,before);
    const rows=[{path:file,sha256:krmDigest(before)}];assertFiles(root,rows);
    fs.writeFileSync(target,'accepted\r\n');
    assert.throws(()=>assertFiles(root,rows),/KRM_FILE_STATE_CHANGED/);
  });
