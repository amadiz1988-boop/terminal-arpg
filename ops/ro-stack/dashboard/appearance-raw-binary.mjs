import { rawCheck as check, RAW_DECODED_LIMITS } from './appearance-raw-schema.mjs';

// RBL Loaders/Action.js:69-163 and Sprite.js:49-168,357-415. Keep originals
// indexed until a selected ACT layer needs them; never expand the whole SPR.
// Fixed upstream b6ee6af5: src/Renderer/Entity/EntityAction.js; ACT index = action * 8.
// stand 0: :161 IDLE = 0; walk 8: :162 WALK = 1; sit 16: :163 SIT = 2.
// PICKUP 24: :164 PICKUP = 3; attack 32: :165 READYFIGHT = 4, NOT an attack.
// ATTACK1 40: :166 ATTACK1 = 5.
// HURT 48: :167 HURT = 6.
// FREEZE 56: :168 FREEZE = 7.
// DIE 64: :169 DIE = 8.
// FREEZE2 72: :170 FREEZE2 = 9.
// ATTACK2 80: :171 ATTACK2 = 10.
// ATTACK3 88: :172 ATTACK3 = 11.
// SKILL 96: :173 SKILL = 12.
export const RAW_ACTIONS = Object.freeze({ stand:0, walk:8, sit:16, PICKUP:24, attack:32,
  ATTACK1:40, HURT:48, FREEZE:56, DIE:64, FREEZE2:72, ATTACK2:80, ATTACK3:88, SKILL:96 });
// An action record is at least its u32 frame count (RBL Loaders/Action.js readAnimations).
const RAW_ACT_ACTION_BYTES = 4;
/** SPR frame a layer draws, or -1 when it draws nothing. RBL EntityRender.js renderLayer
 * returns for index<0 and for an absent frame instead of failing the whole sprite. */
export function rawLayerFrame(spr, index, type) {
  if (index < 0) return -1;
  // RBL EntityRender:1077-1092: no indexed frames also means RGBA;
  // only explicit type 1 adds the indexed offset. Check the actual frame list.
  const i = index + (type === 1 ? spr.indexedCount : 0), limit = spr.frames.length;
  return i<limit?i:-1;
}
function cursor(bytes, type) {
  check(bytes instanceof Uint8Array && bytes.length <= RAW_DECODED_LIMITS[type], 'binary size');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let pos = 0;
  const take = n => { check(Number.isSafeInteger(n) && n >= 0 && pos + n <= bytes.length, 'binary boundary'); const start = pos; pos += n; return start; };
  return { bytes, take, get pos() { return pos; }, u8:() => view.getUint8(take(1)), u16:() => view.getUint16(take(2),true),
    u32:() => view.getUint32(take(4),true), i32:() => view.getInt32(take(4),true), f32:() => view.getFloat32(take(4),true) };
}
export function inspectRawSpr(bytes) {
  const c = cursor(bytes,'spr'); check(c.u8() === 83 && c.u8() === 80, 'SPR magic');
  const minor = c.u8(), major = c.u8(), version = major * 10 + minor;
  check([11,20,21].includes(version), 'SPR version');
  const indexedCount = c.u16(), rgbaCount = version > 11 ? c.u16() : 0;
  check(indexedCount + rgbaCount <= 2048, 'SPR frame count');
  const frames = [], end = indexedCount ? bytes.length - 1024 : bytes.length; check(end >= c.pos, 'SPR palette boundary');
  for (let i = 0; i < indexedCount + rgbaCount; i++) {
    const width = c.u16(), height = c.u16(), indexed = i < indexedCount;
    check(width <= 1024 && height <= 1024, 'SPR dimensions');
    const count = width * height, rle = indexed && version >= 21, size = rle ? c.u16() : count * (indexed ? 1 : 4), offset = c.take(size);
    check(c.pos <= end, 'SPR frame boundary');
    if (rle) {
      let pixels = 0;
      for (let p = offset; p < offset + size;) {
        const value = bytes[p++]; let run = 1;
        if (value === 0) { check(p < offset + size, 'SPR truncated RLE'); const n = bytes[p++]; run = n === 0 ? 2 : n; }
        pixels += run; check(pixels <= count, 'SPR RLE overflow');
      }
      check(pixels === count, 'SPR RLE underflow');
    }
    frames.push({ width, height, indexed, rle, offset, size });
  }
  check(indexedCount ? c.pos === end : bytes.length-c.pos <= 1024, 'SPR trailing bytes');
  return { bytes, indexedCount, frames, palette:indexedCount ? bytes.subarray(end) : null };
}
export function inspectRawAct(bytes, spr) {
  const c = cursor(bytes,'act'); check(c.u8() === 65 && c.u8() === 67, 'ACT magic');
  const minor = c.u8(), major = c.u8(), version = major * 10 + minor;
  check([11,20,21,22,23,24,25].includes(version), 'ACT version');
  // RBL Loaders/Action.js readActions has no action ceiling, only the bytes it can read.
  const count = c.u16(); check(count>0&&count*RAW_ACT_ACTION_BYTES<=bytes.length-c.pos-10, 'ACT action count'); c.take(10);
  const actions = []; let total = 0, skipped = 0;
  for (let a = 0; a < count; a++) {
    const n = c.u32(); total += n; check(total <= 8192, 'ACT frame count'); const frames = [];
    for (let f = 0; f < n; f++) {
      c.take(32); const layerCount = c.u32(); check(layerCount <= 64, 'ACT layer count'); const layers = [];
      for (let l = 0; l < layerCount; l++) {
        const x = c.i32(), y = c.i32(), index = c.i32(), mirror = c.i32();
        const color = version >= 20 ? [c.u8(),c.u8(),c.u8(),c.u8()] : [255,255,255,255];
        const scaleX = version >= 20 ? c.f32() : 1, scaleY = version >= 24 ? c.f32() : scaleX;
        const rotation = version >= 20 ? c.i32() : 0, type = version >= 20 ? c.i32() : 0;
        if (version >= 25) { c.i32(); c.i32(); }
        check([0,1].includes(mirror) && [0,1].includes(type) && [scaleX,scaleY].every(v => Number.isFinite(v) && Math.abs(v) <= 64), 'ACT transform');
        check(Math.abs(x) <= 32768 && Math.abs(y) <= 32768, 'ACT position');
        if(index!==-1&&rawLayerFrame(spr,index,type)<0)skipped++;
        layers.push([index,type,x,y,mirror,scaleX,scaleY,rotation,color]);
      }
      if (version >= 20) c.i32();
      const anchors = version >= 23 ? c.i32() : 0; check(anchors >= 0 && anchors <= 64, 'ACT anchor count'); let anchor = null;
      for (let p = 0; p < anchors; p++) { c.take(4); const x = c.i32(), y = c.i32(); c.take(4); if (p === 0) anchor = [x,y]; }
      frames.push({ l:layers, a:anchor });
    }
    actions.push({ frames, interval:150 });
  }
  if (version >= 21) { const sounds = c.i32(); check(sounds >= 0 && sounds <= 4096, 'ACT sound count'); c.take(sounds * 40); }
  if (version >= 22) for (const action of actions) { const interval = c.f32() * 25; check(Number.isFinite(interval) && interval > 0, 'ACT interval'); action.interval = interval; }
  check(c.pos === bytes.length, 'ACT trailing bytes'); return { actions, skippedLayers:skipped };
}
export function convertRawFrame(spr, index, palette = spr.palette) {
  const frame = spr.frames[index]; check(frame, 'missing SPR frame'); if(frame.indexed) check(palette?.length === 1024, 'PAL size');
  const { width, height, offset, size, indexed, rle } = frame, rgba = new Uint8ClampedArray(width * height * 4);
  const pixel = (i, value) => {
    const p = i * 4, q = value * 4;
    rgba[p] = palette[q]; rgba[p+1] = palette[q+1]; rgba[p+2] = palette[q+2];
    rgba[p+3] = value && !(palette[q] === 255 && palette[q+1] === 0 && palette[q+2] === 255) ? 255 : 0;
  };
  if (indexed) {
    if (rle) { let i = 0; for (let p = offset; p < offset + size;) { const value = spr.bytes[p++]; const run = value === 0 ? spr.bytes[p++] : 1; for (let n = 0; n < (run || 2); n++) pixel(i++,value); } }
    else for (let i = 0; i < width * height; i++) pixel(i,spr.bytes[offset+i]);
  } else for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const s = offset + ((height-y-1)*width+x)*4, p = (y*width+x)*4;
    if (spr.bytes[s]) { rgba[p]=spr.bytes[s+3];rgba[p+1]=spr.bytes[s+2];rgba[p+2]=spr.bytes[s+1];rgba[p+3]=spr.bytes[s]; }
  }
  return { width, height, rgba };
}
