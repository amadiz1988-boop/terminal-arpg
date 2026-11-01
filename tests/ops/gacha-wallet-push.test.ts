import {expect, it} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const exec = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
const fixture = new URL('../../scripts/lib/gacha-wallet-fixture.mjs', import.meta.url).href;
const script = `import {walletScenario} from ${JSON.stringify(fixture)}; console.log(JSON.stringify(await walletScenario()));`;
const mutations = [
  {name: 'projection omitted', file: '/state-delta.js', from: 'if (f.wallet !== undefined) derived.wallet = f.wallet;', to: '', assertion: 'wallet full updates the displayed balance'},
  {name: 'page consumer omitted', file: '/poc/gacha-v1/app.js', from: 'onState: pushed => walletView.apply(pushed),', to: '', assertion: 'wallet full updates the displayed balance'},
  {name: 'push triggers a read', file: '/poc/gacha-v1/app.js', from: 'onState: pushed => walletView.apply(pushed),', to: 'onState: pushed => {walletView.apply(pushed); void refreshEntry();},', assertion: 'wallet frames add zero requests'},
  {name: 'absence clears wallet', file: '/state-delta.js', from: 'if (f.wallet !== undefined) derived.wallet = f.wallet;', to: 'derived.wallet = f.wallet ?? 0;', assertion: 'a frame without wallet preserves the balance'},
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
async function run(mutation?: typeof mutations[number]) {
  return exec(process.execPath, ['--max-old-space-size=512', '--experimental-vm-modules', ...(mutation ? ['--import=' + hook(mutation)] : []),
    '--input-type=module', '-e', script], {cwd: root, timeout: 30000, windowsHide: true, maxBuffer: 1024 * 1024});
}
it('Native wallet full/delta reaches the gacha balance without requests; absent, stale and foreign values cannot overwrite it', async () => {
  const {stdout} = await run();
  expect(JSON.parse(stdout)).toEqual({full: 1234, delta: 42, zero: 0, unrelatedPreserved: true, staleIgnored: true, foreignIgnored: true, snapshotIgnored: true, extraRequests: 0});
}, 40000);
for (const mutation of mutations) it(`wallet reverse mutation killed: ${mutation.name}`, async () => {
  const result = await run(mutation).then(r => ({code: 0, stderr: r.stderr}), e => ({code: e.code, stderr: String(e.stderr)}));
  expect(result.code).toBe(1);
  expect(result.stderr).toContain('AssertionError'); expect(result.stderr).toContain(mutation.assertion);
  expect(result.stderr).not.toMatch(/SyntaxError|ReferenceError|TypeError|MUTATION_TARGET_NOT_UNIQUE/);
}, 40000);
