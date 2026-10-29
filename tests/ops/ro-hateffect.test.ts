import { it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { modes } from './fixtures/ro-hateffect-case.mjs';

// Original fixtures only (tests/ops/fixtures/ro-hateffect-case.mjs); real client bytes are compared offline (see docs/ro-hateffect-pack.md).
it('STR parse matches the declared file values and RFX1 round-trips bit-exactly', () => modes.str(), 60000);
it('texture decode: BMP threshold key, TGA exact-magenta key, origins, RLE, power-of-two account', () => modes.texture(), 60000);
it('producer -> store -> reference consumer: directory resolution, priority, TW-first/KR-fill, dedupe, deferral, determinism', () => modes.build(), 120000);
it('consumer rejects every tampered generation (schema, limits, assetSet, accounting, hash chain, dependencies, texture list)', () => modes.consumer(), 120000);
it('writer hard limit: texture <= 512 KiB accepted, larger refused before any write', () => modes.writer(), 60000);
it('RTX1 q11: a compressible texture that is >512 KiB at q5 is stored; a build keeps its STR instead of deferring it', () => modes.buildq11(), 120000);
it('only RTX1 gets q11: other object types keep the q5 representation', () => modes.q5others(), 60000);
it('shard cap: more entries than fit 8 KiB stops the build and publishes no shard/root', () => modes.caps(), 120000);

type Mutant = [label: string, file: string, from: string, to: string, mode: string];
const mutants: Mutant[] = [
  // key rule thresholds (Utils/Texture.js removeMagenta)
  ['key threshold r>230 -> >=', 'texture', 'rgba[i] > 230 && rgba[i + 1] < 20 && rgba[i + 2] > 230', 'rgba[i] >= 230 && rgba[i + 1] < 20 && rgba[i + 2] > 230', 'texture'],
  ['key threshold g<20 -> <=', 'texture', 'rgba[i] > 230 && rgba[i + 1] < 20 && rgba[i + 2] > 230', 'rgba[i] > 230 && rgba[i + 1] <= 20 && rgba[i + 2] > 230', 'texture'],
  ['key threshold b>230 -> >=', 'texture', 'rgba[i] > 230 && rgba[i + 1] < 20 && rgba[i + 2] > 230', 'rgba[i] > 230 && rgba[i + 1] < 20 && rgba[i + 2] >= 230', 'texture'],
  ['no BMP key', 'texture', 'rgba[i] > 230 && rgba[i + 1] < 20 && rgba[i + 2] > 230', 'false', 'texture'],
  ['TGA exact magenta not keyed', 'texture', 'if (red === 255 && green === 0 && blue === 255) continue;', 'if (false) continue;', 'texture'],
  ['TGA keyed with BMP threshold', 'texture', 'if (red === 255 && green === 0 && blue === 255) continue;', 'if (red > 230 && green < 20 && blue > 230) continue;', 'texture'],
  ['TGA 24-bit keyed', 'texture', "if (depth === 24) { rgba[o] = red;", "if (depth === 24) { if (red === 255 && green === 0 && blue === 255) continue; rgba[o] = red;", 'texture'],
  ['BMP rows flipped', 'texture', 'rawHeight > 0 ? height - 1 - y : y', 'rawHeight > 0 ? y : height - 1 - y', 'texture'],
  ['TGA origin ignored', 'texture', 'top = origin === 2 || origin === 3', 'top = false', 'texture'],
  ['power of two rounds down', 'texture', 'Math.ceil(Math.log(num) / Math.log(2))', 'Math.floor(Math.log(num) / Math.log(2))', 'texture'],
  ['dimension limit raised', 'texture', 'dimMax: 1024', 'dimMax: 4096', 'texture'],
  // STR arithmetic and layout
  ['angle divisor', 'str', 'rawAngle / (1024 / 360)', 'rawAngle / (1024 / 359)', 'str'],
  ['color divisor', 'str', 'rawColor.map(c => c / 255.0)', 'rawColor.map(c => c / 256.0)', 'str'],
  ['skipped header bytes', 'str', 'need(16); o += 16;', 'need(16); o += 12;', 'str'],
  ['last key', 'str', 'lastKey = Math.max(lastKey, a.frame);', 'lastKey = a.frame;', 'str'],
  ['negative zero lost', 'str', "Object.is(v, -0) ? '-0'", "false ? '-0'", 'str'],
  ['infinite delay lost', 'str', 'delay: r[22] ?? Infinity,', 'delay: r[22] ?? 0,', 'str'],
  ['RFX1 reader accepts extra fields', 'str', 'Object.keys(meta).length === RFX_KEYS.length &&', 'true &&', 'str'],
  // object -> object dependency, producer side
  ['RFX1 carries dependencies', 'str', '{"v":1,"fps"', '{"v":1,"dependencies":[],"fps"', 'build'],
  // texture directory = the STR's own directory (flat data\texture\effect\ only must be red)
  ['flat texture directory', 'pack', 'path = STR_ROOT + dir + clientRelative(name);', 'path = STR_ROOT + clientRelative(name);', 'build'],
  // limits and accounting
  ['oversize preflight skipped', 'pack', 'if (t.enc > HATFX_LIMITS.rtxEncMax || t.dec > HATFX_LIMITS.objDecMax)', 'if (false)', 'build'],
  ['pow2 account dropped', 'pack', 'dec: accountedBytes(image.width, image.height)', 'dec: image.width * image.height * 4', 'build'],
  ['shard cap raised', 'pack', 'shardEncMax: 8192', 'shardEncMax: 1048576', 'caps'],
  ['shard cap unchecked', 'pack', "check(encodeStored(shardBytes).length <= HATFX_LIMITS.shardEncMax, 'CAP_EXCEEDED shard');", '', 'caps'],
  ['texture hard limit raised', 'appearance-pack', "if (isRtx(bytes)) return 524288;", "if (isRtx(bytes)) return 1048576;", 'writer'],
  ['texture hard limit lowered', 'appearance-pack', "if (isRtx(bytes)) return 524288;", "if (isRtx(bytes)) return 262144;", 'writer'],
  // RTX1 compression quality: the 512 KiB limit is unchanged, q11 is what lets a large compressible texture fit under it
  ['RTX1 back to q5', 'appearance-pack', 'isRtx(bytes) ? 11 : 5', 'isRtx(bytes) ? 5 : 5', 'writer'],
  ['RTX1 back to q5 (build defers the STR)', 'appearance-pack', 'isRtx(bytes) ? 11 : 5', 'isRtx(bytes) ? 5 : 5', 'buildq11'],
  ['non-RTX1 objects raised to q11', 'appearance-pack', 'isRtx(bytes) ? 11 : 5', 'isRtx(bytes) ? 11 : 11', 'q5others'],
  // source order
  ['archive priority reversed', 'source', 'a.priority - b.priority || a.variant - b.variant', 'b.priority - a.priority || a.variant - b.variant', 'build'],
  ['KR before TW', 'source', 'for (const source of sources) {', 'for (const source of [...sources].reverse()) {', 'build'],
  ['KR table overrides TW', 'tables', 'if (!entries.has(id)) entries.set(id, {', 'if (true) entries.set(id, {', 'build'],
  ['numeric effect guessed', 'pack', 'if (!effect) { unsupported.push(', 'if (false) { unsupported.push(', 'build'],
  // consumer
  ['consumer ignores limits', 'consumer', "check(root.limits[k] === v, `limits.${k} mismatch`)", 'check(true, `limits.${k} mismatch`)', 'consumer'],
  ['consumer ignores assetSet', 'consumer', "check(root.assetSet === hash([...all].sort().join('\\n')), 'assetSet mismatch');", 'check(true, "assetSet mismatch");', 'consumer'],
  ['consumer ignores enc', 'consumer', "check(file.encodedLength === r.enc, 'object enc does not match actual Brotli bytes');", 'check(true, "x");', 'consumer'],
  ['consumer ignores dec', 'consumer', "check(dec === r.dec, 'object dec does not match actual size');", 'check(true, "x");', 'consumer'],
  ['consumer ignores hash', 'consumer', 'check(relHash(r.rel, OBJ_RE[r.kind]) === hash(file.bytes).slice(0, 16), `hash mismatch ${r.rel}`);', 'check(true, "x");', 'consumer'],
  ['consumer ignores texture list', 'consumer', "check(meta.textures.length === tex.length, `entry ${id}: texture list does not match the animation`);", 'check(true, "x");', 'consumer'],
  ['consumer ignores entry fields', 'consumer', "check(required.every(k => own(value, k)) && Object.keys(value).every(k => required.includes(k)), `${label} fields (dependencies are not allowed)`);", 'check(true, "x");', 'consumer'],
];
const files: Record<string, string> = {
  texture: 'ro-hateffect-texture.mjs', str: 'ro-hateffect-str.mjs', pack: 'ro-hateffect-pack.mjs', source: 'ro-hateffect-source.mjs',
  tables: 'ro-hateffect-tables.mjs', consumer: 'ro-hateffect-consumer.mjs', 'appearance-pack': 'ro-appearance-pack.mjs',
};
for (const [label, file, from, to, mode] of mutants) it(`mutant killed: ${label}`, () => {
  const hook = `import {registerHooks} from 'node:module';registerHooks({load(url,c,next){const r=next(url,c);if(!url.endsWith('/${files[file]}'))return r;let s=String(r.source).replaceAll('\\r\\n','\\n');const f=${JSON.stringify(from)};if(s.split(f).length!==2)throw Error('MUTATION_ANCHOR_INVALID');s=s.replace(f,()=>${JSON.stringify(to)});console.error('MUTATION_APPLIED');return {...r,source:s};}});`;
  const probe = fileURLToPath(new URL('./fixtures/ro-hateffect-case.mjs', import.meta.url));
  const r = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', `data:text/javascript,${encodeURIComponent(hook)}`, probe, mode], { encoding: 'utf8', timeout: 150000 });
  expect(r.error).toBeUndefined(); expect(r.signal).toBeNull();
  expect(r.stderr).toContain('MUTATION_APPLIED');
  expect(r.stderr).not.toMatch(/MUTATION_ANCHOR_INVALID|SyntaxError|ERR_MODULE_NOT_FOUND|ReferenceError/);
  expect(r.status, label).not.toBe(0);
}, 160000);
