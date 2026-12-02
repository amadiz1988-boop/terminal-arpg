// In-memory registerHooks mutations reach the real Dashboard child, never product files.
import {expect, it} from 'vitest';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const mutations = [
  ['missing br encoding', "...(selected === 'br' ? { 'content-encoding': 'br' } : {}),", ''],
  ['missing representation length', "'content-length': content.length,", ''],
  ['missing Vary', "\n      vary: 'Accept-Encoding',", "\n      vary: 'X-Wrong-Header',"],
  ['mutable caching', "'cache-control': 'public, max-age=31536000, immutable',", "'cache-control': 'public, max-age=3600',"],
  ['identity keeps compressed bytes', "selected === 'br' ? stored : await decompress(stored, { maxOutputLength })", 'stored'],
  ['HEAD chooses a different representation', "representation(request.headers['accept-encoding'])", "request.method === 'HEAD' ? 'br' : representation(request.headers['accept-encoding'])"],
  ['quality ignored', "const br = qualities.get('br') ?? qualities.get('*') ?? 0;", 'const br = 1;'],
  ['raw traversal alias allowed', 'rawPath !== pathname', 'false'],
  ['unreviewed names allowed', '!isAppearanceStaticPath(pathname)', 'false'],
  ['POST reads files', "!['GET', 'HEAD'].includes(request.method)", 'false'],
  ['encoded read caps lifted', "const encodedMax = pathname.includes('/obj/') ? 524288 : /\\/shard\\/(?:weapon|shield)-/.test(pathname) ? 32768 : pathname.includes('/shard/') ? 8192 : 16384;", 'const encodedMax = 1048576;'],
  ['index decompression cap lifted', "pathname.includes('/obj/') ? 64 * 1024 * 1024 : 4 * 1024 * 1024", '64 * 1024 * 1024'],
  ['outer compression re-enabled', 'if (isAppearanceStaticPath(path)) return false;', '', 'http-compression.mjs'],
];

function run(hook = '') {
  return spawnSync(process.execPath, ['--max-old-space-size=1024',
    'node_modules/vitest/vitest.mjs', 'run', 'tests/ops/appearance-static.test.ts', '--reporter=verbose'], {
    env: {...process.env, NODE_OPTIONS: [process.env.NODE_OPTIONS ?? '',
      ...(hook ? ['--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64')] : [])].join(' ')},
    cwd: root, encoding: 'utf8', timeout: 90_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true,
  });
}

it('kills HTTP representation and boundary mutations without load errors or timeout kills', () => {
  const baseline = run();
  expect(baseline.error).toBeUndefined();
  expect(baseline.status, baseline.stdout + baseline.stderr).toBe(0);
  for (const [name, from, to, target = 'dashboard/appearance-static.mjs'] of mutations) {
    const source = readFileSync(new URL('../../ops/ro-stack/' + target, import.meta.url), 'utf8');
    expect(source.split(from), `${name}: unique anchor`).toHaveLength(2);
    const hook = `import {registerHooks} from 'node:module';
registerHooks({load(url, context, next) {
  const result = next(url, context);
  if (!url.endsWith(${JSON.stringify('/' + target)})) return result;
  const source = String(result.source), from = ${JSON.stringify(from)};
  if (source.split(from).length !== 2) throw Error('mutation anchor drift');
  return {...result, source: source.replace(from, () => ${JSON.stringify(to)})};
}});`;
    const child = run(hook), output = child.stdout + child.stderr;
    expect(child.error, name).toBeUndefined();
    expect(child.signal, name).toBeNull();
    expect(output, name).not.toMatch(/SyntaxError|ReferenceError|TypeError:|mutation anchor drift|timed out|TimeoutError/);
    expect(child.status, `${name}\n${output}`).toBe(1);
    expect(output, name).toContain('AssertionError');
    console.log('KILLED appearance HTTP:', name);
  }
  console.log(`APPEARANCE_HTTP_MUTATIONS total=${mutations.length} killed=${mutations.length} survived=0`);
}, 180_000);
