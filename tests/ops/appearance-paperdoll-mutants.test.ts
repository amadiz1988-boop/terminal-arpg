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
