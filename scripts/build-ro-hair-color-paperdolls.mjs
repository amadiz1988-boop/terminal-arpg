#!/usr/bin/env node
// G8L-108 character-create hair colour paperdolls. Renders the Novice body with each
// original hair sprite (1..42, male/female) under each original hair palette (0..8)
// from files extracted out of the authorised local client GRF. Licensed outputs stay in
// the private public/ro tree; nothing here is committed except this generator.
// Usage: node scripts/build-ro-hair-color-paperdolls.mjs --source <extracted dir> --output <dir> [--write] [--generation-manifest <file outside output>]
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { decodeAct, decodeSpr } from './lib/ro-client-image.mjs';
import { composeLayers, encodePng } from './lib/ro-act-compose.mjs';

export const HAIR_STYLES = 42, HAIR_COLORS = 9, SEXES = ['male', 'female'];
export const CANVAS = Object.freeze({ width: 64, height: 112, originX: 32, originY: 104 });
const sha = b => createHash('sha256').update(b).digest('hex');

// Hair colour 0 is the sprite's own palette: like the RO client (and roBrowser), no .pal is
// loaded for colour 0. Colours 1..8 load data\\palette\\머리\\머리<style>_<sex>_<colour>.pal.
export function withPalette(sprBytes, palBytes) {
  if (!palBytes) return Buffer.from(sprBytes);
  if (palBytes.length !== 1024) throw new Error('PAL_SIZE');
  const out = Buffer.from(sprBytes);
  palBytes.copy(out, out.length - 1024);
  return out;
}
const standFront = act => act.actions[0].frames[0];
export function renderPaperdoll(body, hair) {
  const canvas = Buffer.alloc(CANVAS.width * CANVAS.height * 4);
  const bf = standFront(body.act), hf = standFront(hair.act);
  const ba = bf.anchors[0] ?? { offsetX: 0, offsetY: 0 }, ha = hf.anchors[0] ?? { offsetX: 0, offsetY: 0 };
  composeLayers(body.spr, bf.layers, canvas, CANVAS.width, CANVAS.height, CANVAS.originX, CANVAS.originY);
  composeLayers(hair.spr, hf.layers, canvas, CANVAS.width, CANVAS.height, CANVAS.originX, CANVAS.originY,
    ba.offsetX - ha.offsetX, ba.offsetY - ha.offsetY);
  return encodePng(CANVAS.width, CANVAS.height, canvas);
}
// Representative swatch: hair pixels are the ones whose colour changes between palettes; the
// swatch is the most frequent mid-tone among them in the given colour.
const standFrames = hair => standFront(hair.act).layers.filter(l => l.spriteIndex >= 0).map(l => hair.spr.frames[l.spriteIndex]).filter(Boolean);
export function hairSwatches(variants) {
  const frames = variants.map(standFrames);
  return frames.map(set => {
    const counts = new Map();
    set.forEach((frame, f) => {
      for (let i = 0; i < frame.rgba.length; i += 4) {
        if (frame.rgba[i + 3] < 255) continue;
        if (!frames.some(other => other[f].rgba.readUInt32LE(i) !== frame.rgba.readUInt32LE(i))) continue;
        const [r, g, b] = frame.rgba.subarray(i, i + 3);
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum < 50 || lum > 240) continue;
        const key = (r << 16) | (g << 8) | b;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    });
    let best = 0, max = -1;
    for (const [key, n] of counts) if (n > max) { max = n; best = key; }
    return '#' + best.toString(16).padStart(6, '0');
  });
}
export const outputName = (sex, style, color) => 'novice-' + sex + '-hair-' + style + '-c' + color + '.png';

if (import.meta.url === 'file:///' + resolve(process.argv[1]).replace(/\\/g, '/')) {
  const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
  const source = arg('--source'), output = arg('--output'), write = process.argv.includes('--write');
  if (!source || !output) throw new Error('--source and --output are required');
  if (/ghost-island-production/i.test(resolve(output))) throw new Error('PRODUCTION_OUTPUT_FORBIDDEN');
  const read = n => readFileSync(join(source, n));
  const manifest = { generator: 'build-ro-hair-color-paperdolls.mjs', canvas: CANVAS, colorZero: 'SPRITE_PALETTE', sources: {}, outputs: {} };
  // colorZeroAlias: colour k (1..8) whose render is byte-identical to colour 0 (the sprite default), else 0.
  const index = { version: 1, styles: HAIR_STYLES, colors: HAIR_COLORS, swatch: { male: [], female: [] }, colorZeroAlias: { male: [], female: [] } };
  if (write) mkdirSync(output, { recursive: true });
  let count = 0;
  for (const sex of SEXES) {
    const body = { act: decodeAct(read(sex + '-body.act')), spr: decodeSpr(read(sex + '-body.spr')) };
    manifest.sources[sex + '-body.act'] = sha(read(sex + '-body.act'));
    manifest.sources[sex + '-body.spr'] = sha(read(sex + '-body.spr'));
    for (let style = 1; style <= HAIR_STYLES; style++) {
      const act = decodeAct(read(sex + '-hair-' + style + '.act')), sprBytes = read(sex + '-hair-' + style + '.spr');
      manifest.sources[sex + '-hair-' + style + '.act'] = sha(read(sex + '-hair-' + style + '.act'));
      manifest.sources[sex + '-hair-' + style + '.spr'] = sha(sprBytes);
      const variants = [];
      for (let color = 0; color < HAIR_COLORS; color++) {
        const palName = sex + '-hair-' + style + '-' + color + '.pal';
        const pal = color === 0 ? null : existsSync(join(source, palName)) ? read(palName) : null;
        if (pal) manifest.sources[palName] = sha(pal);
        else if (color !== 0) throw new Error('MISSING_PALETTE ' + palName);
        const hair = { act, spr: decodeSpr(withPalette(sprBytes, pal)) };
        variants.push(hair);
        const png = renderPaperdoll(body, hair);
        const name = outputName(sex, style, color);
        manifest.outputs[name] = sha(png);
        if (write) writeFileSync(join(output, name), png);
        count++;
      }
      index.swatch[sex].push(hairSwatches(variants));
      const zero = manifest.outputs[outputName(sex, style, 0)];
      index.colorZeroAlias[sex].push(Array.from({ length: HAIR_COLORS - 1 }, (_, i) => i + 1).find(c => manifest.outputs[outputName(sex, style, c)] === zero) ?? 0);
    }
  }
  if (write) {
    // The generation record names extracted source files; keep it out of the served runtime tree.
    const record = arg('--generation-manifest');
    if (record) writeFileSync(record, JSON.stringify(manifest, null, 2) + '\n');
    writeFileSync(join(output, 'index.json'), JSON.stringify(index) + '\n');
  }
  console.log('HAIR_COLOR_PAPERDOLLS ' + (write ? 'WRITTEN' : 'DRY_RUN') + ' count=' + count);
}

