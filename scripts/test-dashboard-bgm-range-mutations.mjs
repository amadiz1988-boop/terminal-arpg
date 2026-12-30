// Exercise the public HTTP behavior with memory-only mutations, including the fixture's child process.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const sources = {'dashboard.mjs': readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8'),
  'static-content.mjs': readFileSync(new URL('../ops/ro-stack/dashboard/static-content.mjs', import.meta.url), 'utf8')};
const mutants = [
  ['MP3 bypasses Range', "extname(target).toLowerCase() === '.mp3' ||", 'false ||'],
  ['audio has video MIME', "'content-type': mime[extension],", "'content-type': mime['.mp4'],"],
  ['missing Accept-Ranges', "'accept-ranges': 'bytes',", "'x-missing-accept-ranges': 'bytes',"],
  ['missing partial Content-Length', "'content-length': end - start + 1", "'x-missing-content-length': end - start + 1"],
  ['missing full Content-Length', "response.writeHead(200, { ...headers, 'content-length': size });", 'response.writeHead(200, headers);'],
  ['wrong range offsets', "'content-range': `bytes ${start}-${end}/${size}`", "'content-range': `bytes 0-${end}/${size}`"],
  ['wrong body bytes', 'createReadStream(target, { start, end })', 'createReadStream(target, { start: 0, end: end - start })'],
  ['whole-file readFile', 'await pipeline(createReadStream(target, { start, end }), response);', 'response.end((await readFile(target)).subarray(start, end + 1));'],
  ['audio loses original cache policy', "audio ? staticCacheControl(pathname) : 'public, max-age=86400',", "'public, max-age=86400',"],
  ['verified audio loses immutable metadata', 'const immutable = audio ? verifiedServiceMediaHeaders(pathname, size, securityHeaders) : null;', 'const immutable = null;'],
  ['If-None-Match ignored', "etag && etagMatches(request.headers['if-none-match'], etag)", 'false'],
  // tw-bgm R2: a content-named client mp3's ETag, every mp3's Last-Modified, and the conditional requests they answer.
  ['any immutable path is a content name', "const named = audio && staticCacheControl(pathname).endsWith('immutable') ?", 'const named = audio ?'],
  ['content name hash length', '/\\.([0-9a-f]{16})\\.(?:mp3|ogg)$/.exec(pathname)', '/\\.([0-9a-f]{15})\\.(?:mp3|ogg)$/.exec(pathname)'],
  ['OGG bypasses Range', "extname(target).toLowerCase() === '.ogg' ||", 'false ||'],
  ['content name not an ETag', "const etag = immutable?.etag ?? (hash ? `\"${hash}\"` : undefined);", 'const etag = immutable?.etag;'],
  ['ETag header not sent', '    ...(etag ? { etag } : {}),', ''],
  ['Last-Modified not sent', "    'last-modified': modified.toUTCString(),", ''],
  ['Last-Modified keeps milliseconds', 'const modified = new Date(Math.floor(mtimeMs / 1000) * 1000);', 'const modified = new Date(mtimeMs);'],
  ['If-None-Match without an ETag matches', "etag && etagMatches(request.headers['if-none-match'], etag)", "etagMatches(request.headers['if-none-match'], etag)"],
  ['If-None-Match present still reads If-Modified-Since', "const notModified = request?.headers?.['if-none-match'] ? etag && etagMatches(request.headers['if-none-match'], etag)", "const notModified = etag && request?.headers?.['if-none-match'] ? etagMatches(request.headers['if-none-match'], etag)"],
  ['If-Modified-Since ignored', ": Date.parse(request?.headers?.['if-modified-since'] ?? '') >= modified.getTime();", ': false;'],
  ['If-Modified-Since equal is modified', ": Date.parse(request?.headers?.['if-modified-since'] ?? '') >= modified.getTime();", ": Date.parse(request?.headers?.['if-modified-since'] ?? '') > modified.getTime();"],
  ['If-Range ignored', 'const rangeAllowed = !ifRange || (etag ? ifRange === etag : Date.parse(ifRange) === modified.getTime());', 'const rangeAllowed = true;'],
  ['If-Range any tag resumes', '(etag ? ifRange === etag :', '(etag ? true :'],
  ['If-Range any date resumes', ': Date.parse(ifRange) === modified.getTime());', ': true);'],
  ['If-Range absent refuses ranges', 'const rangeAllowed = !ifRange || (', 'const rangeAllowed = ('],
  ['unsatisfiable returns success', "response.writeHead(416, { ...headers, 'content-range': `bytes */${size}` });", "response.writeHead(200, { ...headers, 'content-range': `bytes */${size}` });"],
  ['HEAD obeys Range', "request?.method === 'HEAD' ? null :", ''],
  // bgm-loop R2: a client file under its Korean name (the encoded URL's decoded name), and every guard of that one decoding.
  ['no decoded name', 'if (decoded) return await serveFile(decoded, response, request);', 'if (false) return await serveFile(decoded, response, request);'],
  ['decoded .br not offered', 'if (!packed) { const decoded = decodedClientPath(pathname); return decoded ? servePrecompressedStatic(decoded, publicRoot, response, request, securityHeaders) : null; }', 'if (!packed) return null;', 'static-content.mjs'],
  ['decoded name may leave its folder', " || decoded.split('/').some(part => part === '.' || part === '..')", '', 'static-content.mjs'],
  ['decoded backslash allowed', " || decoded.includes('\\\\')", '', 'static-content.mjs'],
  ['decoded twice', "if (decoded.includes('%') || ", 'if (', 'static-content.mjs'],
  ['malformed escape throws', '  try { decoded = decodeURIComponent(pathname); } catch { return null; }', '  decoded = decodeURIComponent(pathname);', 'static-content.mjs'],
];

function run(hook) {
  const env = {...process.env};
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, ['--max-old-space-size=1024',
    ...(hook ? ['--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64')] : []),
    '--test', '--test-reporter=tap', '--test-timeout=90000', 'scripts/test-dashboard-bgm-range.mjs'],
  {cwd: root, env, encoding: 'utf8', timeout: 100_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true});
}

test('BGM range regressions are killed through HTTP, not by load errors or timeouts', {timeout: 600_000}, () => {
  const baseline = run();
  assert.equal(baseline.error, undefined);
  assert.equal(baseline.status, 0, baseline.stdout + baseline.stderr);
  assert.match(baseline.stdout, /^# tests 45$/m);
  assert.match(baseline.stdout, /^# pass 45$/m);
  let killed = 0;
  for (const [name, from, to, file = 'dashboard.mjs'] of mutants) {
    assert.equal(sources[file].split(from).length, 2, `${name}: unique anchor`);
    const hook = `import {registerHooks} from 'node:module';
registerHooks({load(url,context,next) {
  const result=next(url,context);
  if(!url.endsWith(${JSON.stringify('/' + file)}))return result;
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
