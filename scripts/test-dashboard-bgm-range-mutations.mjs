// Exercise the public HTTP behavior with memory-only mutations, including the fixture's child process.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const mutants = [
  ['MP3 bypasses Range', "extname(target).toLowerCase() === '.mp3' ||", 'false ||'],
  ['audio has video MIME', "'content-type': mime[target.toLowerCase().endsWith('.mp3') ? '.mp3' : '.mp4'],", "'content-type': mime['.mp4'],"],
  ['missing Accept-Ranges', "'accept-ranges': 'bytes',", "'x-missing-accept-ranges': 'bytes',"],
  ['missing partial Content-Length', "'content-length': end - start + 1", "'x-missing-content-length': end - start + 1"],
  ['missing full Content-Length', "response.writeHead(200, { ...headers, 'content-length': size });", 'response.writeHead(200, headers);'],
  ['wrong range offsets', "'content-range': `bytes ${start}-${end}/${size}`", "'content-range': `bytes 0-${end}/${size}`"],
  ['wrong body bytes', 'createReadStream(target, { start, end })', 'createReadStream(target, { start: 0, end: end - start })'],
  ['whole-file readFile', 'await pipeline(createReadStream(target, { start, end }), response);', 'response.end((await readFile(target)).subarray(start, end + 1));'],
  ['audio loses original cache policy', "'cache-control': audio ? staticCacheControl(pathname) : 'public, max-age=86400',", "'cache-control': 'public, max-age=86400',"],
  ['verified audio loses immutable metadata', 'const immutable = audio ? verifiedServiceMediaHeaders(pathname, size, securityHeaders) : null;', 'const immutable = null;'],
  ['If-None-Match ignored', "if (immutable && etagMatches(request?.headers?.['if-none-match'], immutable.etag))", 'if (false)'],
  ['unsatisfiable returns success', "response.writeHead(416, { ...headers, 'content-range': `bytes */${size}` });", "response.writeHead(200, { ...headers, 'content-range': `bytes */${size}` });"],
  ['HEAD obeys Range', "request?.method === 'HEAD' ? null :", ''],
];

function run(hook) {
  const env = {...process.env};
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, ['--max-old-space-size=1024',
    ...(hook ? ['--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64')] : []),
    '--test', '--test-reporter=tap', '--test-timeout=90000', 'scripts/test-dashboard-bgm-range.mjs'],
  {cwd: root, env, encoding: 'utf8', timeout: 100_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true});
}

test('BGM range regressions are killed through HTTP, not by load errors or timeouts', {timeout: 180_000}, () => {
  const baseline = run();
  assert.equal(baseline.error, undefined);
  assert.equal(baseline.status, 0, baseline.stdout + baseline.stderr);
  assert.match(baseline.stdout, /^# tests 27$/m);
  assert.match(baseline.stdout, /^# pass 27$/m);
  let killed = 0;
  for (const [name, from, to] of mutants) {
    assert.equal(source.split(from).length, 2, `${name}: unique anchor`);
    const hook = `import {registerHooks} from 'node:module';
registerHooks({load(url,context,next) {
  const result=next(url,context);
  if(!url.endsWith('/ops/ro-stack/dashboard.mjs'))return result;
  const source=String(result.source), from=${JSON.stringify(from)};
  if(source.split(from).length!==2)throw Error('mutation anchor drift');
  return {...result,source:source.replace(from,()=>${JSON.stringify(to)})};
}});`;
    const child = run(hook), output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, `${name}: runner error is not a kill`);
    assert.equal(child.signal, null, `${name}: signal is not a kill`);
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|TypeError:|mutation anchor drift|testTimeoutFailure|cancelledByParent/);
    assert.equal(child.status, 1, `${name}: mutant survived\n${output}`);
    assert.match(output, /ERR_ASSERTION/);
    killed++;
    console.log(`KILLED ${name}`);
  }
  console.log(`BGM_RANGE_MUTATIONS total=${mutants.length} killed=${killed} survived=${mutants.length - killed}`);
});
