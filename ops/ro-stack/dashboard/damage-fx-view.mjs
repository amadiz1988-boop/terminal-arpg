import { damageFx, damageFxInto, createDamageFxPose, damageFxForCue, damageFxScreenOffset, damageFxScreenOffsetInto } from './damage-fx.mjs';
import { createDamageFxGl } from './damage-fx-gl.mjs';
export { damageFx } from './damage-fx.mjs';

const DAMAGE_ROOT = '/ro/client/damage';
const DIGIT_PADDING = 2; // Renderer/Effects/Damage.js:308,436 (PADDING after every digit)
const DIGIT_HEIGHT = 13; // tallest runtime number-N.png; text stands in for a failed digit at the same height
const SCALED_TEXT_HEIGHT = 26; // text standing in for a msg frame (LUCKY always, MISS when msg-0.png fails): 13 px after the .5 scale
const missingFrame = file => file.replace(/-(\d+)\.png$/, ':$1'); // 'msg-0.png' -> 'msg:0', the frame a text fallback stands in for
const PANEL_DEFAULT_SCALE = 500; // Server/DB default damageFloatScale: the untouched preference shows RBL size 1:1
const PANEL_ORIGIN = damageFxScreenOffset([0, 0, 2]); // Damage.js:615 damage starts at z=2: the panel position is its start

// Panel guard shared by the LOG and its settings preview; the eye takes only its position, never a smaller size.
// Preserve the existing app.js panel inset; fitting glyphs does not change the RBL effect or user preferences.
// pad is an unscaled screen offset around the box: Damage.js:652-653 scales sizes, SpriteRenderer.js:86-87 not offsets.
// fitDamageFxPanelInto / damageFxPanelPoseInto write into the caller's own { left, top, scale[, originX, originY, opacity] }: a frame builds nothing
// (SpriteRenderer.js:583-598 writes one shared position/size/offset the same way). The copying forms below are for mount, preview and tests.
export function fitDamageFxPanelInto(out, left, top, scale, width, height, w, h, pad = 0) {
  const inset = 5, roomX = Math.max(0, width - inset * 2), roomY = Math.max(0, height - inset * 2 - pad * 2);
  scale = Math.min(scale, w ? roomX / w : scale, h ? roomY / h : scale);
  out.left = Math.max(inset + w * scale / 2, Math.min(width - inset - w * scale / 2, left));
  out.top = Math.max(inset + pad + h * scale / 2, Math.min(height - inset - pad - h * scale / 2, top));
  out.scale = scale;
  return out;
}
export function fitDamageFxPanel(left, top, scale, width, height, w, h, pad = 0) {
  return fitDamageFxPanelInto({ left: 0, top: 0, scale: 0 }, left, top, scale, width, height, w, h, pad);
}

// One LOG/preview pose: RBL frame -> user position, arc, size and opacity -> panel guard.
const POSE_OFFSET = [0, 0];
export function damageFxPanelPoseInto(out, frame, width, height, w, h, pad, prefs) {
  const originX = width * (prefs.damageFloatPositionX ?? 50) / 100, originY = height * (prefs.damageFloatPositionY ?? 50) / 100;
  const arc = (prefs.damageFloatArc ?? 100) / 100, position = frame.position, offset = POSE_OFFSET;
  damageFxScreenOffsetInto(offset, position[0], position[1], position[2]);
  const scale = frame.scale * (prefs.damageFloatScale ?? PANEL_DEFAULT_SCALE) / PANEL_DEFAULT_SCALE;
  fitDamageFxPanelInto(out, originX + offset[0] * arc, originY + (offset[1] - PANEL_ORIGIN[1]) * arc, scale, width, height, w, h, pad);
  out.originX = originX; out.originY = originY; out.opacity = frame.opacity * (prefs.damageFloatOpacity ?? 100) / 100;
  return out;
}
export function damageFxPanelPose(frame, { width, height, w = 0, h = 0, pad = 0, prefs = {} }) {
  return damageFxPanelPoseInto({ left: 0, top: 0, scale: 0, originX: 0, originY: 0, opacity: 0 }, frame, width, height, w, h, pad, prefs);
}

// The background offset is screen px (SpriteRenderer.js:86-87), so it is undone from the number's own scale.
function backgroundTransform(background, scale) {
  const s = Math.max(scale, .001);
  return `translate(-50%,-50%) translate(${background.offset[0] / s}px,${background.offset[1] / s}px)`;
}
function panelBox(node, background) {
  return { w: Math.max(node.offsetWidth || 0, Number(node.dataset.damageBackgroundWidth) || 0),
    h: Math.max(node.offsetHeight || 0, Number(node.dataset.damageBackgroundHeight) || 0),
    pad: background ? Math.abs(background.offset[1]) : 0 };
}

// Original digit masks and backdrop at texture px; every size comes from the node's transform. changed() re-sizes.
// track (optional) collects what the decoder already knows, like Damage.js:196-247 sizing its canvases from the frame:
// track.digits[i] = [w, h] (digits, or the one msg frame of a MISS), track.gap = px after each of them, track.bg = [w, h],
// track.text = { text, size } once a missing frame falls back to text.
export function mountDamageFxGlyphs(document, node, effect, changed, track = null) {
  const frame = damageFx(effect, 0);
  const fallback = (text, missing, fontSize = DIGIT_HEIGHT) => {
    node.textContent = text;
    node.style.fontSize = `${fontSize}px`;
    node.dataset.damageFallback = missing;
    if (track) { track.digits = null; track.text = { text, size: fontSize }; }
    changed();
  };
  node.style.color = `rgb(${frame.color.map(c => c * 255).join(',')})`;
  node.style.isolation = 'isolate'; node.style.minWidth = '0'; node.style.padding = '0'; node.style.gap = '0'; node.style.lineHeight = '1';
  // Damage.js:423-430: a MISS is one msg.spr frame where the digits would be, under the same colour. LUCKY has no frame yet.
  const sprite = frame.sprite;
  if (!sprite && !/^\d+$/.test(effect.text)) {
    fallback(effect.text, 'msg:4,5', SCALED_TEXT_HEIGHT);
    return null;
  }
  node.textContent = '';
  node.style.fontSize = `${DIGIT_HEIGHT}px`;
  node.style.display = 'inline-flex'; node.style.alignItems = 'center';
  const text = effect.text, count = sprite ? 1 : text.length; // one msg frame, or one frame per ASCII digit
  const gap = sprite ? 0 : DIGIT_PADDING; // Damage.js:427 takes the msg frame as it is; :438 pads after every digit
  if (track) { track.digits = Array(count).fill(null); track.gap = gap; track.text = null; }
  function glyphLoaded() {
    if (track?.digits) track.digits[this.dataset.index] = [this.naturalWidth, this.naturalHeight];
    changed();
  }
  function glyphFailed() {
    const file = sprite ?? `number-${text[this.dataset.index]}.png`;
    fallback(effect.text, missingFrame(file), sprite ? SCALED_TEXT_HEIGHT : DIGIT_HEIGHT);
  }
  for (let index = 0; index < count; index++) {
    const mask = document.createElement('span'), image = document.createElement('img');
    const file = sprite ?? `number-${text[index]}.png`, src = `${DAMAGE_ROOT}/${file}`;
    mask.style.cssText = `display:inline-block;flex:none;margin-right:${gap}px;font-size:0;background:currentColor;mask:url("${src}") center/100% 100% no-repeat`;
    image.src = src; image.alt = ''; image.style.cssText = 'display:block;mix-blend-mode:multiply'; // Damage.js:348-367 tints by multiplying, keeping dark pixels
    image.dataset.index = index;
    image.onload = glyphLoaded;
    image.onerror = glyphFailed;
    mask.append(image); node.append(mask);
  }
  if (!frame.background) return null;
  const bg = document.createElement('img');
  bg.src = `${DAMAGE_ROOT}/${frame.background.asset}`; bg.alt = '';
  // Damage.js:378,406: the backdrop frame is drawn under a grey multiplier. The frame is untinted, so this is the only darkening.
  bg.style.cssText = `position:absolute;left:50%;top:50%;z-index:-1;filter:brightness(${frame.background.color[0]});max-width:none`;
  bg.onload = () => {
    bg.style.width = `${bg.naturalWidth * frame.background.scale}px`;
    bg.style.height = `${bg.naturalHeight * frame.background.scale}px`;
    node.dataset.damageBackgroundWidth = String(bg.naturalWidth * frame.background.scale);
    node.dataset.damageBackgroundHeight = String(bg.naturalHeight * frame.background.scale);
    if (track) track.bg = [bg.naturalWidth * frame.background.scale, bg.naturalHeight * frame.background.scale];
    changed();
  };
  bg.onerror = () => fallback(effect.text, missingFrame(frame.background.asset));
  bg.style.transform = backgroundTransform(frame.background, frame.scale);
  node.append(bg);
  return { image: bg, offset: frame.background.offset };
}

// Settings preview keyframes for one effect inside a looping cycle, from the same pose the LOG renders.
export function damageFxPreviewFrames(node, effect, { width, height, prefs, start, cycle, background = null }) {
  const { duration } = damageFx(effect, 0), { w, h, pad } = panelBox(node, background);
  const numbers = [], backdrop = [];
  for (let i = 0; i <= 60; i++) {
    const pose = damageFxPanelPose(damageFx(effect, duration * i / 60), { width, height, w, h, pad, prefs });
    const offset = (start + duration * i / 60) / cycle;
    numbers.push({ offset, opacity: pose.opacity,
      transform: `translate(-50%,-50%) translate(${pose.left - pose.originX}px,${pose.top - pose.originY}px) scale(${pose.scale})` });
    if (background) backdrop.push({ offset, transform: backgroundTransform(background, pose.scale) });
  }
  const hidden = (frame, offset) => ({ ...frame, offset, opacity: 0 });
  const first = numbers[0], last = numbers.at(-1);
  return { numbers: [hidden(first, 0), hidden(first, first.offset), ...numbers, hidden(last, last.offset), hidden(last, 1)],
    backdrop: background ? [{ ...backdrop[0], offset: 0 }, ...backdrop, { ...backdrop.at(-1), offset: 1 }] : null };
}

// One numeric view with two destinations; a cue has one (layers()). The timeline owns all hit/hand/combo start times.
// Eye open: the number is drawn in the eye's GL scene (damage-fx-gl.mjs), as Legacy draws it: unclamped, uncapped, on its entity.
// project(entity, position) is supplied by the eye's scene; no entity table or guessed positions live here.
// track(entity, hold) is the eye's trackDamage: it writes the entity's place into the number's own hold (damage-fx-gl.mjs) and answers where it is drawn.
// Eye closed: the LOG panel's own DOM numbers below (not in Legacy: bounded, kept inside the panel by fitDamageFxPanel).
// Sizes follow Damage.js:196-247,300-460: a number's box is decided once, when it is built and when its own assets finish
// loading (digit and backdrop sizes come from the decoded PNGs, text from a canvas measure), never read back from layout.
// render() therefore only reads clocks/preferences and writes poses: no offsetWidth/Height, clientWidth/Height,
// getBoundingClientRect or getComputedStyle on a frame.
const DEFAULT_FAMILY = 'Tahoma, Arial, sans-serif';
const LOG_FAMILY = 'var(--damage-float-family, Tahoma, Arial, sans-serif)';
const MAX_NUMBERS = 36; // the LOG panel's own budget (two 18-number layers, kept from #567); the eye's scene has none, as Legacy
const DIRTY_PER_FRAME = 8; // numbers re-measured per frame after an outside style change; the rest wait for the next frame
const LAYER_MUTATIONS = { attributes: true, attributeFilter: ['style', 'class'], subtree: true };
const ROOT_MUTATIONS = { attributes: true, attributeFilter: ['style', 'class'] };

function observeWithResizeObserver(document, element, callback) {
  const Observer = document.defaultView?.ResizeObserver;
  if (!Observer) return () => {};
  const observer = new Observer(() => callback());
  observer.observe(element);
  return () => observer.disconnect();
}
// Style/class changes that nothing else announces (inline size, a class, an ancestor's CSS variable). Returns null without the API.
function observeWithMutationObserver(document, element, options, callback) {
  const Observer = document.defaultView?.MutationObserver;
  if (typeof Observer !== 'function') return null;
  const observer = new Observer(records => callback(records));
  observer.observe(element, options);
  return { records: () => observer.takeRecords(), stop: () => observer.disconnect() };
}
// Text widths come from a canvas context (Damage.js draws its msg textures the same way), never from the DOM.
function canvasTextMeter(document) {
  let context;
  return (text, font, size) => {
    context ??= document.createElement?.('canvas')?.getContext?.('2d') ?? false;
    if (context) context.font = font;
    return context?.measureText?.(text)?.width ?? [...text].length * size * .6; // no canvas (non-browser host): a plain estimate
  };
}

export function createDamageFxView({ document, now, requestFrame, logLayer, eyeLayer = () => null,
  project = () => null, track = null, settings = () => ({}), layers = () => ({ log: true, eye: false }),
  observeResize = (element, callback) => observeWithResizeObserver(document, element, callback),
  observeMutations = (element, options, callback) => observeWithMutationObserver(document, element, options, callback),
  measureText = canvasTextMeter(document), glFactory = globalThis.roOdinFxGl } = {}) {
  const active = [], containers = new Map(); // container -> { w, h, family, stop, mut }: the only per-layer cache
  const byNode = new Map(), dirtyQueue = [], rootWatch = []; // preallocated: a frame creates none of these
  let scheduled = false, fontKnown = false, fontFace, fontWeight, dirtyHead = 0; // fontFace/fontWeight: the preferences the boxes were last measured for
  function noteFont(prefs) { fontFace = prefs.damageFloatFont; fontWeight = prefs.damageFloatWeight; fontKnown = true; }
  const scene = createDamageFxGl({ document, project, track, observeResize, glFactory }); // the eye's numbers
  // removeAt closes the gap in place (Damage.js:557 splice(i, 1) without the array splice hands back); remove finds the index by a counted scan.
  function removeAt(index) {
    const item = active[index];
    item.node.remove();
    for (let n = index + 1; n < active.length; n++) active[n - 1] = active[n];
    active.length--;
    item.gone = true; byNode.delete(item.node);
    let shared = false;
    for (let n = 0; n < active.length; n++) if (active[n].container === item.container) { shared = true; break; }
    if (!shared) releaseContainer(item.container);
    if (!active.length) { document.fonts?.removeEventListener('loadingdone', invalidateFontBoxes); fontKnown = false; unwatchRoot(); }
  }
  const remove = item => { for (let n = 0; n < active.length; n++) if (active[n] === item) { removeAt(n); return; } };
  // One function for every frame (Renderer.js:347-348 binds its render once): requesting a frame builds no closure.
  function tick() { scheduled = false; render(now()); schedule(); }
  function schedule() {
    if (scheduled || !(active.length || scene.size())) return;
    scheduled = true;
    requestFrame(tick);
  }
  // Outside style changes mark the affected text numbers dirty; the next frame re-measures at most DIRTY_PER_FRAME of them.
  function markDirty(item) {
    if (item.dirty || item.gone || !item.track.text) return; // digits are images: their box never depends on CSS
    item.dirty = true; dirtyQueue.push(item);
  }
  function markAll() {
    for (const entry of containers.values()) entry.family = null; // a CSS variable on an ancestor can change the family too
    for (const item of active) markDirty(item);
  }
  function onMutations(records, container) {
    for (const record of records) {
      let node = record.target, item;
      while (node && node !== container && !(item = byNode.get(node))) node = node.parentNode;
      if (!item) { markAll(); break; } // the layer itself, <html>, <body> or something else around the numbers
      markDirty(item);
    }
    schedule();
  }
  function watchRoot() {
    if (rootWatch.length) return;
    for (const element of [document.documentElement, document.body]) {
      const watch = element && observeMutations(element, ROOT_MUTATIONS, records => onMutations(records, null));
      if (watch) rootWatch.push(watch);
    }
  }
  function unwatchRoot() {
    for (const watch of rootWatch) watch.stop();
    rootWatch.length = 0;
    for (const item of dirtyQueue) item.dirty = false;
    dirtyQueue.length = 0; dirtyHead = 0;
  }
  // The view's own style writes are recorded too; they are dropped so only outside changes ever reach the callback.
  const takeOutside = entry => { const records = entry.mut?.records(); if (records?.length) onMutations(records, entry.container); };
  const dropOwnWrites = entry => { entry.mut?.records(); };
  function measureDirty() {
    let budget = DIRTY_PER_FRAME;
    while (dirtyHead < dirtyQueue.length && budget > 0) {
      const item = dirtyQueue[dirtyHead++];
      item.dirty = false;
      if (item.gone) continue;
      sizeBox(item); budget--;
    }
    if (dirtyHead === dirtyQueue.length) { dirtyQueue.length = 0; dirtyHead = 0; }
  }
  // The layer's size is read when its first number arrives and again when it is resized (ResizeObserver runs after layout).
  function trackContainer(container) {
    if (containers.has(container)) return;
    const entry = { w: container.clientWidth, h: container.clientHeight, family: null, stop: null, mut: null, container };
    entry.stop = observeResize(container, () => {
      entry.w = container.clientWidth; entry.h = container.clientHeight;
      for (const item of active) if (item.container === container && item.track.text) sizeBox(item); // a resize can restyle text size
      schedule();
    });
    entry.mut = observeMutations(container, LAYER_MUTATIONS, records => onMutations(records, container));
    containers.set(container, entry);
  }
  function releaseContainer(container) {
    containers.get(container)?.stop?.();
    containers.get(container)?.mut?.stop();
    containers.delete(container);
  }
  const fontOf = (item, size) => {
    const entry = containers.get(item.container);
    if (entry && entry.family === null) {
      const css = document.defaultView?.getComputedStyle?.(item.container)?.getPropertyValue?.('--damage-float-family')?.trim();
      entry.family = css || DEFAULT_FAMILY; // resolved on creation and on a font change, never on a frame
    }
    return `${item.weight} ${size}px ${entry?.family ?? DEFAULT_FAMILY}`;
  };
  // Text size is what the node actually computes (a stylesheet or the app may override the inline size). Read at the event
  // points only (creation, asset fallback, resize, preference change, loadingdone), never on a frame.
  const textSizeOf = item => {
    const px = parseFloat(document.defaultView?.getComputedStyle?.(item.node)?.fontSize);
    return px > 0 ? px : item.track.text.size;
  };
  // The glyph box: digits are the decoded PNGs plus DIGIT_PADDING (Damage.js:308,436); text is measured once per font.
  function sizeBox(item) {
    const { track, background } = item;
    let w = 0, h = 0;
    if (track.text) {
      const size = textSizeOf(item);
      w = measureText(track.text.text, fontOf(item, size), size); h = size;
    } else {
      for (const size of track.digits ?? []) { w += (size?.[0] ?? 0) + track.gap; h = Math.max(h, size?.[1] ?? 0); }
    }
    const box = item.box ??= { w: 0, h: 0, pad: 0 }; // updated in place: re-measuring a dirty number allocates nothing
    box.w = Math.max(w, track.bg?.[0] ?? 0); box.h = Math.max(h, track.bg?.[1] ?? 0); box.pad = background ? Math.abs(background.offset[1]) : 0;
  }
  function applyFont(item, prefs) {
    item.weight = String(prefs.damageFloatWeight ?? 800);
    if (item.node.style.fontWeight !== item.weight) item.node.style.fontWeight = item.weight;
    if (item.node.style.fontFamily !== LOG_FAMILY) item.node.style.fontFamily = LOG_FAMILY;
  }
  // A face change can only move text boxes: digits are images. Preference polls and loadingdone land here, not a frame read.
  function invalidateFontBoxes() {
    const prefs = settings();
    containers.forEach(takeOutside);
    for (const entry of containers.values()) entry.family = null;
    for (const item of active) { applyFont(item, prefs); if (item.track.text) sizeBox(item); }
    containers.forEach(dropOwnWrites);
    schedule();
  }
  // Damage.js:543-660: one loop draws the list. Poses come from known sizes only; the writes are the whole frame.
  function render(t) {
    const flags = layers();
    // Eye closed: its numbers have no scene to live in; they and every texture go now, so no frame work or cache outlives the eye.
    if (!flags.eye) scene.clear(); else scene.render(t);
    if (!active.length) return; // only the eye's numbers are alive: the LOG panel below has nothing to pose, so the frame builds nothing
    const prefs = settings();
    // Every pose is the number's own (item.frame, item.pose), overwritten in place; the list shrinks from its end (Damage.js:557).
    for (let n = active.length - 1; n >= 0; n--) {
      const item = active[n];
      damageFxInto(item.frame, item.effect, t - item.t);
      if (!item.frame.visible && t >= item.t) removeAt(n);
    }
    if (!fontKnown || prefs.damageFloatFont !== fontFace || prefs.damageFloatWeight !== fontWeight) { noteFont(prefs); invalidateFontBoxes(); }
    if (dirtyQueue.length) measureDirty();
    const show = flags.log && prefs.damageFloatsEnabled !== false;
    let wrote = false;
    // Only a value that changed is written: left/top/scale are one transform, opacity its own property, visibility and the backdrop on change.
    for (let n = 0; n < active.length; n++) {
      const item = active[n], frame = item.frame, pose = item.pose, style = item.node.style;
      if (!(show && frame.visible)) {
        if (item.hidden !== true) { style.visibility = 'hidden'; item.hidden = true; wrote = true; }
        continue;
      }
      const entry = containers.get(item.container), box = item.box;
      damageFxPanelPoseInto(pose, frame, entry.w || 390, entry.h || 320, box?.w ?? 0, box?.h ?? 0, box?.pad ?? 0, prefs);
      if (item.hidden !== false) { style.visibility = ''; item.hidden = false; wrote = true; }
      if (pose.left !== item.left || pose.top !== item.top || pose.scale !== item.scale) {
        item.left = pose.left; item.top = pose.top; item.scale = pose.scale;
        style.transform = `translate(${pose.left}px,${pose.top}px) translate(-50%,-50%) scale(${pose.scale})`; wrote = true;
      }
      if (pose.opacity !== item.opacity) { item.opacity = pose.opacity; style.opacity = pose.opacity; wrote = true; }
      if (item.background && pose.scale !== item.backdropScale) {
        item.backdropScale = pose.scale; item.background.image.style.transform = backgroundTransform(item.background, pose.scale); wrote = true;
      }
    }
    if (wrote) containers.forEach(dropOwnWrites); // the view's own writes are the only ones to drop: no write, nothing recorded
  }
  function onCue(cue) {
    const effect = damageFxForCue(cue);
    if (!effect || cue.historical || cue.late) return;
    const flags = layers();
    for (const [layer, container] of [['log', flags.log && logLayer()], ['eye', flags.eye && eyeLayer()]]) {
      if (!container || (layer === 'log' && settings().damageFloatsEnabled === false)) continue;
      if (layer === 'eye') { scene.add(effect, cue.t, container); continue; } // Damage.add: built once, drawn by the frame loop
      // Damage.js:566-571 replaces the previous title on the same entity, not an unrelated target's title.
      if (effect.type === 'combo' || effect.type === 'blueCombo') {
        for (const old of active.slice()) if (old.layer === layer && old.effect.entity === effect.entity &&
          (old.effect.type === 'combo' || old.effect.type === 'blueCombo')) remove(old);
      }
      while (active.length >= MAX_NUMBERS) remove(active[0]);
      const node = document.createElement('span');
      // A hit on a PC reads as its own kind; its title motion, if any, stays visible in the type (Damage.js:338-341).
      const type = effect.enemy && (effect.type === 'damage' || effect.type === 'critical') ? 'enemy' : effect.type;
      const kind = type === 'combo' && effect.final ? 'total' : type === 'damage' ? 'segment' : type;
      node.className = `damage-fx-number ${kind}`;
      node.textContent = effect.text;
      Object.assign(node.dataset, { damageText: effect.text, damageKind: kind, damageType: type, damageEntity: String(effect.entity),
        combatEventId: cue.eventId ?? '', hitIndex: String(cue.segment ?? 0), damageLayer: layer });
      node.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;white-space:nowrap;text-shadow:0 1px 1px #000'; // left/top stay 0: the pose is one transform
      node.setAttribute('aria-label', effect.text);
      if (!active.length) { noteFont(settings()); document.fonts?.addEventListener('loadingdone', invalidateFontBoxes); watchRoot(); }
      trackContainer(container);
      const item = { node, container, effect, t: cue.t, layer, background: null, box: null, track: { digits: null, text: null, bg: null }, weight: '800', dirty: false, gone: false,
        frame: createDamageFxPose(), pose: { left: 0, top: 0, scale: 0, originX: 0, originY: 0, opacity: 0 },
        hidden: null, left: NaN, top: NaN, scale: NaN, opacity: NaN, backdropScale: NaN }; // the last values written: NaN/null = nothing written yet
      // The RBL start pose, written once with the number; the frames' own values live in item.frame and the transform, never in a per-frame dataset write.
      damageFxInto(item.frame, effect, 0);
      node.dataset.damagePosition = item.frame.position.join(','); node.dataset.damageScale = String(item.frame.scale);
      applyFont(item, settings());
      item.background = mountDamageFxGlyphs(document, node, effect, () => { sizeBox(item); schedule(); }, item.track);
      active.push(item); byNode.set(node, item);
      container.append(node);
      sizeBox(item); // decided here (attached, so its computed font is real); asset completion decides it again, a frame never does
    }
    schedule(); // Damage.js:480-491: adding only queues; the frame loop draws it
  }
  // clear is Damage.free (every number, both destinations). prepareEye / releaseEye bracket an open eye: Damage.init, and nothing kept after it.
  return { onCue, render, clear() { for (const item of active.slice()) remove(item); scene.free(); }, size: () => active.length + scene.size(),
    prepareEye: () => scene.prepare(), releaseEye: () => scene.clear(), eyeStats: () => scene.stats() };
}
