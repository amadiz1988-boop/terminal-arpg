// G8L-94 tails: prompt 10/29; roBrowser EntityRender waits for SPR/ACT readiness.
// Reuse the DOM fixture, drive image events and rAF delivery explicitly (no screenshots or sleeps).
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { fixture } from './odin-eye-fixture';
import { mutateOdinSource } from '../../scripts/lib/odin-eye-fix-mutation.mjs';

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
  vm.runInContext(readFileSync(new URL('../../ops/ro-stack/dashboard/odin-eye-post.js', import.meta.url), 'utf8'), ctx);
  vm.runInContext(readFileSync(new URL('../../ops/ro-stack/dashboard/odin-eye-damage.js', import.meta.url), 'utf8'), ctx);
  vm.runInContext(readFileSync(new URL('../../ops/ro-stack/dashboard/odin-eye-text.js', import.meta.url), 'utf8'), ctx);
  const file = new URL('../../ops/ro-stack/dashboard/odin-eye.js', import.meta.url);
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


describe('G8L-94 tails hidden close', () => {
  it.each(['document', 'resize', 'frame'])('finishes a %s-hidden close before visibility returns or a pending frame can revive it', (via) => {
    const p = tailsPage();
    const settle = () => { for (let i = 0; i < 2000 && p.button.disabled; i++) p.step(100); };
    p.button.click(); p.render();
    expect(p.panel.style.filter).toBe('url(#odinEyeRipple)');
    expect(p.body.children.some(c => c.className === 'odin-eye-post')).toBe(true);
    settle(); p.button.click(); settle(); p.button.click(); p.render(); // 三段（12/01）：半開 → 全開 → 關；R4b（12/05）：每段過場跑完才收下一下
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
    p.step(400); // R5（中控 12/05 裁定 1b）：距上一下（關眼那下）未滿 0.4 s 的點擊不算；停手 0.4 s 再按
    p.button.click();
    expect(p.snapshot()).toMatchObject({ phase: 'open', running: true, queued: 1, pressed: 'true', mode: 'open' });
    }, 20_000); // R4b：等兩段過場跑完（假時鐘），負載下不吃 5 s 預設
});
