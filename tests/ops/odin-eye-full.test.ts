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

function page() {
  const p = fixture();
  const stats = p.element('div'); stats.className = 'window hunt-stats-window'; stats.offsetHeight = 177; p.panel.append(stats);
  let raf = 0;
  const options = { ...p.options, stats, requestAnimationFrame: (f: () => void) => { raf++; return p.options.requestAnimationFrame(f); } };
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

  it('全開關到一半再按：從同一進度回到全開', () => {
    const p = page();
    p.button.click(); p.run(80, 40); p.button.click(); p.run(80, 60);
    p.button.click(); p.run(200);
    const back = p.eye.state().shown;
    p.button.click(); p.run(0, 1);
    expect(p.eye.state()).toMatchObject({ level: 'full', phase: 'open', battle: true });
    expect(p.eye.state().shown).toBeCloseTo(back, 5);
    p.run(80, 60);
    expect(p.eye.state().shown).toBe(1);
  }, 20_000); // 每支開眼要建距離場與四張貼圖（約 1.5 s）；負載下不吃 5 s 預設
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
