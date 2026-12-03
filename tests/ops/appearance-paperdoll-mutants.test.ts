import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const target = fileURLToPath(new URL('../../ops/ro-stack/dashboard/appearance-paperdoll.mjs', import.meta.url));
const replacements = {
  ownClock: ['const phase = Math.floor(Math.max(0,tick) / Math.max(1,interval * profile.msPerTick)) % animCount;', 'const phase = 0;'],
  thirds: ['Math.max(1,Math.floor(count / 3))', 'Math.max(1,Math.floor(count))'],
  bodyMoves: ["if (idle && (role === 'body' || role === 'robe')) return Math.min(headDir,count - 1);", "if (idle && (role === 'body' || role === 'robe')) return Math.floor(tick / 100) % count;"],
};
for (const mutation of ['baseline', ...Object.keys(replacements)]) it(`public animation assertions ${mutation === 'baseline' ? 'pass' : 'kill'} ${mutation} in memory`, () => {
  const replacement = replacements[mutation as keyof typeof replacements];
  const script = `
    import {registerHooks} from 'node:module';
    import assert from 'node:assert/strict';
    import {pathToFileURL} from 'node:url';
    const url=pathToFileURL(${JSON.stringify(target)}).href;
    const replacement=${JSON.stringify(replacement ?? null)};
    if(replacement) registerHooks({load(request,context,next){const loaded=next(request,context);if(request===url){let source=String(loaded.source);assert(source.includes(replacement[0]),'MUTATION_ANCHOR_NOT_FOUND');loaded.source=source.replace(replacement[0],replacement[1]);console.log('MUTATION_APPLIED');}return loaded;}});
    const {selectAppearanceFrame:f}=await import(url);
    const profile={msPerTick:25};
    for(const action of ['stand','sit']) {
      assert.deepEqual([0,99,100,700,800,900].map(tick=>f({role:'headTop',action,count:24,interval:4,tick,headDir:1,bodyFrame:0,profile})),[8,8,9,15,8,9]);
      for(const role of ['body','robe']) for(const tick of [0,100,900]) assert.equal(f({role,action,count:3,interval:4,tick,headDir:1,bodyFrame:0,profile}),1);
    }
    console.log('PAPERDOLL_ANIMATION_PASS');
  `;
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--input-type=module', '-e', script], {encoding:'utf8',timeout:30000});
  expect(result.error).toBeUndefined(); expect(result.signal).toBeNull();
  expect(result.stderr).not.toMatch(/SyntaxError|ReferenceError|TypeError|ERR_MODULE_NOT_FOUND|MUTATION_ANCHOR_NOT_FOUND/);
  if (mutation === 'baseline') { expect(result.status,result.stderr).toBe(0); expect(result.stdout).toContain('PAPERDOLL_ANIMATION_PASS'); }
  else { expect(result.stdout).toContain('MUTATION_APPLIED');expect(result.status).toBe(1);expect(result.stderr).toContain('AssertionError'); }
}, 30000);

for (const mutation of ['baseline', 'removeHeadAnchor']) it(`public ACT anchor assertions ${mutation === 'baseline' ? 'pass' : 'kill'} ${mutation} in memory`, () => {
  const script = `
    import {registerHooks} from 'node:module';
    import assert from 'node:assert/strict';
    import {pathToFileURL} from 'node:url';
    const url=pathToFileURL(${JSON.stringify(target)}).href;
    if (${JSON.stringify(mutation)} !== 'baseline') registerHooks({load(request,context,next){
      const loaded=next(request,context);
      if(request===url){
        let source=String(loaded.source);
        for(const expression of ['target[0] - own[0]','target[1] - own[1]']) {
          assert.equal(source.split(expression).length,2,'MUTATION_ANCHOR_NOT_FOUND');
          source=source.replace(expression,'0');
        }
        loaded.source=source; console.log('MUTATION_APPLIED');
      }
      return loaded;
    }});
    const {buildAppearanceScene,measureAppearanceBounds}=await import(url);
    const profile={msPerTick:25,order:['headBack','robe:B','body','hair','headMid','headTop','headBottom','robe:F','weapon','shield']};
    const part=(role,a,l=[[0,0,4,5,0,1,1,0]])=>({role,value:{status:'ready',entry:{pass:{stand:'BBBBBBBB'}},objects:[{
      meta:{v:1,groups:{stand:{d:[{iv:4,f:[{a,l}]}]}}},sprite:{indexedCount:1,frames:[{width:4,height:6}]},images:['image']
    }]}});
    const scene=plan=>buildAppearanceScene({plan,profile,action:'stand',dir:0});
    const bounds=plan=>measureAppearanceBounds({plan,profile,action:'stand',dir:0});
    // b6ee6af55cf9 EntityRender.js:783–789; raw (4,5)+(10,20)-(2,3)=(12,22).
    // This first oracle specifically kills removal, before checking the main-layer regressions.
    for(const role of ['hair','headTop','headMid','headBottom']) {
      const plan=[part('body',[10,20],[]),part(role,[2,3])];
      assert.deepEqual(scene(plan).commands.map(c=>[c.x,c.y]),[[12,22]],'HEAD_ANCHOR_ALIGNMENT');
      assert.deepEqual(bounds(plan),{left:10,right:14,top:19,bottom:25});
      for(const body of [[part('body',null,[])],[]]) {
        const plan=[...body,part(role,[2,3])];
        assert.deepEqual(scene(plan).commands.map(c=>[c.x,c.y]),[[2,2]],'ZERO_BODY_TARGET');
        assert.deepEqual(bounds(plan),{left:0,right:4,top:-1,bottom:5});
      }
    }
    for(const role of ['body','robe','weapon','shield']) {
      const plan=[...(role==='body'?[]:[part('body',[10,20],[])]),part(role,[2,3])];
      assert.deepEqual(scene(plan).commands.map(c=>[c.x,c.y]),[[4,5]],'MAIN_IS_NOT_HEAD_ANCHORED');
      // G8L-211 U4d R3 (D31): weapon and shield never enter the fit bounds (Legacy bounds are body-only).
      assert.deepEqual(bounds(plan),role==='weapon'||role==='shield'?null:{left:2,right:6,top:2,bottom:8});
    }
    console.log('PAPERDOLL_ANCHORS_PASS');
  `;
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--input-type=module', '-e', script], {encoding: 'utf8', timeout: 30000});
  expect(result.error).toBeUndefined(); expect(result.signal).toBeNull();
  expect(result.stderr).not.toMatch(/SyntaxError|ReferenceError|TypeError|ERR_MODULE_NOT_FOUND|MUTATION_ANCHOR_NOT_FOUND/);
  if (mutation === 'baseline') {
    expect(result.status, result.stderr).toBe(0); expect(result.stdout).toContain('PAPERDOLL_ANCHORS_PASS');
  } else {
    expect(result.stdout).toContain('MUTATION_APPLIED'); expect(result.status).toBe(1);
    expect(result.stderr).toContain('AssertionError'); expect(result.stderr).toContain('HEAD_ANCHOR_ALIGNMENT');
  }
}, 30000);
