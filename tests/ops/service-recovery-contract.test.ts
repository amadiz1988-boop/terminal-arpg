import {expect, it} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const exec = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
const fixture = new URL('../../scripts/lib/service-recovery-fixture.mjs', import.meta.url).href;
const script = `import {recoveryScenario} from ${JSON.stringify(fixture)}; console.log(JSON.stringify(await recoveryScenario(...process.argv.slice(1))));`;
const mutations = [
  {name: 'private-service-silence', file: '/service-push.mjs', from: 'setTimer(lost, stateDelta.connectionHealth.silenceMs)', to: 'setTimer(lost, 45_000)', caller: 'service', assertion: 'shared 30s silence locks caller'},
  {name: 'combat-home-navigation', file: '/poc/minimap-live-combat/readonly-live-adapter.js', from: "guard(() => status('COMBAT_STREAM_DISCONNECTED'))", to: "guard(() => globalThis.location.assign('/'))", caller: 'combat', assertion: 'combat timeout belongs to host'},
  {name: 'no-recovery-deadline', file: '/state-delta.js', from: '}, deadlineMs);', to: '}, Infinity);', caller: 'main', assertion: 'full page timeout has disconnected marker'},
];
function hook(mutation: typeof mutations[number]) {
  const source = `import fs from 'node:fs'; import {registerHooks,syncBuiltinESMExports} from 'node:module';
    const m=${JSON.stringify(mutation)};
    const change=(path,text)=>{if(!String(path).replaceAll('\\\\','/').endsWith(m.file))return text;
      text=String(text);if(text.split(m.from).length!==2)throw Error('MUTATION_TARGET_NOT_UNIQUE');return text.replace(m.from,m.to);};
    const read=fs.readFileSync;fs.readFileSync=function(path,...args){return change(path,read.call(this,path,...args));};syncBuiltinESMExports();
    registerHooks({load(url,context,next){const result=next(url,context);return result.source?{...result,source:change(url,result.source)}:result;}});`;
  return 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
}
async function run(caller: string, scenario = 'silence', mutation?: typeof mutations[number]) {
  return exec(process.execPath, ['--max-old-space-size=512', '--experimental-vm-modules', ...(mutation ? ['--import=' + hook(mutation)] : []),
    '--input-type=module', '-e', script, caller, scenario], {cwd: root, timeout: 30000, windowsHide: true, maxBuffer: 1024 * 1024});
}
// 拍賣場 and 轉蛋 have no stream of their own since 12/24: their connection is 'main', and what their panels hear is in relay-service-callers.test.ts.
for (const caller of ['service', 'main', 'combat']) {
  for (const scenario of ['silence', 'disconnect', 'valid-receive', 'foreign-receive', ...(caller === 'main' ? ['malformed-receive', 'itemfacts-receive'] : [])])
    it(`${caller}: ${scenario} uses shared health and its own landing`, async () => {
      const result = await run(caller, scenario); console.log(result.stdout.trim());
    }, 40000);
}
it('N=1000 preserves one existing silence timer per connection and zero new requests', async () => {
  const result = await run('service', 'cost'); console.log(result.stdout.trim());
}, 40000);
for (const mutation of mutations) it(`recovery reverse mutation killed: ${mutation.name}`, async () => {
  const result = await run(mutation.caller, 'silence', mutation).then(r => ({code: 0, stderr: r.stderr}), e => ({code: e.code, stderr: String(e.stderr)}));
  expect(result.code).toBe(1);
  expect(result.stderr).toContain('AssertionError'); expect(result.stderr).toContain(mutation.assertion);
  expect(result.stderr).not.toMatch(/SyntaxError|ReferenceError|TypeError|MUTATION_TARGET_NOT_UNIQUE/);
}, 40000);
