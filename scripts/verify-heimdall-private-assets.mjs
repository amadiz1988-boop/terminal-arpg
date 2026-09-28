// Read-only private package admission; no copies into public Git.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { HEIMDALL_ASSETS } from '../ops/ro-stack/dashboard/heimdall-media.mjs';
const at=process.argv.indexOf('--root');
assert.ok(at>=0 && process.argv[at+1], 'explicit --root private package required');
const root=resolve(process.argv[at+1]);
const manifest=JSON.parse(await readFile(join(root,'manifest/manifest.json'),'utf8'));
let checked=0, pending=[];
for(const asset of Object.values(HEIMDALL_ASSETS)) {
 const row=manifest.assets.find(a=>a.asset_id===asset.id);
 if(!row&&asset.id==='heimdall.transfer_backdrop.v1'){pending.push(asset.id);continue;}
 assert.ok(row); assert.equal(row.sha256,asset.sha256); assert.equal(row.deploy.browser_url,asset.url);
 assert.equal(row.public_repo_allowed,false);
 assert.equal(createHash('sha256').update(await readFile(join(root,row.private_path))).digest('hex'),asset.sha256);
 checked++;
}
const repo=resolve(import.meta.dirname,'..');
const css=await readFile(join(repo,'ops/ro-stack/dashboard/styles.css'),'utf8');
assert.ok(css.includes(HEIMDALL_ASSETS.art.url));
assert.doesNotMatch(css,/heimdall-idle\.webp/);
const tracked=execFileSync('git',['ls-files','-z'],{cwd:repo,encoding:'utf8'}).split('\0');
const licensed=tracked.filter(p=>/heimdall|rainbow-bridge/i.test(p)&&/\.(mp4|webm|webp|png|jpg|jpeg|gif|wav|mp3)$/i.test(p));
assert.deepEqual(licensed,[]);
console.log(`PRIVATE_MANIFEST_IDENTITIES=PASS HASHES=${checked}/${checked} PENDING_PRIVATE_ADMISSION=${pending.join(',')||'NONE'} PUBLIC_HEIMDALL_LICENSED_BINARY_COUNT=0`);
