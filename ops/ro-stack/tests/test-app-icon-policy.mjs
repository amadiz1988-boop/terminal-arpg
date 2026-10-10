import test from 'node:test';
import assert from 'node:assert/strict';
import {sealReleaseData,validateReleaseData,RELEASE_SCHEMA,EXECUTOR_SCHEMA} from '../krm-release-data.mjs';
import {webRuntimeSourceClass} from '../web-runtime-source-policy.mjs';
const prefix='ops/ro-stack/dashboard/app-icon/';
const icons=['apple-touch-icon.png','icon-192.png','icon-512.png'].map(p=>prefix+p);
const modulePath=icons[0];
function data(p=modulePath){const h='1'.repeat(64),j='2'.repeat(64),sha='3'.repeat(40);
  const paths=['ops/ro-stack/dashboard/index.html',p,...icons.slice(1),prefix+'manifest.json'];
  return sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:'G126_POLICY_TEST',owner_task_id:'G126',kind:'WEB_ONLY',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:h,adapter:'canonical-dashboard'},
    sources:Object.fromEntries(['web','native','assets'].map(k=>[k,{repository:'https://github.com/amadiz1988-boop/'+({web:'terminal-arpg',native:'ghost-island-rathena',assets:'ghost-island-assets'}[k])+'.git',ref:'refs/heads/test',sha}])),
    predecessor:{product:{deploy_id:'OLD',fence:35,receipt_sha256:h,inventory_sha256:h,native_sha:sha,asset_sha:sha},transaction:{transaction_id:'OLD',fence:35,revision:3,status:'FINALIZED',receipt_sha256:h}},
    inventory:paths.map(path=>({path,sha256:j,size:1,source_class:'GIT_SOURCE'})),changes:paths.map((path,i)=>({path,operation:i===0?'REPLACE':'ADD',before_sha256:i===0?h:null,after_sha256:j})),
    private_assets:{manifest_sha256:h,package_sha256:h,required_paths:[]},database:{policy:'RETAIN',schema_before:h,schema_after:h,old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']}});
}

import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {webPath} from '../web-complete-manifest.mjs';
for(const p of [...icons,prefix+'manifest.json'])test('app icon exact source and manifest path '+p,()=>{
 assert.equal(webRuntimeSourceClass(p),'DASHBOARD_WEB_SOURCE');assert.equal(webPath(p,{}),p);
});
test('app icon five-file Web ADD release passes actual release consumer',()=>assert.equal(validateReleaseData(data()).changes.length,5));
for(const p of [prefix+'g8land-logo.png',prefix+'g8land-logo.svg',prefix+'extra.png',prefix+'icon-192.png.bak',prefix+'ICON-192.PNG',prefix+'../icon-192.png',prefix+'icon-192.png/child',prefix+'icon-192.png:stream','ops/ro-stack/dashboard/icon-192.png'])
 test('app icon rejects adjacent or invalid '+p,()=>{assert.equal(webRuntimeSourceClass(p),null);assert.throws(()=>webPath(p,{}));assert.throws(()=>validateReleaseData(data(p)));});
test('app icon hash class Native and SQL boundaries remain',()=>{
 for(const edit of [d=>d.changes[1].after_sha256='9'.repeat(64),d=>d.inventory[1].source_class='NATIVE_BINARY',d=>d.sources.native.sha='9'.repeat(40),d=>d.database.policy='EXPAND',d=>d.changes[1].before_sha256='1'.repeat(64)]){
 const d=data();edit(d);assert.throws(()=>validateReleaseData(sealReleaseData(d)));
 }
});
test('app icon complete-path deployment guard retains path boundary',()=>{
 const file=fileURLToPath(new URL('../deploy-dashboard-manifest.ps1',import.meta.url));
 const script=`$ErrorActionPreference='Stop'
 $tokens=$null;$errors=$null
 $ast=[System.Management.Automation.Language.Parser]::ParseFile('${file.replaceAll("'","''")}',[ref]$tokens,[ref]$errors)
 if($errors.Count){throw 'PARSE'}
 $fn=$ast.Find({param($a) $a -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $a.Name -eq 'Assert-WithinRoot'},$true)
 Invoke-Expression $fn.Extent.Text
 $script:completePaths=[Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
 @('${icons.join("','")}','${prefix}manifest.json')|ForEach-Object{[void]$script:completePaths.Add($_)}
 $root=Join-Path ([IO.Path]::GetTempPath()) 'icon-guard-no-write'
 foreach($p in $script:completePaths){$null=Assert-WithinRoot $root $p}
 try{$null=Assert-WithinRoot $root '${prefix}g8land-logo.png';throw 'UNEXPECTED_ACCEPT'}catch{if($_.Exception.Message -notlike 'UNAUTHORIZED_WEB_PATH:*'){throw}}
 [void]$script:completePaths.Add('../escape.png')
 try{$null=Assert-WithinRoot $root '../escape.png';throw 'UNEXPECTED_ACCEPT'}catch{if($_.Exception.Message -notlike 'PATH_ESCAPES_ROOT:*'){throw}}
 Write-Output 'APP_ICON_PATH_GUARD_PASS'
 `;
 const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{encoding:'utf8',windowsHide:true});
 assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/APP_ICON_PATH_GUARD_PASS/);
});
const source=process.env.APP_ICON_SOURCE_ROOT;
const iconSourceSha='85fc947c3b0fd3ceb48c33e5047b6226e0f3b6bd';
const manifestPins={blob:{bytes:454,sha256:'3f2714b2fd9927daa7e0b4054ee45eb0c262bb3fc09d1095901ad9ae83798ef7'},filtered:{bytes:476,sha256:'1f572361a1170bff215cd2b353dd8e0fe3924e49b58e11e35e7d423fb9e5a5c7'}};
function iconGit(...args){const r=spawnSync('git',['-C',source,...args],{windowsHide:true});assert.equal(r.status,0,r.stderr?.toString());return r.stdout;}
function manifestBytes(kind){return iconGit('cat-file',kind==='blob'?'blob':'--filters',iconSourceSha+':'+prefix+'manifest.json');}
function assertManifestBytes(b,kind){const pin=manifestPins[kind];assert.equal(b.length,pin.bytes);assert.equal(createHash('sha256').update(b).digest('hex'),pin.sha256);return JSON.parse(b);}
test('app icon pinned85fc source identity and PNG bytes',{skip:!source},()=>{
 assert.equal(iconGit('rev-parse',iconSourceSha+'^{commit}').toString().trim(),iconSourceSha);
 assert.equal(iconGit('rev-parse',iconSourceSha+'^').toString().trim(),'52d73cd2fb0e0f5a09bd65090d34741cd1fe6a6c');
 const pins=[['apple-touch-icon.png',180,'1ece0cd8e543c4e1cf270971029e458598a7c48931a9f86077696987e8ca45e4'],['icon-192.png',192,'15517d32468fab3387d676cc71a2f60e44ddd247516c48806e42d914f4971f98'],['icon-512.png',512,'b53683282c9c57c5a0ec9052c0e7117b080b1126b2b4371f56a7f47d9e7b5aa4']];
 for(const [name,size,hash] of pins){const b=iconGit('cat-file','blob',iconSourceSha+':'+prefix+name);assert.equal(createHash('sha256').update(b).digest('hex'),hash);assert.deepEqual(iconGit('cat-file','--filters',iconSourceSha+':'+prefix+name),b);assert.equal(b.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(b.readUInt32BE(16),size);assert.equal(b.readUInt32BE(20),size);}
});
for(const kind of ['blob','filtered'])test('app icon pinned85fc manifest exact '+kind,{skip:!source},()=>{
 const m=assertManifestBytes(manifestBytes(kind),kind);assert.equal(m.display,'browser');assert.deepEqual(m.icons.map(i=>i.src),['/app-icon/icon-192.png','/app-icon/icon-512.png']);
});
test('app icon pinned85fc manifests JSON equivalent after separate exact byte checks',{skip:!source},()=>{
 assert.deepEqual(assertManifestBytes(manifestBytes('blob'),'blob'),assertManifestBytes(manifestBytes('filtered'),'filtered'));
});
test('app icon pinned85fc wrong hash and cross-kind bytes reject',{skip:!source},()=>{
 for(const kind of ['blob','filtered']){const b=manifestBytes(kind),bad=Buffer.from(b);bad[0]^=1;assert.throws(()=>assertManifestBytes(bad,kind));assert.throws(()=>assertManifestBytes(b,kind==='blob'?'filtered':'blob'));}
});
