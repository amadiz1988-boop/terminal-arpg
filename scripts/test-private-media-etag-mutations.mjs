// Every mutant of the private-media ETag rule must turn scripts/test-private-media-etag.mjs red.
// Hooks alter memory only; nothing is written into the product tree.
import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const SUBJECTS = [
  'ops/ro-stack/dashboard/service-entry-media-http.mjs',
  'ops/ro-stack/gacha-media.mjs',
  'ops/ro-stack/auction-media.mjs',
];
const cases = [
  {name: '304-before-auth', file: 'ops/ro-stack/auction-media.mjs',
    edits: [['export async function handleAuctionAssetRequest(request, response, account, relative, root = process.env.G8L_AUCTION_ASSET_ROOT) {\n  if (!account) throw Object.assign(new Error(\'login_required\'), { status: 401 });\n  return serveAuctionMedia(request, response, relative, root);\n}',
      'export async function handleAuctionAssetRequest(request, response, account, relative, root = process.env.G8L_AUCTION_ASSET_ROOT) {\n  return serveAuctionMedia(request, response, relative, root);\n}']]},
  {name: 'public-cache', file: 'ops/ro-stack/gacha-media.mjs',
    edits: [["'Cache-Control': 'private, no-cache'", "'Cache-Control': 'public, no-cache'"]]},
  {name: 'hash-every-request', file: 'ops/ro-stack/dashboard/service-entry-media-http.mjs',
    edits: [['if (etag !== `"${digest}"`) privateMediaStats.hashes += 1;', 'privateMediaStats.hashes += 1;']]},
  {name: 'fixed-etag', file: 'ops/ro-stack/dashboard/service-entry-media-http.mjs',
    edits: [['privateEtags.set(key, `"${digest}"`);\n  return {etag: `"${digest}"`, bytes};',
      'privateEtags.set(key, `"${digest}"`);\n  return {etag: \'"fixed"\', bytes};']]},
];
for (const item of cases) {
  test(item.name + ' is killed', {timeout: 60_000}, () => {
    const urls = Object.fromEntries(SUBJECTS.map(file => [file, new URL('../' + file, import.meta.url).href]));
    const hook = `import {registerHooks} from 'node:module';
      registerHooks({load(url, context, next) {
        const loaded = next(url, context);
        const file = ${JSON.stringify(item.file)};
        if (url.split('?')[0] !== ${JSON.stringify(urls)}[file]) return loaded;
        let source = String(loaded.source);
        for (const [from, to] of ${JSON.stringify(item.edits)}) {
          if (source.split(from).length !== 2) throw Error('mutation anchor drift');
          source = source.replace(from, () => to);
        }
        console.log('MUTANT_APPLIED ${item.name}');
        return {...loaded, source};
      }});`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024', '--import',
      'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-timeout=30000',
      fileURLToPath(new URL('./test-private-media-etag.mjs', import.meta.url))],
    {encoding: 'utf8', timeout: 55_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024,
      env: {...process.env, NODE_TEST_CONTEXT: undefined}});
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, output);
    assert.match(output, new RegExp('MUTANT_APPLIED ' + item.name));
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|mutation anchor drift|testTimeoutFailure|cancelledByParent/);
    assert.equal(child.status, 1, 'mutant survived\n' + output);
    assert.match(output, /AssertionError/);
    assert.match(output, /(?:skipped 0|# skipped 0)/);
    console.log('KILLED ' + item.name + ' exit=' + child.status);
  });
}
