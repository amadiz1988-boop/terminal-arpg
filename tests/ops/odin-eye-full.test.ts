// G8L-211 奧丁之眼「全開」（12/01 使用者核可）：按鈕三段、全開覆蓋整窗、主角置中、戰鬥訊息窗、關眼不跑 rAF。
// 用既有的 DOM／畫布替身與手動時鐘（不睡、不截圖）；只讀公開入口（按鈕、state()、field()、DOM）。
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { Element, fixture } from './odin-eye-fixture';

// 戰鬥訊息窗複製 LOG 列（瀏覽器 Node.cloneNode）；替身補上同名方法。
(Element.prototype as unknown as { cloneNode: () => Element }).cloneNode = function cloneNode(this: Element) {
  const c = new Element(this.tagName, this.calls); c.className = this.className; c.textContent = this.textContent; return c;
};

// 瀏覽器元素才有的屬性（產品寫入 title／scrollTop）：替身是普通物件，讀回來即可。
const dom = (e: Element) => e as Element & { title?: string; scrollTop?: number; scrollHeight?: number };

function page(more = {}) {
  const p = fixture();
  const stats = p.element('div'); stats.className = 'window hunt-stats-window'; stats.offsetHeight = 177; p.panel.append(stats);
  let raf = 0;
  const options = { ...p.options, ...more, stats, requestAnimationFrame: (f: () => void) => { raf++; return p.options.requestAnimationFrame(f); } };
  const ctx = vm.createContext({ ...p.globals });
  for (const file of ['odin-eye-post.js', 'odin-eye-damage.js', 'odin-eye-text.js', 'odin-eye.js'])
    vm.runInContext(readFileSync(new URL(`../../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), ctx);
  const eye = ctx.roOdinEye.mount(options);
  const run = (ms: number, frames = 1) => { for (let i = 0; i < frames; i++) p.step(ms); };
  const battle = () => p.panel.children.find(c => c.classList.contains('odin-eye-battle')) ?? null;
  const row = (text: string, cls = 'event') => { const r = p.element('div'); r.className = cls; r.textContent = text; return r; };
  const observe = (nodes: Element[]) => { for (const o of p.observers()) o([{ addedNodes: nodes }]); };
  return { ...p, eye, stats, run, battle, row, observe, rafCalls: () => raf };
}

describe('奧丁之眼三段按鈕', () => {
  it('每次改層級都告訴頁面（怪群只在全開時來）：開著的層級重整後也說', () => {
    const levels: number[] = [];
    const p = page({ onLevel: (level: number) => levels.push(level) });
    p.button.click(); p.run(80, 40); expect(levels).toEqual([1]);
    p.button.click(); p.run(80, 60); expect(levels).toEqual([1, 2]);
    p.button.click(); p.run(80, 20); expect(levels).toEqual([1, 2, 0]);
  }, 20_000);

  it('關 → 半開 → 全開 → 反向復原 → 關；每段都走過場不跳格', () => {
    const p = page();
    expect(p.eye.state()).toMatchObject({ level: 'closed', phase: 'closed', running: false });
    p.button.click();
    expect(p.eye.state()).toMatchObject({ level: 'half', phase: 'open' });
    expect(dom(p.button).title).toBe('全開奧丁之眼');
    p.run(80, 40);
    const half = p.eye.state().shown;
    expect(half).toBeCloseTo(p.eye.field().revealRatio, 5); // 半開穩態＝原本的四成

    p.button.click();
    expect(p.eye.state()).toMatchObject({ level: 'full', phase: 'open', battle: true });
    expect(dom(p.button).title).toBe('關閉奧丁之眼');
    expect(p.win.classList.contains('odin-eye-full')).toBe(true);
    p.run(0, 1);
    expect(p.eye.state().shown).toBeCloseTo(half, 5); // 按下當下沒有跳格
    const climb: number[] = [];
    for (let i = 0; i < 12; i++) { p.run(150); climb.push(p.eye.state().shown); }
    expect(climb.some(v => v > half && v < 1)).toBe(true); // 中途有部分崩解（漸進）
    for (let i = 1; i < climb.length; i++) expect(climb[i]).toBeGreaterThanOrEqual(climb[i - 1]);
    p.run(80, 60);
    expect(p.eye.state().shown).toBe(1);

    p.button.click();
    expect(p.eye.state()).toMatchObject({ phase: 'closing', open: false, battle: false });
    expect(p.battle()).toBeNull(); // 戰鬥訊息窗只在全開存在
    p.run(300);
    const mid = p.eye.state().shown;
    expect(mid).toBeLessThan(1); // 反向動畫中
    expect(mid).toBeGreaterThan(0);
    p.run(80, 12);
    expect(p.eye.state()).toMatchObject({ level: 'closed', phase: 'closed', running: false, shown: 0 });
    expect(p.win.classList.contains('odin-eye-full')).toBe(false);
    expect(p.log.style.maskImage).toBe('');

    p.button.click(); // 關完再按：回到半開，不是全開
    expect(p.eye.state().level).toBe('half');
  }, 20_000); // 每支開眼要建距離場與四張貼圖（約 1.5 s）；負載下不吃 5 s 預設

  it('全開關到一半再按：不收（R4b 取消 #566 反向），照樣關完', () => {
    const p = page();
    p.button.click(); p.run(80, 40); p.button.click(); p.run(80, 60);
    p.button.click(); p.run(200);
    const back = p.eye.state().shown;
    p.button.click(); p.run(0, 1);
    expect(p.eye.state()).toMatchObject({ phase: 'closing', open: false, battle: false });
    p.run(80, 1);
    expect(p.eye.state().shown).toBeLessThan(back); // 繼續反向，沒有回頭
    p.run(80, 12);
    expect(p.eye.state()).toMatchObject({ level: 'closed', phase: 'closed', shown: 0 });
  }, 20_000); // 每支開眼要建距離場與四張貼圖（約 1.5 s）；負載下不吃 5 s 預設
});

// R4b（使用者 12/05「觸發後一定要等動畫跑完才可以再按」）：正常循環 關→半開→全開→關 三段，每段過場跑完前按鈕不收。
// 期望出處：中控 R4b／R4b 更正；變淡沿用 game-glass.css:164 button:disabled。舊行為（#566）是過場中再按就反向／跳下一段。
describe('R4b 過場跑完才收下一下', () => {
  const settle = (p: ReturnType<typeof page>) => { let n = 0; while (p.button.disabled && n < 2000) { p.run(16); n++; } return n * 16; };
  const opened = () => { const p = page(); p.button.click(); settle(p); return p; };
  const fullOpened = () => { const p = opened(); p.button.click(); settle(p); return p; };

  it('① 關→半開：過場中按無效，跑完按進全開', () => {
    const p = page();
    p.button.click(); p.run(80, 5);
    expect(p.button.disabled).toBe(true); // 看得出暫時不能按
    p.button.click();
    expect(p.eye.state()).toMatchObject({ level: 'half', phase: 'open', battle: false });
    const waited = settle(p);
    expect(waited).toBeGreaterThan(0);
    expect(p.eye.state().level).toBe('half');
    p.button.click();
    expect(p.eye.state()).toMatchObject({ level: 'full', phase: 'open', battle: true });
  }, 20_000);

  it('② 半開→全開：過場中按無效，跑完按才關', () => {
    const p = opened();
    expect(p.button.disabled).toBe(false);
    p.button.click(); p.run(400);
    expect(p.button.disabled).toBe(true);
    p.button.click();
    expect(p.eye.state()).toMatchObject({ level: 'full', phase: 'open', battle: true });
    settle(p);
    expect(p.eye.state().shown).toBe(1);
    p.button.click();
    expect(p.eye.state()).toMatchObject({ phase: 'closing', open: false });
  }, 20_000);

  it('③ 全開→關：過場中按無效（不重開），跑完按回到半開', () => {
    const p = fullOpened();
    p.button.click(); p.run(300);
    expect(p.button.disabled).toBe(true);
    p.button.click();
    expect(p.eye.state()).toMatchObject({ phase: 'closing', open: false });
    expect(p.button.getAttribute('aria-pressed')).toBe('false');
    settle(p);
    expect(p.eye.state()).toMatchObject({ level: 'closed', phase: 'closed', running: false });
    p.button.click();
    expect(p.eye.state()).toMatchObject({ level: 'half', phase: 'open' });
  }, 20_000);

  it('沒有 rAF（不播動畫）時不上鎖：每下間隔 0.4 s 照常進下一段（R5 1b：未滿 0.4 s 的連按不算）', () => {
    const p = fixture();
    const ctx = vm.createContext({ ...p.globals });
    for (const file of ['odin-eye-post.js', 'odin-eye-damage.js', 'odin-eye-text.js', 'odin-eye.js'])
      vm.runInContext(readFileSync(new URL(`../../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), ctx);
    const eye = ctx.roOdinEye.mount({ ...p.options, requestAnimationFrame: undefined });
    p.button.click();
    expect(p.button.disabled).toBe(false);
    p.step(400); p.button.click();
    expect(eye.state().level).toBe('full');
    p.step(400); p.button.click();
    expect(eye.state()).toMatchObject({ open: false, phase: 'closing' });
    expect(p.button.disabled).toBe(false);
  }, 20_000);

  it('頁面隱藏（動畫被跳過）立刻解鎖，不卡死：開眼與關眼過場都一樣', () => {
    const p = page();
    p.button.click(); p.run(80, 2);
    expect(p.button.disabled).toBe(true);
    p.document.visibilityState = 'hidden'; p.listeners.get('visibilitychange')!();
    expect(p.button.disabled).toBe(false); // 沒有下一幀也解鎖
    p.document.visibilityState = 'visible'; p.listeners.get('visibilitychange')!();
    p.run(400); // R5 1b：距開眼那下未滿 0.4 s 的點擊不算
    p.button.click();
    expect(p.eye.state().level).toBe('full');
    settle(p); p.button.click(); p.run(80, 2);
    expect(p.button.disabled).toBe(true);
    p.document.visibilityState = 'hidden'; p.listeners.get('visibilitychange')!();
    expect(p.button.disabled).toBe(false);
    expect(p.eye.state().phase).toBe('closed');
    p.document.visibilityState = 'visible';
    p.run(400); // R5 1b
    p.button.click();
    expect(p.eye.state()).toMatchObject({ level: 'half', phase: 'open' });
  }, 20_000);
});

describe('全開覆蓋與主角置中', () => {
  it('全開走完：碎片 100% 崩解、LOG 整片挖空、數字層不再裁切', () => {
    const p = page();
    p.button.click(); p.run(80, 40);
    const halfMask = String(p.log.style.maskImage);
    expect(halfMask).toContain('url("data:image/png');
    p.button.click();
    p.run(400);
    expect(String(p.log.style.maskImage)).toContain('radial-gradient'); // 過場：剩餘 LOG＝未崩碎片 ∩ 前沿外
    expect(p.log.style.maskComposite).toBe('intersect');
    p.run(80, 60);
    expect(p.eye.state().shown).toBe(1);
    expect(p.log.style.maskImage).toBe('linear-gradient(transparent,transparent)');
    const f = p.eye.field();
    expect(f.fullMax).toBeGreaterThanOrEqual(Math.hypot(f.W, f.H)); // 前沿走到最遠的左下角
    expect(f.shards.every((s: { rev: boolean; fullAt: number }) => s.rev || s.fullAt <= f.fullMs)).toBe(true);
    p.run(16, 1);
    const damage = p.win.children.find(c => c.className === 'odin-eye-damage')!;
    expect(damage.style.clipPath).toBe('none');
  }, 20_000); // 每支開眼要建距離場與四張貼圖（約 1.5 s）；負載下不吃 5 s 預設

  it('主角中心：半開在谷底平台重心，全開在 LOG 窗中心', () => {
    const p = page();
    const centre = () => { p.calls.length = 0; p.run(16, 1); return p.calls.filter(([k]) => k === 'translate').map(([, a]) => a); };
    p.button.click(); p.run(80, 40);
    const f = p.eye.field();
    expect(centre()).toContainEqual([f.win.x, f.win.y]);
    p.button.click(); p.run(80, 60);
    expect(centre()).toContainEqual([f.W / 2, f.H / 2]);
  }, 20_000); // 每支開眼要建距離場與四張貼圖（約 1.5 s）；負載下不吃 5 s 預設
});

describe('戰鬥訊息窗', () => {
  it('全開時長在 LOG 窗下方、高度＝統計窗；新戰鬥列逐行加入、只留最新一頁、自動捲到底；重播列不補', () => {
    const p = page();
    p.button.click(); p.run(80, 40);
    expect(p.battle()).toBeNull();
    p.button.click();
    const box = p.battle()!;
    expect(p.panel.children.indexOf(box)).toBe(p.panel.children.indexOf(p.win) + 1);
    expect(box.style.height).toBe('177px');
    const body = box.children[1];
    p.observe([p.row('[攻擊] 攻擊 波利 造成 249 傷害'), p.row('舊的', 'event combat-replay'), p.row('不是列', 'note')]);
    expect(body.children.map(c => c.textContent)).toEqual(['[攻擊] 攻擊 波利 造成 249 傷害']);
    for (let i = 0; i < 60; i++) p.observe([p.row(`[擊倒] 波利 ${i}`)]);
    expect(body.children).toHaveLength(40);
    expect(body.children.at(-1)!.textContent).toBe('[擊倒] 波利 59');
    expect(body.children[0].textContent).toBe('[擊倒] 波利 20');
    expect(dom(body).scrollTop).toBe(dom(body).scrollHeight);
  }, 20_000); // 每支開眼要建距離場與四張貼圖（約 1.5 s）；負載下不吃 5 s 預設

  it('一批只捲一次底；全螢幕蓋著不補，離開時從 LOG 重補最後一頁（g211-fps-main）', () => {
    const p = page(), html = p.element('html'), rows = Array.from({ length: 50 }, (_, i) => p.row(`第 ${i} 列`));
    Object.assign(p.document, { documentElement: html });
    p.button.click(); p.run(80, 40); p.button.click();
    const body = p.battle()!.children[1], text = () => body.children.map(c => c.textContent);
    let scrolls = 0; Object.defineProperty(body, 'scrollTop', { configurable: true, get: () => 0, set: () => { scrolls++; } });
    p.observe(rows.slice(0, 3)); expect([text(), scrolls]).toEqual([['第 0 列', '第 1 列', '第 2 列'], 1]);
    html.classList.add('odin-fs'); p.observe(rows.slice(3)); expect([text().length, scrolls]).toEqual([3, 1]);
    html.classList.remove('odin-fs'); Object.assign(p.log, { querySelectorAll: () => rows }); p.eye.refillBattle();
    expect([text().length, text()[0], text().at(-1), scrolls]).toEqual([40, '第 10 列', '第 49 列', 2]);
  }, 20_000);
});

describe('效能：關眼 0 成本', () => {
  it('從全開關眼後不再排 rAF、不掛觀察者', () => {
    const p = page();
    expect(p.rafCalls()).toBe(0);
    p.button.click(); p.run(80, 40); p.button.click(); p.run(80, 60); p.button.click(); p.run(80, 16);
    expect(p.eye.state()).toMatchObject({ phase: 'closed', running: false, observing: false });
    const before = p.rafCalls();
    p.run(80, 4);
    expect(p.rafCalls()).toBe(before);
    expect(p.frames.size).toBe(0);
  }, 20_000); // 每支開眼要建距離場與四張貼圖（約 1.5 s）；負載下不吃 5 s 預設
});
