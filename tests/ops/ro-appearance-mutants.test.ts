import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const base = fileURLToPath(new URL('../../scripts/lib/', import.meta.url));
const seeds = [
  ['schema', 'pack', "schema: 'ro-appearance-root-v1'", "schema: 'ro-appearance-root-v2'"],
  ['pass missing', 'pack', "entry.pass = Object.fromEntries(pack.groups.map(g => [g, asset.pass?.[g] ?? 'BBBFFFBB']));", 'entry.pass = undefined;'],
  ['pass reverse', 'pack', "asset.pass?.[g] ?? 'BBBFFFBB'", "asset.pass?.[g] ?? 'FFFBBBFF'"],
  ['enc/dec swap', 'pack', 'enc: info.enc, dec: pack.dec', 'enc: pack.dec, dec: info.enc'],
  ['h16 mismatch', 'pack', 'obj/${sha256(pack.bytes).slice(0, 16)}.rap', 'obj/0000000000000000.rap'],
  ['marker s shift', 'pack', 'if (marker >= 0) result.s = frame.layers.slice(0, marker).filter(layer => layer.spriteIndex >= 0).length;', 'if (marker >= 0) result.s = frame.layers.slice(0, marker).filter(layer => layer.spriteIndex >= 0).length + 1;'],
  ['anchor shift', 'pack', '[frame.anchors[0].offsetX, frame.anchors[0].offsetY]', '[frame.anchors[0].offsetX + 1, frame.anchors[0].offsetY]'],
  ['interval rounded', 'pack', 'return { iv, f: action.frames.map(frame => {', 'return { iv: Math.round(iv), f: action.frames.map(frame => {'],
  ['limits below sample', 'pack', 'shards: pointers, limits: LIMITS', 'shards: pointers, limits: { ...LIMITS, objDecMax: 1 }'],
  ['shared SPR first', 'pack', "return jobSpr ? { bytes: jobSpr, spr: 'job' } : sharedSpr ? { bytes: sharedSpr, spr: 'shared' } : null;", "return sharedSpr ? { bytes: sharedSpr, spr: 'shared' } : jobSpr ? { bytes: jobSpr, spr: 'job' } : null;"],
  ['dedicated exists but missing', 'pack', "return jobSpr ? { bytes: jobSpr, spr: 'job' }", 'return jobSpr ? null'],
  ['shared fallback removed', 'pack', "sharedSpr ? { bytes: sharedSpr, spr: 'shared' } : null", 'sharedSpr ? null : null'],
  ['palette identity collapsed', 'pack', 'parts.push(palette ?? raw.palette);', 'parts.push(raw.palette);'],
  ['color accounting collapsed', 'consumer', 'decodedBytes += object.dec;', 'decodedBytes = Math.max(decodedBytes, object.dec);'],
  ['objDecMax above approved 8MiB', 'pack', 'objDecMax: 8388608', 'objDecMax: 16777216'],
  ['64KiB first paint guard removed', 'consumer', 'firstPaintBytes <= FIRST_PAINT_MAX', 'true', 'invalid'],
  ['8KiB shard guard removed', 'consumer', "stored(store, rel, ['weapon', 'shield'].includes(descriptor.kind) ? SPRITE_SHARD_MAX : SHARD_MAX, INDEX_OUTPUT_MAX)", 'stored(store, rel, INDEX_OUTPUT_MAX, INDEX_OUTPUT_MAX)', 'invalid'],
  ['object dependency allowed', 'consumer', "keys(meta, ['v', 'groups'], [], 'pack meta');", "keys(meta, ['v', 'groups'], ['dependencies'], 'pack meta');", 'invalid'],
  ['hash check removed', 'consumer', "check(pathKind(rel, kind) === hash(bytes).slice(0, 16), `hash mismatch ${rel}`);", "check(true, `hash mismatch ${rel}`);", 'invalid'],
] as const;

describe('ASSET-CONTRACT §4 in-memory code mutations', () => {
  for (const [label, file, from, to, corpus] of seeds) it(`kills ${label}`, () => {
    const hook = `import {registerHooks} from 'node:module';
registerHooks({load(url,context,next){const r=next(url,context);if(!url.endsWith('/ro-appearance-${file}.mjs'))return r;
const s=String(r.source).replaceAll('\\r\\n','\\n'),from=${JSON.stringify(from)};
if(s.split(from).length!==2)throw Error('MUTATION_ANCHOR_INVALID');console.error('MUTATION_APPLIED');
return {...r,source:s.replace(from,()=>${JSON.stringify(to)})};}});`;
    const probe = base + (corpus === 'invalid' ? 'ro-appearance-invalid-cases.mjs' : 'ro-appearance-contract-case.mjs');
    const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', `data:text/javascript,${encodeURIComponent(hook)}`, probe], { encoding: 'utf8', timeout: 60000 });
    expect(result.error).toBeUndefined();
    expect(result.stderr).toContain('MUTATION_APPLIED');
    expect(result.stderr).not.toContain('MUTATION_ANCHOR_INVALID');
    expect(result.stderr).not.toContain('SyntaxError');
    expect(result.stderr).not.toContain('ERR_MODULE_NOT_FOUND');
    expect(result.status, label).not.toBe(0);
  }, 65000);
  it('baseline malformed/budget corpus rejects every invalid case', () => {
    const result = spawnSync(process.execPath, ['--max-old-space-size=512', base + 'ro-appearance-invalid-cases.mjs'], { encoding: 'utf8', timeout: 60000 });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout).rejected).toBe(27);
  }, 65000);
});
