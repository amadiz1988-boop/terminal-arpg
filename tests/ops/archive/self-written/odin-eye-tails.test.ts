// G8L-94 tails: prompt 10/29; roBrowser EntityRender waits for SPR/ACT readiness.
// Reuse the DOM fixture, drive image events and rAF delivery explicitly (no screenshots or sleeps).
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { fixture } from '../../odin-eye-fixture';
import { mutateOdinSource } from '../../../../scripts/lib/odin-eye-fix-mutation.mjs';

function tailsPage(extra: Record<string, unknown> = {}) {
  const p = fixture();
  class Image {
    static requested = new Map<string, Image>();
    onload?: () => void;
    onerror?: () => void;
    set src(src: string) { Image.requested.set(src, this); }
  }
  const document = { ...p.document, removeEventListener: (name: string) => p.listeners.delete(name) };
  const ctx = vm.createContext({ ...p.globals, Image });
  vm.runInContext(readFileSync(new URL('../../../../ops/ro-stack/dashboard/odin-eye-post.js', import.meta.url), 'utf8'), ctx);
  vm.runInContext(readFileSync(new URL('../../../../ops/ro-stack/dashboard/odin-eye-damage.js', import.meta.url), 'utf8'), ctx);
  vm.runInContext(readFileSync(new URL('../../../../ops/ro-stack/dashboard/odin-eye-text.js', import.meta.url), 'utf8'), ctx);
  const file = new URL('../../../../ops/ro-stack/dashboard/odin-eye.js', import.meta.url);
  vm.runInContext(mutateOdinSource(readFileSync(file, 'utf8'), file.pathname), ctx);
  const eye = ctx.roOdinEye.mount({ ...p.options, document, ...extra });
  const snapshot = () => ({
    phase: eye.state().phase, running: eye.state().running, queued: p.frames.size,
    pressed: p.button.getAttribute('aria-pressed'), mode: p.win.dataset.odinEye ?? null,
    missing: p.calls.some(([k, a]) => k === 'fillText' && a[0] === '職業外觀製作中'),
    hero: p.calls.filter(([k, a]) => k === 'drawImage' && a[0] instanceof Image).length,
  });
  const render = () => { p.calls.length = 0; p.step(); return snapshot(); };
  return { ...p, document, eye, Image, snapshot, render };
}
const tailsHero = { layers: { body: { src: '/body.png' }, hair: { frontSrc: '/hair.png' } } };

describe('G8L-94 tails material readiness', () => {
  it.each(['body', 'hair'])('waits for %s load without a missing-appearance frame, then draws ready layers', (last) => {
    const p = tailsPage({ hero: () => tailsHero });
    p.button.click();
    const sequence = [p.render()];
    const first = last === 'body' ? '/hair.png' : '/body.png';
    p.Image.requested.get(first)!.onload!();
    sequence.push(p.render());
    p.Image.requested.get(`/${last}.png`)!.onload!();
    sequence.push(p.render());
    expect(sequence.map(s => [s.pressed, s.mode, s.missing, s.hero])).toEqual([
      ['true', 'open', false, 0], ['true', 'open', false, 0], ['true', 'open', false, 2],
    ]);
  });

  it.each(['body', 'hair'])('shows missing appearance only after %s errors, even if the other layer is pending', (failed) => {
    const p = tailsPage({ hero: () => tailsHero });
    p.button.click();
    expect(p.render()).toMatchObject({ missing: false, hero: 0 });
    p.Image.requested.get(`/${failed}.png`)!.onerror!();
    expect(p.render()).toMatchObject({ missing: true, hero: 0 });
    p.Image.requested.get(failed === 'body' ? '/hair.png' : '/body.png')!.onload!();
    expect(p.render()).toMatchObject({ missing: true, hero: 0 });
  });

  it.each(['ready', 'missing', 'rejected'])('waits for manifest preparation before deciding %s appearance', async (outcome) => {
    let resolve!: () => void, reject!: (error: Error) => void;
    const prepared = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
    let hero: typeof tailsHero | null = null;
    const p = tailsPage({ prepareHero: () => prepared, hero: () => hero });
    p.button.click();
    const pending = [p.render(), p.render()];
    expect(pending.map(s => [s.mode, s.missing, s.hero])).toEqual([
      ['open', false, 0], ['open', false, 0],
    ]);
    if (outcome === 'ready') hero = tailsHero;
    if (outcome === 'rejected') reject(new Error('manifest unavailable')); else resolve();
    await prepared.catch(() => {});
    // Drain the finite preparation promise chain; no timer or wall-clock dependency.
    for (let i = 0; i < 8; i++) await Promise.resolve();
    expect(p.render()).toMatchObject({ missing: outcome !== 'ready', hero: 0 });
    if (outcome === 'ready') {
      for (const img of p.Image.requested.values()) img.onload!();
      expect(p.render()).toMatchObject({ missing: false, hero: 2 });
    }
  });
});

describe('G8L-94 tails hidden close', () => {
  it.each(['document', 'resize', 'frame'])('finishes a %s-hidden close before visibility returns or a pending frame can revive it', (via) => {
    const p = tailsPage();
    p.button.click(); p.render();
    expect(p.panel.style.filter).toBe('url(#odinEyeRipple)');
    expect(p.body.children.some(c => c.className === 'odin-eye-post')).toBe(true);
    p.button.click(); p.button.click(); p.render(); // 三段（12/01）：半開 → 全開 → 關，舊的「再按一次關」＝連按兩下
    expect(p.snapshot()).toMatchObject({ phase: 'closing', pressed: 'false', mode: 'closing', queued: 1 });
    expect(p.log.style.maskImage).not.toBe('');
    if (via === 'document') { p.document.visibilityState = 'hidden'; p.listeners.get('visibilitychange')!(); }
    else if (via === 'resize') { p.log.offsetWidth = 0; p.resize(); }
    else { p.document.visibilityState = 'hidden'; p.render(); } // a frame reads no layout, only the document state
    const closed = p.snapshot();
    expect(closed).toMatchObject({ phase: 'closed', running: false, queued: 0, pressed: 'false', mode: null });
    expect(p.log.style.maskImage).toBe('');
    expect(p.log.style.webkitMaskImage).toBe('');
    expect(p.panel.style.filter).toBe('');
    expect(p.win.style.transform).toBe('');
    expect(p.win.classList.contains('odin-eye-open')).toBe(false);
    expect(p.win.children.filter(c => c.tagName === 'canvas').every(c => c.hidden)).toBe(true);
    expect(p.body.children.some(c => c.className === 'odin-eye-post' || c.tagName === 'svg')).toBe(false);
    p.document.visibilityState = 'visible'; p.log.offsetWidth = 390;
    p.listeners.get('visibilitychange')?.(); p.resize();
    expect(p.render()).toEqual(closed);
    expect(p.render()).toEqual(closed);
    p.button.click();
    expect(p.snapshot()).toMatchObject({ phase: 'open', running: true, queued: 1, pressed: 'true', mode: 'open' });
  });
});
