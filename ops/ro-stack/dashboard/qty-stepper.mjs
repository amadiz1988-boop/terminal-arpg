// The one amount control (user, 12/25): a single ＋; pressed, the same key becomes − 1 ＋; back at 0 it is ＋ again. Shared by 購買 (merchant-frozen-ui.mjs) and the list for
// 販賣, 存入, 取出 (trade-list.mjs, min 1: always open). Holding − or ＋ goes on by itself, faster and in rounder steps the longer it is held; only a tap on the number opens the
// keyboard. change(wanted) -> the amount the owner takes (its limits and its words); idle() after a hold or typing ends. Styles: liquid-glass.css 「加減」.
const button = (className, text, label) => { const b = document.createElement('button'); b.type = 'button'; b.className = className; b.textContent = text; b.setAttribute('aria-label', label); return b; };
const HOLD_MS = 380, stepAt = tick => (tick < 10 ? 1 : tick < 25 ? 10 : 100), waitAt = tick => Math.max(60, 150 - tick * 10);

export function createStepper({name, value = 0, min = 0, change, idle = () => {}}) {
  const root = document.createElement('div'), less = button('qty-less', '−', '減一個'), number = button('qty-number', '', ''), more = button('qty-more', '＋', '加一個');
  let input = null, stop = null;
  root.className = 'qty'; root.setAttribute('role', 'group'); root.append(less, number, more);
  const paint = () => {
    root.setAttribute('aria-label', `${name} 數量`); root.toggleAttribute('data-open', value > 0 || min > 0);
    number.textContent = value.toLocaleString('en-US'); number.setAttribute('aria-label', `${name} ${value} 個，點一下輸入數量`);
  };
  const set = wanted => {
    const before = value, next = change(Math.max(min, Math.trunc(wanted) || 0)), moved = next !== before; // the owner may repaint through show() meanwhile
    if (!next && document.activeElement === less) more.focus({preventScroll: true}); // − goes away
    value = next; paint(); return moved;
  };
  for (const [key, way] of [[less, -1], [more, 1]]) {
    let held = false;
    key.addEventListener('pointerdown', event => {
      held = false; stop?.(); if (event.button || key.disabled) return;
      const life = new AbortController(); let timer = 0, tick = 0;
      stop = () => { clearTimeout(timer); life.abort(); stop = null; if (held) idle(); };
      const go = () => {
        if (!root.isConnected || document.hidden || key.disabled) return stop?.();
        const step = stepAt(tick); held = true; tick += 1;
        if (!set(way > 0 ? (Math.floor(value / step) + 1) * step : (Math.ceil(value / step) - 1) * step)) return stop?.(); // the limit
        timer = setTimeout(go, waitAt(tick));
      };
      timer = setTimeout(go, HOLD_MS);
      for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, () => stop?.(), {signal: life.signal});
    });
    key.addEventListener('click', () => { if (held) held = false; else set(value + way); });
    key.addEventListener('contextmenu', event => event.preventDefault());
  }
  number.addEventListener('click', () => {
    input = document.createElement('input');
    Object.assign(input, {type: 'text', inputMode: 'numeric', enterKeyHint: 'done', maxLength: 5, value, className: 'qty-number'}); input.setAttribute('aria-label', `${name} 數量`);
    const end = () => { if (!input) return; const typed = input.value; input.replaceWith(number); input = null; if (/^\d+$/.test(typed)) set(Number(typed)); idle(); };
    input.addEventListener('blur', end, {once: true}); input.addEventListener('keydown', event => { if (event.key === 'Enter') input.blur(); });
    number.replaceWith(input); input.focus(); input.select();
  });
  paint();
  return {element: root, set, get value() { return value; }, get busy() { return Boolean(stop || input); },
    // full: ＋ looks spent but still answers, so that change() can say why.
    show(next) { value = next.value ?? value; name = next.name ?? name; more.toggleAttribute('data-full', Boolean(next.full)); for (const key of [less, number, more]) key.disabled = Boolean(next.disabled); paint(); }};
}
