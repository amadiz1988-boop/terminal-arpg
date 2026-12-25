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
const FIXED = 'const etag = `"${entry.sha256}"`;';
const FIXED_TO = 'const etag = \'"fixed"\';';
const cases = [
  {name: '304-before-auth', file: 'ops/ro-stack/auction-media.mjs',
    edits: [['export async function handleAuctionAssetRequest(request, response, account, relative, root = process.env.G8L_AUCTION_ASSET_ROOT) {\n  if (!account) throw Object.assign(new Error(\'login_required\'), { status: 401 });\n  return serveAuctionMedia(request, response, relative, root);\n}',
      'export async function handleAuctionAssetRequest(request, response, account, relative, root = process.env.G8L_AUCTION_ASSET_ROOT) {\n  return serveAuctionMedia(request, response, relative, root);\n}']]},
  {name: 'public-cache', file: 'ops/ro-stack/gacha-media.mjs', edits: [["'Cache-Control': 'private, no-cache'", "'Cache-Control': 'public, no-cache'"]]}, // both routes take their header from here
  {name: 'public-immutable', file: 'ops/ro-stack/gacha-media.mjs', edits: [["'private, max-age=31536000, immutable'", "'public, max-age=31536000, immutable'"]]},
  {name: 'any-version-immutable', file: 'ops/ro-stack/gacha-media.mjs', edits: [['ok && hash && entry.sha256.startsWith(hash)', 'ok && hash']]},
  {name: 'never-immutable', file: 'ops/ro-stack/gacha-media.mjs', edits: [['ok && hash && entry.sha256.startsWith(hash)', 'false']]},
  {name: 'version-prefix-only', file: 'ops/ro-stack/gacha-media.mjs', edits: [['([0-9a-f]{12,16})(?:&|$)', '([0-9a-f]{12,16})']]},
  {name: 'short-version', file: 'ops/ro-stack/gacha-media.mjs', edits: [['([0-9a-f]{12,16})(?:&|$)', '([0-9a-f]{1,16})(?:&|$)']]},
  {name: 'hash-name-not-read', file: 'ops/ro-stack/gacha-media.mjs', edits: [['v ?? /', 'v ?? null ?? /x/.exec("")?.[1] ?? /never/.exec(entry.path)?.[1] ?? !/']]},
  {name: 'confirmation-missing', file: 'ops/ro-stack/gacha-media.mjs', edits: [["...(v ? { 'X-Asset-V': v } : {})", '']]},
  {name: 'gacha-416-immutable', file: 'ops/ro-stack/gacha-media.mjs', edits: [['privateCacheHeaders(request, entry, range)', 'privateCacheHeaders(request, entry, true)']]},
  {name: 'auction-416-immutable', file: 'ops/ro-stack/auction-media.mjs', edits: [['privateCacheHeaders(request, entry, range)', 'privateCacheHeaders(request, entry, true)']]},
  {name: 'fixed-etag-gacha', file: 'ops/ro-stack/gacha-media.mjs', edits: [[FIXED, FIXED_TO]]},
  {name: 'fixed-etag-auction', file: 'ops/ro-stack/auction-media.mjs', edits: [[FIXED, FIXED_TO]]},
  {name: 'auction-always-rehash', file: 'ops/ro-stack/auction-media.mjs', edits: [['if (!known || known.key !== statKey(st)', 'if (true || !known || known.key !== statKey(st)']]},
  {name: 'auction-stat-ignores-mtime', file: 'ops/ro-stack/auction-media.mjs', edits: [['[st.size, st.mtimeMs, st.ctimeMs, st.ino]', '[st.size, st.ino]']]},
  {name: 'auction-rehash-accepts-drift', file: 'ops/ro-stack/auction-media.mjs', edits: [['await hashHandle(handle, st.size) !== entry.sha256', '(await hashHandle(handle, st.size), false)']]},
  {name: 'auction-cache-ignores-record', file: 'ops/ro-stack/auction-media.mjs', edits: [['known.sha256 !== entry.sha256 || ', '']]},
];
for (const item of cases) {
  test(item.name + ' is killed', {timeout: 60_000}, () => {
    const urls = Object.fromEntries(SUBJECTS.map(file => [file, new URL('../' + file, import.meta.url).href]));
    const targets = item.files ?? [item.file];
    const hook = `import {registerHooks} from 'node:module';
      registerHooks({load(url, context, next) {
        const loaded = next(url, context);
        const targets = ${JSON.stringify(targets)};
        const urls = ${JSON.stringify(urls)};
        if (!targets.some(file => url.split('?')[0] === urls[file])) return loaded;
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
