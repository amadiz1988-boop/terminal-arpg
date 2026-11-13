// G8L-211 Q1 mutation tables: every decision / comparison of every function this change wrote or touched, one mutant each (a deleted line or
// a changed condition), plus the statements a light can silently lose. Rows: [id, function, decision, target, test pattern, from, to].
// Mutants live in memory only (registerHooks; the codec glue is mutated into a temporary copy outside the repository).
// A child runs under a memory watchdog and a per-mutant timeout; anything but an assertion failure is INVALID, never KILLED (lessons 11/06, 11/07).
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const GROUND = 'odin-ground.js', LIB = 'scripts/lib/odin-ground-pack.mjs', GEN = 'scripts/generate-odin-ground-pack.mjs', GLUE = 'scripts/convert-odin-ground-light.py';
// Test files: the light's own, and the ground's earlier one for the decisions select and paintRange already had.
export const SUITES = { light: 'scripts/test-odin-ground-light-web.mjs', web: 'scripts/test-odin-ground-web.mjs', pack: 'scripts/test-odin-ground-light.mjs',
  select: 'scripts/test-odin-ground-light-select.mjs' };
const L = 'light', W = 'web', S = 'select';

// select from the retirement wait to the layout path, as one anchor: the two checks at its ends cover for each other (see WEB_EQUIVALENT).
const STALE = '          if (!current()) return;\n', RETIRED = '          if (retirement) await retirement;\n', PATH = '          const path=';
const INDEX = `          if (!index) {
            const raw=await bytes('/ro/data/odin-ground-index.json',token.signal,LIMITS.indexBytes);
            if (!current()) return;
            const value=JSON.parse(new TextDecoder().decode(raw));
            if (value.version!==1 || !value.maps || Object.keys(value.maps).length>1024 || !Object.values(value.maps).every(layoutPath)) throw Error('GROUND_INDEX');
            index=value.maps;
          }
`;

// odin-ground.js, in the page. [id, function, decision, suite, test name pattern, from, to]
export const WEB_MUTANTS = [
  ['lightPath.typeof', 'lightPath', "typeof path === 'string'", L, 'glow path is not text', "const lightPath = path => typeof path === 'string' && /", 'const lightPath = path => /'],
  ['lightPath.folder', 'lightPath', 'regex: light folder', L, 'glow outside the light folder', '/^\\/ro\\/client\\/ground\\/light\\/[a-z\\d-]+\\.webp$/', '/^\\/ro\\/client\\/ground\\/(light|textures)\\/[a-z\\d-]+\\.webp$/'],
  ['lightPath.webp', 'lightPath', 'regex: .webp', L, 'glow is a png', '\\/light\\/[a-z\\d-]+\\.webp$/', '\\/light\\/[a-z\\d-]+\\.(webp|png)$/'],
  ['lightPath.name', 'lightPath', 'regex: file name characters', L, 'glow path escapes', '\\/light\\/[a-z\\d-]+\\.webp$/', '\\/light\\/[a-z\\d.\\/-]+\\.webp$/'],
  ['lightImage.path', 'lightImage', 'lightPath(image?.path)', L, 'glow outside the light folder', 'lightPath(image?.path) && image.width === width', 'image.width === width'],
  ['lightImage.width', 'lightImage', 'image.width === width', L, 'glow too narrow', 'lightPath(image?.path) && image.width === width && ', 'lightPath(image?.path) && '],
  ['lightImage.height', 'lightImage', 'image.height === height', L, 'glow too tall', 'image.width === width && image.height === height;', 'image.width === width;'],
  ['unit.under', 'unit', 'value < 0', L, 'lights that clamp', 'const unit = value => value < 0 ? 0 : value > 1 ? 1 : value;', 'const unit = value => value > 1 ? 1 : value;'],
  ['unit.over', 'unit', 'value > 1', L, 'lights that clamp', 'const unit = value => value < 0 ? 0 : value > 1 ? 1 : value;', 'const unit = value => value < 0 ? 0 : value;'],
  ['ambientOf.horizon', 'ambientOf', 'Math.max(cos, 0)', L, 'lights that clamp', 'const facing = Math.max(Math.cos(rsw.latitude * Math.PI / 180), 0);', 'const facing = Math.cos(rsw.latitude * Math.PI / 180);'],
  ['ambientOf.axis', 'ambientOf', 'cos(latitude)', L, 'dungeon light', 'Math.max(Math.cos(rsw.latitude * Math.PI / 180), 0)', 'Math.max(Math.sin(rsw.latitude * Math.PI / 180), 0)'],
  ['ambientOf.env', 'ambientOf', 'x clamp(env)', L, 'dungeon light', ' * unit(1 - (1 - diffuse) * (1 - rsw.ambient[i])));', ');'],
  ['ambientOf.ambient', 'ambientOf', '+ ambient', L, 'dungeon light', 'unit(facing * diffuse + rsw.ambient[i])', 'unit(facing * diffuse)'],
  ['ambientOf.diffuse', 'ambientOf', 'facing x diffuse', L, 'dungeon light', 'unit(facing * diffuse + rsw.ambient[i])', 'unit(rsw.ambient[i])'],
  ['validateLight.absent', 'validateLight', 'value.light===undefined', L, 'map change drops', "      if (value.light===undefined) return;\n      // Anything that is not a list", '      // Anything that is not a list'],
  ['validateLight.latitude', 'validateLight', '!Number.isFinite(rsw?.latitude)', L, 'latitude is text', 'if (!Number.isFinite(rsw?.latitude) || !triple(rsw.diffuse)', 'if (!triple(rsw.diffuse)'],
  ['validateLight.diffuse', 'validateLight', '!triple(rsw.diffuse)', L, 'diffuse has two channels', '|| !triple(rsw.diffuse) || !triple(rsw.ambient)', '|| !triple(rsw.ambient)'],
  ['validateLight.ambient', 'validateLight', '!triple(rsw.ambient)', L, 'ambient has four channels', '|| !triple(rsw.diffuse) || !triple(rsw.ambient)', '|| !triple(rsw.diffuse)'],
  ['validateLight.triple.length', 'validateLight', 'color.length===3', L, 'ambient has four channels', 'triple=color=>color.length===3 && color.every(Number.isFinite);', 'triple=color=>color.every(Number.isFinite);'],
  ['validateLight.triple.finite', 'validateLight', 'color.every(Number.isFinite)', L, 'diffuse channel is text', 'triple=color=>color.length===3 && color.every(Number.isFinite);', 'triple=color=>color.length===3;'],
  ['validateLight.limit', 'validateLight', 'width*height*256>LIMITS.lightBytes', L, 'light size limit', 'if (value.width*value.height*256>LIMITS.lightBytes)', 'if (value.width*value.height*256>=LIMITS.lightBytes)'],
  ['validateLight.limit.deleted', 'validateLight', 'width*height*256>LIMITS.lightBytes (line)', L, 'light size limit', "      if (value.width*value.height*256>LIMITS.lightBytes) throw Error('GROUND_LIGHT_LIMIT');\n", ''],
  ['validateLight.glow', 'validateLight', '!lightImage(glow)', L, 'glow too narrow', 'if (!lightImage(value.light.glow,value.width*8,value.height*8) || !lightImage(value.light.shadow', 'if (!lightImage(value.light.shadow'],
  ['validateLight.shadow', 'validateLight', '!lightImage(shadow)', L, 'shadow too short', '|| !lightImage(value.light.shadow,value.width*8,value.height*8) ||', '||'],
  ['validateLight.color', 'validateLight', '!lightImage(color)', L, 'color without its alpha rows', "value.height*8) ||\n          !lightImage(value.light.color,value.width,value.height*2)) throw", 'value.height*8)) throw'],
  ['validateLight.glow.size', 'validateLight', 'glow is width*8 x height*8', L, 'whole light control', '!lightImage(value.light.glow,value.width*8,value.height*8)', '!lightImage(value.light.glow,value.width,value.height*8)'],
  ['validateLight.color.size', 'validateLight', 'color is width x height*2', L, 'whole light control', '!lightImage(value.light.color,value.width,value.height*2)', '!lightImage(value.light.color,value.width,value.height)'],
  ['pixels.header.width', 'pixels', 'encodedWidth!==image.width', L, 'one texel off', 'if (encodedWidth!==image.width || encodedHeight!==image.height)', 'if (encodedHeight!==image.height)'],
  ['pixels.header.height', 'pixels', 'encodedHeight!==image.height', L, 'one texel off', 'if (encodedWidth!==image.width || encodedHeight!==image.height)', 'if (encodedWidth!==image.width)'],
  ['pixels.stale', 'pixels', '!current()', L, 'being decoded', "        if (!current()) throw Error('GROUND_LIGHT_STALE');\n", ''],
  ['pixels.decoded.width', 'pixels', 'decoded.width!==image.width', L, 'decoded light picture', 'if (decoded.width!==image.width || decoded.height!==image.height) throw', 'if (decoded.height!==image.height) throw'],
  ['pixels.decoded.height', 'pixels', 'decoded.height!==image.height', L, 'decoded light picture', 'if (decoded.width!==image.width || decoded.height!==image.height) throw', 'if (decoded.width!==image.width) throw'],
  ['pixels.close', 'pixels', 'decoded picture closed (statement)', L, 'light is read once', '      } finally { decoded.close?.(); }\n    }\n    // Legacy\'s own lightmap texel', '      } finally {}\n    }\n    // Legacy\'s own lightmap texel'],
  ['pixels.canvas', 'pixels', 'read-back canvas given back (statement)', L, 'light is read once', '        canvas.width=canvas.height=1;\n        return out;', '        return out;'],
  ['pixels.limit', 'pixels', 'download bounded by lightBytes (statement)', L, 'light is read once', 'const raw=await bytes(image.path,signal,LIMITS.lightBytes);', 'const raw=await bytes(image.path,signal,0);'],
  ['pixels.limit.unbounded', 'pixels', 'download bounded by lightBytes (bound removed)', L, 'past 16 MiB', 'const raw=await bytes(image.path,signal,LIMITS.lightBytes);', 'const raw=await bytes(image.path,signal,Infinity);'],
  ['pixels.limit.texture', 'pixels', "download bounded by lightBytes (the textures' 32 MiB instead)", L, 'past 16 MiB', 'const raw=await bytes(image.path,signal,LIMITS.lightBytes);', 'const raw=await bytes(image.path,signal,LIMITS.textureBytes);'],
  ['loadLight.absent', 'loadLight', 'value.light===undefined', L, 'map change drops', "      if (value.light===undefined) return null;\n", ''],
  ['loadLight.intensity', 'loadLight', 'at<texels.length (intensity into alpha)', L, 'dungeon light', '      for (let at=3;at<texels.length;at+=4) texels[at]=shadow[at-3];\n', ''],
  ['loadLight.alpha', 'loadLight', 'cell<cells (tile colour alpha)', L, 'dungeon light', '      for (let cell=0;cell<cells;cell++) colors[cell*4+3]=tint[(cells+cell)*4];\n', ''],
  ['loadLight.order', 'loadLight', 'glow, shadow, color in order (statement)', L, 'light is read once', 'const texels=await pixels(value.light.glow,signal,current), shadow=await pixels(value.light.shadow,signal,current);', 'const shadow=await pixels(value.light.shadow,signal,current), texels=await pixels(value.light.glow,signal,current);'],
  ['loadLight.slice', 'loadLight', 'colours cut to the map (alpha rows not kept twice)', L, 'light is read once', 'colors=tint.slice(0,cells*4);', 'colors=tint;'],
  ['scratch.reuse', 'scratch', 'if (shade)', L, 'new scale', '      if (shade) { shade.width=side*3; shade.height=side; }\n      else { shade=makeCanvas', '      if (false) { shade.width=side*3; shade.height=side; }\n      else { shade=makeCanvas'],
  ['scratch.opaque', 'scratch', 'opaque fill (statement)', L, 'dungeon light', '      shadeData.data.fill(255);\n', ''],
  ['shadeTile.scratch.never', 'shadeTile', 'shadeSide!==side', L, 'dungeon light', 'if (shadeSide!==side) scratch(side);', 'if (false) scratch(side);'],
  ['shadeTile.scratch.always', 'shadeTile', 'shadeSide!==side (made once)', L, 'per-frame cost', 'if (shadeSide!==side) scratch(side);', 'scratch(side);'],
  ['shadeTile.solid.never', 'shadeTile', '(alpha & alpha & alpha & alpha)===255', L, 'per-frame cost', '&colors[c11+3])===255;', '&colors[c11+3])===256;'],
  ['shadeTile.solid.always', 'shadeTile', '(alpha...)===255 (translucent tiles)', L, 'dungeon light', '&colors[c11+3])===255;', '&colors[c11+3])!==256;'],
  // "solid" folds four comparisons into one: each corner's alpha is a decision of its own.
  ['shadeTile.solid.here', 'shadeTile', "solid: this surface's alpha", L, 'map edge', '(colors[c00+3]&colors[c10+3]&colors[c01+3]&colors[c11+3])===255', '(colors[c10+3]&colors[c01+3]&colors[c11+3])===255'],
  ['shadeTile.solid.east', 'shadeTile', "solid: the east neighbour's alpha", L, 'map edge', '(colors[c00+3]&colors[c10+3]&colors[c01+3]&colors[c11+3])===255', '(colors[c00+3]&colors[c01+3]&colors[c11+3])===255'],
  ['shadeTile.solid.north', 'shadeTile', "solid: the north neighbour's alpha", L, 'map edge', '(colors[c00+3]&colors[c10+3]&colors[c01+3]&colors[c11+3])===255', '(colors[c00+3]&colors[c10+3]&colors[c11+3])===255'],
  ['shadeTile.solid.northeast', 'shadeTile', "solid: the north-east neighbour's alpha", L, 'map edge', '(colors[c00+3]&colors[c10+3]&colors[c01+3]&colors[c11+3])===255', '(colors[c00+3]&colors[c10+3]&colors[c01+3])===255'],
  ['shadeTile.rows', 'shadeTile', 'j<side', L, 'dungeon light', 'for (let j=0;j<side;j++) {', 'for (let j=0;j<side-1;j++) {'],
  ['shadeTile.columns', 'shadeTile', 'i<side', L, 'dungeon light', 'for (let i=0;i<side;i++) {', 'for (let i=0;i<side-1;i++) {'],
  ['shadeTile.channels', 'shadeTile', 'c<3', L, 'dungeon light', 'for (let c=0;c<3;c++) {', 'for (let c=0;c<2;c++) {'],
  ['shadeTile.alpha.pixels', 'shadeTile', 'if (!solid) (per pixel)', L, 'dungeon light', '          if (!solid) {\n            const near', '          if (false) {\n            const near'],
  ['shadeTile.alpha.upload', 'shadeTile', 'solid?side*2:side*3', L, 'dungeon light', 'solid?side*2:side*3', 'side*2'],
  ['shadeTile.alpha.blend', 'shadeTile', 'if (!solid) (destination-out)', L, 'dungeon light', "      if (!solid) { cacheCtx.globalCompositeOperation='destination-out';", "      if (false) { cacheCtx.globalCompositeOperation='destination-out';"],
  ['shadeTile.wrap.east', 'shadeTile', '(gx+1)%width', L, 'map edge', 'const east=(gx+1)%width,', 'const east=Math.min(gx+1,width-1),'],
  ['shadeTile.wrap.north', 'shadeTile', '(gy+1)%height', L, 'map edge', 'north=(gy+1)%data.height;', 'north=Math.min(gy+1,data.height-1);'],
  ['shadeTile.north', 'shadeTile', 'row j is north first', L, 'dungeon light', 'const t=1-(j+.5)/side,', 'const t=(j+.5)/side,'],
  ['shadeTile.span.v', 'shadeTile', 'lightmap texel 1 to 7 (v)', L, 'dungeon light', 'v=.5+6*t,', 'v=8*t-.5,'],
  ['shadeTile.span.u', 'shadeTile', 'lightmap texel 1 to 7 (u)', L, 'dungeon light', 'u=.5+6*s,', 'u=8*s-.5,'],
  ['shadeTile.intensity', 'shadeTile', 'x lightmap intensity', L, 'dungeon light', '*ambient[c]*intensity;', '*ambient[c];'],
  ['shadeTile.ambient', 'shadeTile', 'x ambient', L, 'dungeon light', '*ambient[c]*intensity;', '*intensity;'],
  ['shadeTile.tint', 'shadeTile', 'x tile colour', L, 'dungeon light', 'out[at+c]=(near+(far-near)*t)*ambient[c]*intensity;', 'out[at+c]=255*ambient[c]*intensity;'],
  ['shadeTile.posterize.round', 'shadeTile', 'floor(.. / 16) x 16', L, 'dungeon light', 'Math.floor((low+(high-low)*fv)/16)*16;', 'Math.round((low+(high-low)*fv)/16)*16;'],
  ['shadeTile.posterize.off', 'shadeTile', 'posterize on', L, 'dungeon light', 'Math.floor((low+(high-low)*fv)/16)*16;', '(low+(high-low)*fv);'],
  ['shadeTile.multiply', 'shadeTile', 'multiply pass', L, 'dungeon light', "cacheCtx.globalCompositeOperation='multiply';", "cacheCtx.globalCompositeOperation='source-over';"],
  ['shadeTile.lighter', 'shadeTile', 'additive pass', L, 'dungeon light', "cacheCtx.globalCompositeOperation='lighter';", "cacheCtx.globalCompositeOperation='multiply';"],
  ['shadeTile.transform', 'shadeTile', 'identity transform (statement)', L, 'dungeon light', '      cacheCtx.resetTransform();\n', ''],
  ['shadeTile.reset', 'shadeTile', 'blend reset (statement)', L, 'dungeon light', "      cacheCtx.globalCompositeOperation='source-over';\n    }", '    }'],
  ['close.scratch', 'close', 'if (shade)', L, 'light is read once', '      if (shade) { shade.width=shade.height=1; shade=null;', '      if (!shade) { shade.width=shade.height=1; shade=null;'],
  ['close.scratch.deleted', 'close', 'if (shade) (line)', L, 'light is read once', '      if (shade) { shade.width=shade.height=1; shade=null; shadeCtx=null; shadeData=null; shadeSide=0; }\n', ''],
  ['close.scratch.size', 'close', 'scratch canvas given back as 1x1 (statement)', L, 'light is read once', 'if (shade) { shade.width=shade.height=1; shade=null;', 'if (shade) { shade=null;'],
  ['close.scratch.side', 'close', 'scratch side forgotten (statement)', L, 'light is read once', 'shadeData=null; shadeSide=0; }', 'shadeData=null; }'],
  ['close.at.once', 'close', 'a closing eye does no ground work (statement: the light and raster are dropped at close)', L, 'closing the eye ends', "      release(); map=null; status='closed';\n      if (shade)", "      map=null; status='closed';\n      if (shade)"],
  ['state.lightBytes', 'state', 'data?.lit ? bytes : 0', L, 'light is read once', 'lightBytes:data?.lit?data.lit.texels.length+data.lit.colors.length:0,', 'lightBytes:0,'],
  ['state.lightBytes.colors', 'state', 'texels + colours', L, 'light is read once', 'lightBytes:data?.lit?data.lit.texels.length+data.lit.colors.length:0,', 'lightBytes:data?.lit?data.lit.texels.length:0,'],
  // paintRange: one line of it is new; every decision it already had is here too.
  ['paintRange.lit', 'paintRange', 'if (data.lit)', L, 'dungeon light', '        if (data.lit) shadeTile(gx,gy,(gx-cx)*side,(cy+n-1-gy)*side,side);\n', ''],
  ['paintRange.lit.always', 'paintRange', 'if (data.lit) (unlit pack)', L, 'map change drops', 'if (data.lit) shadeTile(gx,gy,', 'shadeTile(gx,gy,'],
  ['paintRange.south', 'paintRange', 'gy=Math.max(0,y0)', W, 'crossing a window', 'for (let gy=Math.max(0,y0);gy<', 'for (let gy=y0;gy<'],
  ['paintRange.north', 'paintRange', 'gy<Math.min(data.height,y1)', W, 'crossing a window', 'gy<Math.min(data.height,y1);gy++) for (let gx=Math.max(0,x0);', 'gy<y1;gy++) for (let gx=Math.max(0,x0);'],
  ['paintRange.west', 'paintRange', 'gx=Math.max(0,x0)', W, 'crossing a window', 'for (let gx=Math.max(0,x0);gx<Math.min(data.width,x1);gx++) {\n        const slot=gx-cx+(gy-cy)*n, id=data.surfaces', 'for (let gx=x0;gx<Math.min(data.width,x1);gx++) {\n        const slot=gx-cx+(gy-cy)*n, id=data.surfaces'],
  ['paintRange.east', 'paintRange', 'gx<Math.min(data.width,x1)', L, 'map edge', 'gx<Math.min(data.width,x1);gx++) {\n        const slot=gx-cx+(gy-cy)*n, id=data.surfaces', 'gx<x1;gx++) {\n        const slot=gx-cx+(gy-cy)*n, id=data.surfaces'],
  ['paintRange.painted', 'paintRange', 'painted[slot]', W, 'crossing a window', 'if (painted[slot] || id<0) continue;', 'if (id<0) continue;'],
  ['paintRange.hole', 'paintRange', 'id<0', L, 'dungeon light', 'if (painted[slot] || id<0) continue;', 'if (painted[slot]) continue;'],
  ['paintRange.budget', 'paintRange', 'budget<=0', W, 'crossing after a jump', '        if (budget<=0) return 0;\n', ''],
  ['paintRange.window.west', 'paintRange', 'gx>=wx0', W, 'crossing a window', 'if (gx>=wx0 && gx<wx1 && gy>=wy0 && gy<wy1) missing--;', 'if (gx<wx1 && gy>=wy0 && gy<wy1) missing--;'],
  ['paintRange.window.east', 'paintRange', 'gx<wx1', W, 'crossing a window', 'if (gx>=wx0 && gx<wx1 && gy>=wy0 && gy<wy1) missing--;', 'if (gx>=wx0 && gy>=wy0 && gy<wy1) missing--;'],
  ['paintRange.window.south', 'paintRange', 'gy>=wy0', W, 'crossing a window', 'if (gx>=wx0 && gx<wx1 && gy>=wy0 && gy<wy1) missing--;', 'if (gx>=wx0 && gx<wx1 && gy<wy1) missing--;'],
  ['paintRange.window.north', 'paintRange', 'gy<wy1', W, 'crossing a window', 'if (gx>=wx0 && gx<wx1 && gy>=wy0 && gy<wy1) missing--;', 'if (gx>=wx0 && gx<wx1 && gy>=wy0) missing--;'],
  // select: two lines of it are new; every decision it already had is here too.
  ['select.validateLight', 'select', 'validateLight(value) (statement)', L, 'glow outside the light folder', '          validateLight(value);\n', ''],
  ['select.loadLight', 'select', 'value.lit=await loadLight (statement)', L, 'dungeon light', 'value.lit=await loadLight(value,token.signal,current);', 'value.lit=null;'],
  ['select.same.map', 'select', 'nextMap===map', W, 'map change loads once', "if (nextMap===map && status!=='closed') return;", "if (status!=='closed') return;"],
  ['select.retirement', 'select', 'if (retirement)', L, 'select: a map change waits', '          if (retirement) await retirement;\n', ''],
  ['select.stale.waiting', 'select', '!current() after retirement and before the layout path, together', L, 'select: a map change waits', RETIRED + STALE + INDEX + STALE + PATH, RETIRED + INDEX + PATH],
  ['select.index.cached', 'select', 'if (!index)', L, 'downloaded once for the session', '          if (!index) {', '          if (true) {'],
  ['select.stale.index', 'select', '!current() after the index', L, 'a index download that completes', "LIMITS.indexBytes);\n            if (!current()) return;\n", 'LIMITS.indexBytes);\n'],
  ['select.index.version', 'select', 'value.version!==1 (index)', L, 'version 2', "if (value.version!==1 || !value.maps || Object.keys(value.maps).length>1024", 'if (!value.maps || Object.keys(value.maps).length>1024'],
  ['select.index.count', 'select', 'Object.keys(value.maps).length>1024', L, '1025 maps', '|| Object.keys(value.maps).length>1024 || !Object.values(value.maps).every(layoutPath)', '|| !Object.values(value.maps).every(layoutPath)'],
  ['select.index.paths', 'select', '!Object.values(value.maps).every(layoutPath)', L, 'path outside the layouts', "|| !Object.values(value.maps).every(layoutPath)) throw Error('GROUND_INDEX');", ") throw Error('GROUND_INDEX');"],
  ['select.map.missing', 'select', '!layoutPath(path)', L, 'opened map is not in it', "          if (!layoutPath(path)) throw Error('GROUND_MAP_MISSING');\n", ''],
  ['select.stale.layout', 'select', '!current() after the layout', L, 'a layout download that completes', "LIMITS.dataBytes);\n          if (!current()) return;\n", 'LIMITS.dataBytes);\n'],
  ['select.stale.texture', 'select', '!current() after a texture download', L, 'a texture download that completes', "LIMITS.textureBytes);\n            if (!current()) return;\n", 'LIMITS.textureBytes);\n'],
  ['select.texture.header.width', 'select', 'width!==texture.width', W, 'hard data', 'if (width!==texture.width || height!==texture.height) throw', 'if (height!==texture.height) throw'],
  ['select.texture.header.height', 'select', 'height!==texture.height', L, 'one pixel taller', 'if (width!==texture.width || height!==texture.height) throw', 'if (width!==texture.width) throw'],
  ['select.texture.type', 'select', "texture.path.endsWith('.webp')", L, 'decoded as the type', "{type:texture.path.endsWith('.webp')?'image/webp':'image/png'}", "{type:'image/png'}"],
  ['select.stale.decoded', 'select', '!current() after a texture decode', L, 'asks for no second texture', "            loaded.push(decoded);\n            if (!current()) return;\n", '            loaded.push(decoded);\n'],
  ['select.texture.decoded.width', 'select', 'decoded.width!==texture.width', L, 'decoded texture of the wrong size', 'if (decoded.width!==texture.width || decoded.height!==texture.height) throw', 'if (decoded.height!==texture.height) throw'],
  ['select.texture.decoded.height', 'select', 'decoded.height!==texture.height', L, 'decoded texture of the wrong size', 'if (decoded.width!==texture.width || decoded.height!==texture.height) throw', 'if (decoded.width!==texture.width) throw'],
  ['select.stale.commit', 'select', '!current() before the layout is kept', L, 'between the last texture and the layout being kept', "current);\n          if (!current()) return;\n          data=value;", 'current);\n          data=value;'],
  ['select.failed', 'select', 'catch: if (current())', W, 'close and superseding', "          if (current()) { release(); status='failed'; }", "          { release(); status='failed'; }"],
];

// Decisions no input through the page can tell from their mutant (lesson M70). Each is run against the three whole test files (the ground's,
// the light's and the select inputs'), which hold the inputs that reach it: index.maps absent / null / 0 / '' / false, map names every object
// inherits (with and without the index owning them), live maps that are no map, a close / map change / reopen / there-and-back at every await
// of select and while old textures are released, and a light, rsw or picture entry of every kind of value. All green with the mutant in.
// Fields: id, function, decision, the file and tests that feed it, from, to, why. scripts/test-odin-ground-light-web-mutations.mjs keeps the
// anchors alive; the whole-file runs are in the PR evidence.
export const WEB_EQUIVALENT = [
  ['select.stale.retired', 'select', '!current() after retirement', S, 'superseded while the old textures', "          if (retirement) await retirement;\n          if (!current()) return;\n", '          if (retirement) await retirement;\n', "With the index already downloaded (it always is once a map has been loaded, and only then is there a retirement to wait for) the next check, before the layout path, stops the same superseded load with no await in between. The two together are the row select.stale.waiting."],
  ['select.same.closed', 'select', "status!=='closed'", S, 'is no map|provider.draw without', "if (nextMap===map && status!=='closed') return;", 'if (nextMap===map) return;', "close() is the only way to 'closed' and it sets map to null, which draw() never passes (it needs a map): closed implies nextMap!==map."],
  ['select.current.token', 'select', 'controller===token', S, 'superseded while', 'const current = () => controller===token && !token.signal.aborted;', 'const current = () => !token.signal.aborted;', "Every place that replaces controller aborts the old one first (select, close): a token that is no longer the controller is always aborted."],
  ['select.current.aborted', 'select', '!token.signal.aborted', S, 'superseded while', 'const current = () => controller===token && !token.signal.aborted;', 'const current = () => controller===token;', "Every abort is followed at once by a new controller or null (select, close): an aborted token is never the controller."],
  ['select.index.maps', 'select', '!value.maps', L, 'no maps at all|maps is', "if (value.version!==1 || !value.maps || Object.keys(value.maps).length>1024", 'if (value.version!==1 || Object.keys(value.maps).length>1024', "Without it Object.keys(undefined or null) throws, and any other falsy maps has no entry for the map: the load fails either way, with no request made."],
  ['select.stale.before.path', 'select', '!current() before the layout path', S, 'superseded while', "          }\n          if (!current()) return;\n          const path=", '          }\n          const path=', "No await lies between this check and the one before it (after the retirement wait, or after the index download): nothing can supersede the load in between."],
  ['select.own.map', 'select', 'Object.hasOwn(index,nextMap)', S, 'a map named', 'const path=Object.hasOwn(index,nextMap) ? index[nextMap] : null;', 'const path=index[nextMap];', "An inherited name (toString, constructor, __proto__) is not a string, so the layoutPath check on the next line refuses it: the load fails either way, with no request made."],
  // The optional chains of the light's validation. Without one, a null or missing object throws a TypeError where the chain gave undefined and the
  // next comparison refused it: select's catch makes the same failed ground of both, before any picture is asked for. Any other value (0, false,
  // text, a list) has no such property with or without the chain.
  ['lightImage.chain', 'lightImage', 'image?.path', L, 'broken light', 'lightPath(image?.path) && image.width === width', 'lightPath(image.path) && image.width === width', "A light picture entry that is null or missing: with the chain lightPath(undefined) is false and validateLight throws GROUND_LIGHT_IMAGE; without it reading .path throws a TypeError. Both end in select's catch as the same failed ground, with no picture asked for."],
  ['validateLight.light.chain', 'validateLight', 'value.light?.rsw', L, 'broken light', 'const rsw=value.light?.rsw,', 'const rsw=value.light.rsw,', "A light that is null (undefined has returned on the line before): with the chain rsw is undefined and the next line throws GROUND_LIGHT; without it reading .rsw throws a TypeError. Both end in select's catch as the same failed ground."],
  ['validateLight.rsw.chain', 'validateLight', 'rsw?.latitude', L, 'broken light', '!Number.isFinite(rsw?.latitude)', '!Number.isFinite(rsw.latitude)', "An rsw that is null or missing: with the chain the latitude is undefined, not finite, and GROUND_LIGHT is thrown; without it reading .latitude throws a TypeError. Both end in select's catch as the same failed ground."],
];

// The generator, its library and the codec glue. [id, function, decision, target, test name pattern, from, to]
export const PACK_MUTANTS = [
  ['bake.cell.x', 'bakeGroundLight', 'cells across === 8', LIB, 'light bake refuses', 'bytes.readUInt32LE(header + 4) === cell && ', ''],
  ['bake.cell.y', 'bakeGroundLight', 'cells up === 8', LIB, 'light bake refuses', 'bytes.readUInt32LE(header + 8) === cell && ', ''],
  ['bake.cell.size', 'bakeGroundLight', 'bytes a cell === 1', LIB, 'light bake refuses', ' && bytes.readUInt32LE(header + 12) === 1,', ','],
  ['bake.limit', 'bakeGroundLight', 'width * height * 256 <= 16 MiB', LIB, 'light bake refuses', 'requireValid(width * height * per * 4 <= LIGHT_BYTES,', 'requireValid(width * height * per * 4 < LIGHT_BYTES,'],
  ['bake.limit.deleted', 'bakeGroundLight', 'width * height * 256 <= 16 MiB (line)', LIB, 'light bake refuses', "  requireValid(width * height * per * 4 <= LIGHT_BYTES, 'GND light exceeds 16MiB');\n", ''],
  ['bake.rows', 'bakeGroundLight', 'y < height', LIB, 'M71 packed light equals', 'for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {\n    const up', 'for (let y = 0; y < height - 1; y += 1) for (let x = 0; x < width; x += 1) {\n    const up'],
  ['bake.columns', 'bakeGroundLight', 'x < width', LIB, 'M71 packed light equals', 'for (let x = 0; x < width; x += 1) {\n    const up', 'for (let x = 0; x < width - 1; x += 1) {\n    const up'],
  ['bake.hole', 'bakeGroundLight', 'up < 0', LIB, 'M71 packed light equals', '    if (up < 0) continue;\n    // :184-185', '    if (up < 0) { color.fill(255, (x + y * width) * 4, (x + y * width) * 4 + 4); continue; }\n    // :184-185'],
  ['bake.index', 'bakeGroundLight', 'light < count', LIB, 'light bake refuses', 'requireValid(light < count,', 'requireValid(light <= count,'],
  ['bake.texel.rows', 'bakeGroundLight', 'j < cell', LIB, 'M71 packed light equals', 'for (let j = 0; j < cell; j += 1) for (let i = 0; i < cell; i += 1) {', 'for (let j = 0; j < cell - 1; j += 1) for (let i = 0; i < cell; i += 1) {'],
  ['bake.texel.columns', 'bakeGroundLight', 'i < cell', LIB, 'M71 packed light equals', 'for (let i = 0; i < cell; i += 1) {', 'for (let i = 0; i < cell - 1; i += 1) {'],
  ['bake.transposed', 'bakeGroundLight', 'texel i + j * 8 (statement)', LIB, 'M71 packed light equals', 'shadow[to] = bytes[from + i + j * cell];', 'shadow[to] = bytes[from + j + i * cell];'],
  ['bake.bgr', 'bakeGroundLight', 'B, G, R, A to R, G, B, A (statement)', LIB, 'M71 packed light equals', 'color.set([bytes[tile + 38], bytes[tile + 37], bytes[tile + 36], bytes[tile + 39]],', 'color.set([bytes[tile + 36], bytes[tile + 37], bytes[tile + 38], bytes[tile + 39]],'],
  ['bake.front', 'bakeGroundLight', 'lightmap index of the top tile (statement)', LIB, 'M71 packed light equals', 'light = bytes.readUInt16LE(tile + 34);', 'light = bytes.readUInt16LE(tile + 32);'],
  ['bake.nohole', 'bakeGroundLight', 'shadow 255 where there is no top (statement)', LIB, 'M71 packed light equals', 'shadow = Buffer.alloc(side * height * cell, 255);', 'shadow = Buffer.alloc(side * height * cell);'],
  ['images.pixels', 'lightImages', 'i < pixels', LIB, 'light pictures are opaque', 'for (let i = 0; i < pixels; i += 1) read(out, i * 4, i);', 'for (let i = 0; i < pixels - 1; i += 1) read(out, i * 4, i);'],
  ['images.alpha.rows', 'lightImages', 'i < cells', LIB, 'light pictures are opaque', '      if (i < cells) {', '      if (i <= cells) {'],
  ['images.opaque', 'lightImages', 'opaque (statement)', LIB, 'light pictures are opaque', 'const out = Buffer.alloc(pixels * 4, 255);', 'const out = Buffer.alloc(pixels * 4, 254);'],
  ['rsw.signature.length', 'parseWorldLight', 'bytes.length >= 6', LIB, 'RSW parser rejects', "requireValid(bytes.length >= 6 && bytes.toString('ascii', 0, 4) === 'GRSW',", "requireValid(bytes.toString('ascii', 0, 4) === 'GRSW' && bytes.readInt8(5) > -200,"],
  ['rsw.signature', 'parseWorldLight', "=== 'GRSW'", LIB, 'RSW parser rejects', "requireValid(bytes.length >= 6 && bytes.toString('ascii', 0, 4) === 'GRSW',", 'requireValid(bytes.length >= 6,'],
  ['rsw.truncated', 'parseWorldLight', 'offset + size <= bytes.length', LIB, 'RSW parser rejects', "    requireValid(offset + size <= bytes.length, 'Truncated RSW');\n", ''],
  ['rsw.truncated.edge', 'parseWorldLight', 'offset + size <= bytes.length (edge)', LIB, 'RSW 2.1 light', "requireValid(offset + size <= bytes.length, 'Truncated RSW');", "requireValid(offset + size < bytes.length, 'Truncated RSW');"],
  ['rsw.v25', 'parseWorldLight', 'version >= 2.5', LIB, 'RSW 2.5 light', '  if (version >= 2.5) take(4);\n', ''],
  ['rsw.v25.edge', 'parseWorldLight', 'version >= 2.5 (2.4)', LIB, 'RSW 2.4 light', 'if (version >= 2.5) take(4);', 'if (version >= 2.4) take(4);'],
  ['rsw.v22', 'parseWorldLight', 'version >= 2.2', LIB, 'RSW 2.2 light', '  if (version >= 2.2) take(1);\n', ''],
  ['rsw.v22.edge', 'parseWorldLight', 'version >= 2.2 (2.1)', LIB, 'RSW 2.1 light', 'if (version >= 2.2) take(1);', 'if (version >= 2.1) take(1);'],
  ['rsw.v14', 'parseWorldLight', 'version >= 1.4', LIB, 'RSW 1.5 light', '  if (version >= 1.4) take(40);\n', ''],
  ['rsw.v14.edge', 'parseWorldLight', 'version >= 1.4 (1.3 and 1.5)', LIB, 'RSW 1.5 light', 'if (version >= 1.4) take(40);', 'if (version >= 1.6) take(40);'],
  ['rsw.v26', 'parseWorldLight', 'version < 2.6', LIB, 'RSW 2.6 light', '  if (version < 2.6) {\n', '  {\n'],
  ['rsw.v26.edge', 'parseWorldLight', 'version < 2.6 (2.5)', LIB, 'RSW 2.5 light', 'if (version < 2.6) {', 'if (version < 2.5) {'],
  ['rsw.v13', 'parseWorldLight', 'version >= 1.3', LIB, 'RSW 1.5 light', '    if (version >= 1.3) take(4);\n', ''],
  ['rsw.v18', 'parseWorldLight', 'version >= 1.8', LIB, 'RSW 1.8 light', '    if (version >= 1.8) take(16);\n', ''],
  ['rsw.v18.edge', 'parseWorldLight', 'version >= 1.8 (1.7)', LIB, 'RSW 1.7 light', 'if (version >= 1.8) take(16);', 'if (version >= 1.7) take(16);'],
  ['rsw.v19', 'parseWorldLight', 'version >= 1.9', LIB, 'RSW 1.9 light', '    if (version >= 1.9) take(4);\n', ''],
  ['rsw.v19.edge', 'parseWorldLight', 'version >= 1.9 (1.8)', LIB, 'RSW 1.8 light', 'if (version >= 1.9) take(4);', 'if (version >= 1.8) take(4);'],
  ['rsw.v15', 'parseWorldLight', 'version >= 1.5', LIB, 'RSW 1.4 light', '  if (version >= 1.5) {\n', '  {\n'],
  ['rsw.v15.edge', 'parseWorldLight', 'version >= 1.5 (1.5)', LIB, 'RSW 1.5 light', 'if (version >= 1.5) {', 'if (version >= 1.6) {'],
  ['rsw.v17', 'parseWorldLight', 'version >= 1.7', LIB, 'RSW 1.6 light', 'if (version >= 1.7) light.opacity = bytes.readFloatLE(take(4));', 'light.opacity = bytes.readFloatLE(take(4));'],
  ['rsw.v17.edge', 'parseWorldLight', 'version >= 1.7 (1.7)', LIB, 'RSW 1.7 light', 'if (version >= 1.7) light.opacity', 'if (version >= 1.8) light.opacity'],
  ['rsw.finite', 'parseWorldLight', 'every(Number.isFinite)', LIB, 'RSW parser rejects', "  requireValid([...light.diffuse, ...light.ambient, light.opacity].every(Number.isFinite), 'RSW light must be finite');\n", ''],
  ['rsw.finite.opacity', 'parseWorldLight', 'opacity is finite', LIB, 'RSW parser rejects', '[...light.diffuse, ...light.ambient, light.opacity].every(Number.isFinite)', '[...light.diffuse, ...light.ambient].every(Number.isFinite)'],
  ['rsw.signed', 'parseWorldLight', 'ambient after diffuse (statement)', LIB, 'RSW 2.1 light', "light.ambient = [0, 1, 2].map(() => bytes.readFloatLE(take(4)));\n    if", "light.ambient = light.diffuse;\n    take(12);\n    if"],
  // packGround: the map loop and the texture codec it already had, and the light it now packs.
  ['pack.id', 'packGround', '/^[a-z0-9_]{1,31}$/.test(map)', GEN, 'keeps its map rules', "    if (!/^[a-z0-9_]{1,31}$/.test(map)) throw Error('Unsafe projection map id');\n", ''],
  ['pack.gnd', 'packGround', '!sourceMap', GEN, 'keeps its map rules', "    if (!sourceMap) throw Error(`Missing GND without authorized alias: ${map}`);\n", ''],
  ['pack.borrowed', 'packGround', 'sourceMap !== map (missing row)', GEN, 'keeps its map rules', "if (sourceMap !== map) missing.push({", 'if (false) missing.push({'],
  ['pack.borrowed.all', 'packGround', 'sourceMap !== map (own ground)', GEN, 'keeps its map rules', "if (sourceMap !== map) missing.push({", 'missing.push({'],
  ['pack.gat', 'packGround', '!gat', GEN, 'keeps its map rules', "    if (!gat) throw Error(`Missing GAT for ${sourceMap}`);\n", ''],
  ['pack.rsw', 'packGround', '!rsw', GEN, 'no RSW', "    if (!rsw) throw Error(`Missing RSW for ${sourceMap}`);\n", ''],
  ['pack.hole', 'packGround', 'up < 0', GEN, 'keeps its map rules', '      if (up < 0) continue;\n', ''],
  ['pack.texture.first', 'packGround', 'textureUse.get(key) ?? map', GEN, 'keeps its map rules', 'textureUse.set(key, textureUse.get(key) ?? map);', 'textureUse.set(key, map);'],
  ['pack.texture.missing', 'packGround', '!row', GEN, 'keeps its map rules', "    if (!row) throw Error(`Missing texture in ${map}`);\n", ''],
  ['pack.batch', 'packGround', 'i < unique.length; i += 64', GEN, 'batches of 64', 'for (let i = 0; i < unique.length; i += 64) {\n    const jobs = unique.slice(i, i + 64)', 'for (let i = 0; i < unique.length; i += 128) {\n    const jobs = unique.slice(i, i + 128)'],
  ['pack.batch.end', 'packGround', 'i < unique.length', GEN, 'batches of 64', 'for (let i = 0; i < unique.length; i += 64) {', 'for (let i = 0; i < unique.length - 64; i += 64) {'],
  ['pack.texture.codec', 'packGround', 'result.status !== 0 (textures)', GEN, 'keeps its map rules', "    if (result.status !== 0) throw Error(`Pillow conversion failed: ${result.error?.message ?? result.stderr}`);\n", ''],
  ['pack.light.once', 'packGround', '!lightHashes.has(key)', GEN, 'encoded once', "      if (!lightHashes.has(key)) todo.set(key,", '      todo.set(key,'],
  ['pack.light.shape', 'packGround', 'a picture is its pixels and its shape (statement)', GEN, 'in another shape', 'const lightKey = (width, height, hash) => `${width}x${height}:${hash}`;', 'const lightKey = (width, height, hash) => hash;'],
  ['pack.light.none', 'packGround', 'if (todo.size)', GEN, 'encoded once', '    if (todo.size) {', '    {'],
  ['pack.light.codec', 'packGround', 'result.status !== 0 (light)', GEN, 'no RSW', "      if (result.status !== 0) throw Error(`Pillow light conversion failed: ${result.error?.message ?? result.stderr}`);\n", ''],
  ['pack.light.glue', 'packGround', 'light pictures go to the light glue (statement)', GEN, 'starts the light glue', "'convert-odin-ground-light.py')],", "'convert-odin-ground-textures.py')],"],
  ['pack.light.rsw', 'packGround', 'the map\'s own RSW (statement)', GEN, 'M71 packed RSW', 'rsw: parseWorldLight(checked(rsw).bytes) };', 'rsw: parseWorldLight(checked(groundRows[0].rsw).bytes) };'],
  ['pack.layout.limit', 'packGround', 'bytes.length > 8 MiB', GEN, 'past 8 MiB', "    if (bytes.length > 8 * 2 ** 20) throw Error(`Layout exceeds 8MiB: ${map}`);\n", ''],
  ['pack.note', 'packGround', 'sourceMap !== map ? note', GEN, 'keeps its map rules', "...(sourceMap !== map ? { note:", '...(sourceMap === map ? { note:'],
  ['pack.count.textures', 'packGround', "path.includes('/textures/')", GEN, 'one bake and one set', "textureFileCount: files.filter((f) => f.path.includes('/textures/')).length,", "textureFileCount: files.filter((f) => f.path.endsWith('.webp')).length,"],
  ['pack.count.light', 'packGround', "path.includes('/light/')", GEN, 'one bake and one set', "lightFileCount: files.filter((f) => f.path.includes('/light/')).length,", 'lightFileCount: files.length,'],
  ['pack.max.light', 'packGround', 'Math.max(maxLightBytes, lightBytes)', GEN, 'one bake and one set', 'maxLightBytes = Math.max(maxLightBytes, lightBytes);', 'maxLightBytes = Math.min(maxLightBytes, lightBytes);'],
  ['pack.files.sorted', 'packGround', 'files sorted by path', GEN, 'one bake and one set', "const files = [...outputs].sort(([a], [b]) => a.localeCompare(b, 'en'))", 'const files = [...outputs].reverse()'],
  ['pack.inputs.sorted', 'packGround', 'inputs sorted by key', GEN, 'keeps its map rules', "inputs: [...provenance.values()].sort((a, b) => a.key.localeCompare(b.key, 'en'))", 'inputs: [...provenance.values()].reverse()'],
  ['pack.sources.sorted', 'packGround', 'texture sources sorted by name', GEN, 'batches of 64', "sourceSha256: row.sha256, ...convertedHashes.get(row.sha256) })).sort((a, b) => a.logical.localeCompare(b.logical, 'en')),", 'sourceSha256: row.sha256, ...convertedHashes.get(row.sha256) })).reverse(),'],
  // The codec glue (python).
  ['glue.hash', 'encode', 'sha256(raw) != job sha256', GLUE, 'refuses bytes', '    if hashlib.sha256(raw).hexdigest() != job["sha256"]:\n        raise ValueError("Light bytes changed in transit")\n', ''],
  ['glue.width', 'encode', 'width < 1', GLUE, 'refuses bytes', 'if width < 1 or height < 1 or len(raw)', 'if height < 1 or len(raw)'],
  ['glue.height', 'encode', 'height < 1', GLUE, 'refuses bytes', 'if width < 1 or height < 1 or len(raw)', 'if width < 1 or len(raw)'],
  ['glue.length', 'encode', 'len(raw) != width * height * 4', GLUE, 'refuses bytes', 'or height < 1 or len(raw) != width * height * 4:', 'or height < 1:'],
  ['glue.lossless', 'encode', 'decoded bytes != raw', GLUE, 'did not keep bit for bit', '        if decoded.convert("RGBA").tobytes() != raw:\n            raise ValueError("Light picture is not lossless")\n', '        pass\n'],
  ['glue.flag', 'encode', 'lossless=True (statement)', GLUE, 'one lossless WebP', 'lossless=True, quality=75', 'lossless=False, quality=75'],
];

const watchdog = `setInterval(() => { if (process.memoryUsage().rss > 2 * 2 ** 30) { process.stderr.write('MEMHOG\\n'); process.exit(97); } }, 500).unref();`;
function preload(mutant) {
  if (!mutant?.target?.endsWith('.mjs')) return watchdog;
  return `${watchdog}
    import {registerHooks} from 'node:module';
    registerHooks({load(url, context, next) {
      const result = next(url, context);
      if (!url.endsWith('/${mutant.target}')) return result;
      const source = String(result.source).replaceAll('\\r\\n', '\\n'), from = ${JSON.stringify(mutant.from)};
      if (source.split(from).length !== 2) throw Error('MUTANT_ANCHOR ${mutant.id}');
      return {...result, source: source.replace(from, () => ${JSON.stringify(mutant.to)})};
    }});`;
}
export const rowOf = ([id, fn, decision, target, pattern, from, to], web) => ({ id, fn, decision, pattern, from, to,
  target: web ? GROUND : target, suite: web ? SUITES[target] : SUITES.pack });

// One mutant (or a control: null, or a row with control: true and no change) against the one test that should notice it. Resolves { id, verdict, code, ms, output }:
// CONTROL-GREEN / CONTROL-RED / KILLED / SURVIVED / TIMEOUT / MEMHOG / INVALID (anchor drift, load error, a crash that is not an assertion).
export function runMutant(mutant, { suite = mutant?.suite, pattern = mutant?.pattern, timeoutMs = 150000 } = {}) {
  const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024' };
  delete env.NODE_TEST_CONTEXT; delete env.ODIN_GROUND_MUTANT; delete env.ODIN_GROUND_LIGHT_GLUE;
  let temporary = null;
  if (mutant?.target === GROUND) env.ODIN_GROUND_MUTANT = JSON.stringify({ name: mutant.id, file: GROUND, from: mutant.from, to: mutant.to });
  if (mutant?.target === GLUE) {
    const source = readFileSync(join(ROOT, GLUE), 'utf8').replaceAll('\r\n', '\n');
    if (source.split(mutant.from).length !== 2) return Promise.resolve({ id: mutant.id, verdict: 'INVALID', code: null, ms: 0, output: `MUTANT_ANCHOR ${mutant.id}` });
    temporary = mkdtempSync(join(tmpdir(), 'odin-ground-glue-'));
    env.ODIN_GROUND_LIGHT_GLUE = join(temporary, 'convert-odin-ground-light.py');
    writeFileSync(env.ODIN_GROUND_LIGHT_GLUE, source.replace(mutant.from, () => mutant.to));
  }
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--max-old-space-size=1024', '--import', `data:text/javascript;base64,${Buffer.from(preload(mutant)).toString('base64')}`,
      '--test', '--test-concurrency=1', '--test-timeout=120000', ...(pattern ? ['--test-name-pattern', pattern] : []), suite], { cwd: ROOT, env, windowsHide: true });
    let output = '', timedOut = false;
    const keep = (chunk) => { if (output.length < 2 * 2 ** 20) output += chunk; };
    child.stdout.on('data', keep); child.stderr.on('data', keep);
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (temporary) rmSync(temporary, { recursive: true, force: true });
      let verdict;
      if (timedOut) verdict = 'TIMEOUT';
      else if (/MEMHOG/.test(output) || code === 97) verdict = 'MEMHOG';
      else if (signal || /MUTANT_ANCHOR|SyntaxError|ReferenceError|ERR_MODULE_NOT_FOUND|out of memory/.test(output)) verdict = 'INVALID';
      else if (!mutant || mutant.control) verdict = code === 0 && /\n. pass [1-9]/.test(output) ? 'CONTROL-GREEN' : 'CONTROL-RED';
      else if (code === 0) verdict = 'SURVIVED';
      else verdict = /ERR_ASSERTION|AssertionError/.test(output) ? 'KILLED' : 'INVALID';
      resolve({ id: mutant?.id ?? 'control', verdict, code, ms: Date.now() - started, output });
    });
  });
}

// Every row of a table, at most two children at a time (lesson 11/06: the CI machine is shared). onResult gets each verdict as it lands.
export async function runTable(rows, { concurrency = 2, onResult = () => {} } = {}) {
  const results = Array(rows.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, rows.length) }, async () => {
    while (next < rows.length) { const index = next++; results[index] = await runMutant(rows[index]); onResult(rows[index], results[index]); }
  }));
  return results;
}
