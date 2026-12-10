// G8L-211 空拍機第一次使用的線條引導（使用者 12/10：「前面一小段時間可以有線條引導的教學，簡單的引導玩家該怎麼飛行」）。
// 4 步、每步 2.8 秒（共 11.2 秒）：①搖桿＝白細線圈＋手指虛影往上推 ②畫面＝拖曳軌跡線 ③雙指張開的兩條線 ④上升／下降鈕（含體感鈕）外圈脈動。
// 只畫細線＋一行短字，不遮畫面、不擋手勢：疊層 pointer-events 全關（只有「略過」可按），偵測手勢用 document 捕獲階段的被動監聽，不 preventDefault、不 stopPropagation。
// 玩家做出該步動作就提早進下一步；看完或按「略過」寫 localStorage（之後不再自動播）；提示字旁的「?」發 odin-drone-tour 事件可重播。
// 教學期間不碰角色：這裡沒有 post、沒有 drone 控制面，只讀螢幕上的元件位置（0 筆角色指令）。
// 原廠／業界對照見 REPORT：roBrowserLegacy 沒有教學層（Mobile.js 只有手勢，無引導），所以照業界 coach mark／ghost hand 做法自寫。
export const TOUR = Object.freeze({ key: 'ghost-island.odin-drone-tour.v1', stepMs: 2800, event: 'odin-drone-tour',
  texts: Object.freeze(['推動搖桿飛行', '拖曳轉視角', '雙指縮放', '升降高度・歪手機也能轉']) });

const NS = 'http://www.w3.org/2000/svg';
const MOVE = 10, DRAG = 24, SPREAD = 24; // px a finger must go for the step to count as done

// doc: the page; store: localStorage (or null); flying(): true while the drone is on (never its controls: the tour sends nothing).
export function createDroneTour({ doc = globalThis.document, store = null, flying = () => false }) {
  const view = doc.defaultView;
  let step = -1, timer = null, played = false; // played: the tour has run (or been skipped) in this page already, so a storage that cannot keep it does not replay on every toggle
  let root = null;
  const fingers = new Map(); // pointerId -> { kind, x0, y0, x, y }
  let gap0 = 0;
  const seen = () => { try { return store?.getItem(TOUR.key) === '1'; } catch { return false; } };
  const remember = () => { played = true; try { store?.setItem(TOUR.key, '1'); } catch { /* not kept */ } };
  const rect = selector => { const r = doc.querySelector(selector)?.getBoundingClientRect(); return r && r.width > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2, r: Math.max(r.width, r.height) / 2 } : null; };
  const el = (name, attrs) => { const node = doc.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v)); return node; };

  function drawStep() {
    const w = view.innerWidth, h = view.innerHeight, svg = root.querySelector('svg');
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.replaceChildren();
    const finger = (x, y, cls) => { const g = el('g', { class: `t-finger ${cls}`, transform: `translate(${x} ${y})` }); g.append(el('circle', { r: 14 })); return g; };
    if (step === 0) {
      const s = rect('.odin-explore-stick');
      if (s) { svg.append(el('circle', { class: 't-ring', cx: s.x, cy: s.y, r: s.r + 6 }), el('line', { class: 't-trail', x1: s.x, y1: s.y, x2: s.x, y2: s.y - s.r * 0.7 }), finger(s.x, s.y, 't-push')); svg.lastChild.style.setProperty('--dy', `${-s.r * 0.7}px`); }
    } else if (step === 1) {
      const x = w * 0.34, y = h * 0.44, dx = w * 0.3, dy = -h * 0.05;
      svg.append(el('line', { class: 't-trail t-draw', x1: x, y1: y, x2: x + dx, y2: y + dy }), finger(x, y, 't-drag'));
      svg.lastChild.style.setProperty('--dx', `${dx}px`); svg.lastChild.style.setProperty('--dy', `${dy}px`);
    } else if (step === 2) {
      const x = w / 2, y = h * 0.42;
      svg.append(el('line', { class: 't-trail', x1: x - 14, y1: y + 14, x2: x - 62, y2: y + 62 }), el('line', { class: 't-trail', x1: x + 14, y1: y - 14, x2: x + 62, y2: y - 62 }), finger(x - 14, y + 14, 't-spread-a'), finger(x + 14, y - 14, 't-spread-b'));
    } else {
      for (const name of ['up', 'down', 'gyro']) { const b = rect(`.odin-drone-${name}`); if (b) svg.append(el('circle', { class: 't-ring', cx: b.x, cy: b.y, r: 28 })); }
    }
    root.querySelector('.odin-tour-text').textContent = TOUR.texts[step];
    root.querySelector('.odin-tour-step').textContent = `${step + 1}/${TOUR.texts.length}`;
  }
  function show(next) {
    view.clearTimeout(timer); timer = null; fingers.clear();
    if (next >= TOUR.texts.length) { stop(true); return; }
    step = next; drawStep();
    timer = view.setTimeout(() => show(step + 1), TOUR.stepMs);
  }
  function mount() {
    root = doc.createElement('div');
    root.className = 'odin-tour'; root.setAttribute('role', 'status');
    root.innerHTML = '<svg class="odin-tour-svg" aria-hidden="true"></svg><div class="odin-tour-bar"><span class="odin-tour-text"></span><span class="odin-tour-step"></span><button type="button" class="odin-tour-skip" aria-label="略過教學" title="略過教學">略過</button></div>';
    root.querySelector('.odin-tour-skip').addEventListener('click', () => stop(true));
    doc.body.append(root);
    doc.addEventListener('pointerdown', down, { capture: true, passive: true }); doc.addEventListener('pointermove', moved, { capture: true, passive: true });
    for (const type of ['pointerup', 'pointercancel']) doc.addEventListener(type, up, { capture: true, passive: true });
    view.addEventListener('resize', drawAgain);
  }
  // done: the tour finished or was skipped (written down); not done: the drone ended under it (it plays again next time).
  function stop(done) {
    if (step < 0) return;
    step = -1; view.clearTimeout(timer); timer = null; fingers.clear();
    doc.removeEventListener('pointerdown', down, true); doc.removeEventListener('pointermove', moved, true);
    for (const type of ['pointerup', 'pointercancel']) doc.removeEventListener(type, up, true);
    view.removeEventListener('resize', drawAgain);
    root?.remove(); root = null;
    if (done) remember();
  }
  const drawAgain = () => { if (step >= 0) drawStep(); };
  function start(force = false) {
    if (step >= 0 || !flying() || (!force && (played || seen()))) return;
    mount(); show(0);
  }

  // Gestures: which finger is on what, and did it do this step's job (the page's own handlers run as usual).
  function down(event) {
    const target = event.target?.closest?.bind(event.target);
    const kind = !target ? 'picture' : target('.odin-explore-zone') ? 'stick' : target('.odin-tour, .odin-explore-help, .odin-drone-pad > button') ? 'button' : 'picture';
    fingers.set(event.pointerId, { kind, x0: event.clientX, y0: event.clientY, x: event.clientX, y: event.clientY });
    if (step === 3 && target?.('.odin-drone-up, .odin-drone-down')) { show(4); return; }
    if (step === 2) gap0 = pictureGap();
  }
  const pictureFingers = () => [...fingers.values()].filter(f => f.kind === 'picture');
  const pictureGap = () => { const [a, b] = pictureFingers(); return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0; };
  function moved(event) {
    const f = fingers.get(event.pointerId);
    if (!f) return;
    f.x = event.clientX; f.y = event.clientY;
    const gone = Math.hypot(f.x - f.x0, f.y - f.y0);
    if (step === 0 && f.kind === 'stick' && gone >= MOVE) show(1);
    else if (step === 1 && f.kind === 'picture' && pictureFingers().length === 1 && gone >= DRAG) show(2);
    else if (step === 2 && pictureFingers().length >= 2 && Math.abs(pictureGap() - gap0) >= SPREAD) show(3);
  }
  const up = event => { fingers.delete(event.pointerId); };

  function replay() { start(true); }
  const droneEvent = event => { if (!event.detail?.on) stop(false); else start(); };
  doc.addEventListener('odin-drone', droneEvent); doc.addEventListener(TOUR.event, replay);
  return { active: () => step >= 0, step: () => step,
    destroy() { stop(false); doc.removeEventListener('odin-drone', droneEvent); doc.removeEventListener(TOUR.event, replay); } };
}
