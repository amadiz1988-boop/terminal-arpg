import { damageFx, damageFxForCue } from './damage-fx.mjs';
export { damageFx } from './damage-fx.mjs';

// Flat-panel projection guard shared by the LOG and its settings preview, never the world-space eye.
// Preserve the existing app.js panel inset; fitting glyphs does not change the RBL effect or user preferences.
export function fitDamageFxPanel(left, top, scale, width, height, w, h) {
  const inset = 5, roomX = Math.max(0, width - inset * 2), roomY = Math.max(0, height - inset * 2);
  scale = Math.min(scale, w ? roomX / w : scale, h ? roomY / h : scale);
  left = Math.max(inset + w * scale / 2, Math.min(width - inset - w * scale / 2, left));
  top = Math.max(inset + h * scale / 2, Math.min(height - inset - h * scale / 2, top));
  return { left, top, scale };
}

// One bounded numeric view, shared by LOG and the eye. The timeline owns all hit/hand/combo start times.
// project(entity, position) is supplied by the eye's scene; no entity table or guessed positions live here.
export function createDamageFxView({ document, now, requestFrame, logLayer, eyeLayer = () => null,
  project = () => null, settings = () => ({}), layers = () => ({ log: true, eye: false }) } = {}) {
  const active = [];
  let scheduled = false;
  const root = '/ro/client/damage';
  const remove = item => { item.node.remove(); active.splice(active.indexOf(item), 1); };
  function fallback(node, text, missing) {
    node.textContent = text;
    node.dataset.damageFallback = missing;
    render(now());
  }
  function decorate(node, effect) {
    const frame = damageFx(effect, 0);
    node.style.color = `rgb(${frame.color.map(c => c * 255).join(',')})`;
    if (!/^\d+$/.test(effect.text) || effect.type === 'blueCombo') {
      fallback(node, effect.text, effect.type === 'blueCombo' ? 'bluemsg:3' : effect.type === 'miss' ? 'msg:0' : 'msg:4,5');
      return;
    }
    node.textContent = '';
    for (const digit of effect.text) {
      const mask = document.createElement('span'), image = document.createElement('img');
      const src = `${root}/number-${digit}.png`;
      mask.style.cssText = `display:inline-block;background:currentColor;mask:url("${src}") center/100% 100% no-repeat`;
      image.src = src; image.alt = ''; image.style.cssText = 'visibility:hidden;vertical-align:middle';
      image.onload = () => render(now());
      image.onerror = () => fallback(node, effect.text, `number:${digit}`);
      mask.append(image); node.append(mask);
    }
    if (frame.background) {
      const bg = document.createElement('img');
      bg.src = `${root}/${frame.background.asset}`; bg.alt = '';
      bg.style.cssText = 'position:absolute;left:50%;top:50%;z-index:-1;filter:brightness(.66);max-width:none';
      bg.onload = () => {
        bg.style.width = `${bg.naturalWidth * frame.background.scale}px`;
        bg.style.height = `${bg.naturalHeight * frame.background.scale}px`;
        node.dataset.damageBackgroundWidth = String(bg.naturalWidth * frame.background.scale);
        node.dataset.damageBackgroundHeight = String(bg.naturalHeight * frame.background.scale + Math.abs(frame.background.offset[1]) * 2);
        render(now());
      };
      bg.onerror = () => fallback(node, effect.text, 'msg:3');
      bg.style.transform = `translate(-50%,-50%) translate(${frame.background.offset[0]}px,${frame.background.offset[1]}px)`;
      node.append(bg);
    }
  }
  function schedule() {
    if (scheduled || !active.length) return;
    scheduled = true;
    requestFrame(() => { scheduled = false; render(now()); schedule(); });
  }
  function render(t) {
    const flags = layers(), prefs = settings();
    for (const item of active.slice()) {
      const frame = damageFx(item.effect, t - item.t);
      if (!frame.visible && t >= item.t) { remove(item); continue; }
      const enabled = item.layer === 'eye' ? flags.eye : flags.log && prefs.damageFloatsEnabled !== false;
      const anchor = item.layer === 'eye' ? project(item.effect.entity, frame.position) : null;
      if (item.layer === 'eye' && !anchor) { item.node.style.visibility = 'hidden'; continue; }
      item.node.style.visibility = enabled && frame.visible ? '' : 'hidden';
      const width = item.container.clientWidth || 390, height = item.container.clientHeight || 320;
      const arc = (prefs.damageFloatArc ?? 100) / 100;
      const [x, y, z] = frame.position;
      const originX = width * (prefs.damageFloatPositionX ?? 50) / 100;
      const originY = height * (prefs.damageFloatPositionY ?? 50) / 100;
      // Only LOG is a projection onto a configurable flat panel. The eye projects world offsets in its scene.
      let left = anchor?.x ?? originX + (x - y) * 8 * arc,
        top = anchor?.y ?? originY - z * 8 * arc,
        scale = frame.scale * (item.layer === 'eye' ? 1 : (prefs.damageFloatScale ?? 100) / 100);
      if (item.layer === 'log') {
        // Preserve the LOG's existing panel boundary guard, not a second effect trajectory.
        // Large user scales/native glyphs fit the viewport; the world projection never changes size or anchor.
        const w = Math.max(item.node.offsetWidth || 0, Number(item.node.dataset.damageBackgroundWidth) || 0),
          h = Math.max(item.node.offsetHeight || 0, Number(item.node.dataset.damageBackgroundHeight) || 0);
        ({ left, top, scale } = fitDamageFxPanel(left, top, scale, width, height, w, h));
      }
      item.node.style.left = `${left}px`;
      item.node.style.top = `${top}px`;
      item.node.style.transform = `translate(-50%,-50%) scale(${scale})`;
      item.node.style.opacity = String(frame.opacity * (item.layer === 'eye' ? 1 : (prefs.damageFloatOpacity ?? 100) / 100));
      item.node.dataset.damagePosition = frame.position.join(',');
      item.node.dataset.damageScale = String(frame.scale);
      item.node.style.fontWeight = String(item.layer === 'eye' ? 800 : prefs.damageFloatWeight ?? 800);
      item.node.style.fontFamily = item.layer === 'eye' ? 'Tahoma, Arial, sans-serif' : 'var(--damage-float-family, Tahoma, Arial, sans-serif)';
    }
  }
  function onCue(cue) {
    const effect = damageFxForCue(cue);
    if (!effect || cue.historical || cue.late) return;
    const flags = layers();
    for (const [layer, container] of [['log', flags.log && logLayer()], ['eye', flags.eye && eyeLayer()]]) {
      if (!container || (layer === 'log' && settings().damageFloatsEnabled === false)) continue;
      // Damage.js:566-571 replaces the previous title on the same entity, not an unrelated target's title.
      if (effect.type === 'combo' || effect.type === 'blueCombo') {
        for (const old of active.slice()) if (old.layer === layer && old.effect.entity === effect.entity &&
          (old.effect.type === 'combo' || old.effect.type === 'blueCombo')) remove(old);
      }
      while (active.length >= 36) remove(active[0]); // two existing 18-number layer budgets
      const node = document.createElement('span');
      const kind = effect.type === 'critical' ? 'critical' : effect.type === 'combo' && effect.final ? 'total' : effect.type === 'damage' ? 'segment' : effect.type;
      node.className = `damage-fx-number ${kind}`;
      node.textContent = effect.text;
      Object.assign(node.dataset, { damageText: effect.text, damageKind: kind, damageType: effect.type, damageEntity: String(effect.entity),
        combatEventId: cue.eventId ?? '', hitIndex: String(cue.segment ?? 0), damageLayer: layer });
      node.style.cssText = 'position:absolute;pointer-events:none;white-space:nowrap;isolation:isolate;line-height:1;text-shadow:0 1px 1px #000';
      node.setAttribute('aria-label', effect.text);
      decorate(node, effect);
      active.push({ node, container, effect, t: cue.t, layer });
      container.append(node);
    }
    render(now()); schedule();
  }
  return { onCue, render, clear() { for (const item of active.slice()) remove(item); }, size: () => active.length };
}
