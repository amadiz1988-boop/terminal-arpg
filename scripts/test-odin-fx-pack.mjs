import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeStr } from './lib/odin-fx-codecs.mjs';

// STR v0x94, one texture and one 124-byte key (Loaders/Str.js).
export function strFixture() {
  const b = Buffer.alloc(36 + 4 + 128 + 4 + 124);
  b.write('STRM'); b.writeUInt32LE(0x94, 4); b.writeUInt32LE(60, 8);
  b.writeUInt32LE(30, 12); b.writeUInt32LE(1, 16);
  b.writeInt32LE(1, 36); b.write('test.tga', 40); b.writeInt32LE(1, 168);
  b.writeInt32LE(7, 172); b.writeUInt32LE(1, 176);
  b.writeFloatLE(1024, 264); b.writeFloatLE(255, 268);
  b.writeFloatLE(128, 272); b.writeFloatLE(64, 276); b.writeFloatLE(255, 280);
  b.writeUInt32LE(5, 284); b.writeUInt32LE(6, 288); b.writeUInt32LE(9, 292);
  return b;
}

test('STR preserves RBL timing, quad, color and per-key blend factors', () => {
  const str = decodeStr(strFixture(), 'fire/');
  assert.equal(str.fps, 60); assert.equal(str.maxKey, 30);
  assert.deepEqual(str.layers[0].texname, ['data/texture/effect/fire/test.tga']);
  const key = str.layers[0].animations[0];
  assert.equal(key.frame, 7); assert.equal(key.angle, 360);
  assert.deepEqual(key.color, [1, Math.fround(128 / 255), Math.fround(64 / 255), 1]);
  assert.equal(key.srcalpha, 5); assert.equal(key.destalpha, 6); assert.equal(key.mtpreset, 9);
  assert.equal(key.uv.length, 8); assert.equal(key.xy.length, 8);
  assert.throws(() => decodeStr(Buffer.from('NOPE')), /STR/);
});
