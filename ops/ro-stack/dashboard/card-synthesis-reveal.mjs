// CI-824-TW card synthesis reveal. Presentation only: lanes spin while the command is
// pending and only land on results taken from a confirmed, read-back Native receipt.
// Skipping or finishing the animation never changes or decides the transaction.
const SVG = 'http://www.w3.org/2000/svg';
const el = (tag, cls = '', text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const pick = list => list[Math.floor(Math.random() * list.length)];
// The marquee is the requested synthesis presentation, so it plays even when the OS asks for reduced motion.
const MIN_SPIN_MS = 1400; // the marquee always runs long enough to be seen before it slows down
const MAX_LANES = 8;      // a large batch shows at most this many marquees; every result is still shown afterwards
// Landing profile in "cards left before the target": fast, then slow, then a long teasing crawl
// with a near stop, so the player cannot tell exactly when it will stop.
const LANDING = [[0, 24], [0.3, 7], [0.5, 2.6], [0.66, 1.2], [0.8, 0.45], [0.88, 0.3], [0.95, 0.06], [1, 0]];
const TEASE_FROM = 0.5;

// Verified original card illustration (client cardbmp, 300x400) when the shared resolver has one.
export function cardArt(itemId) {
  const r = window.roAssetResolver?.resolveItemAsset({itemId});
  const art = [r?.cardArt, r?.asset].find(a => a?.assetRole === 'card-art' && a.verified === true && a.webPath);
  return {name: r?.displayName || r?.name || `物品 #${itemId}`, art: art?.webPath || null, icon: r?.asset?.webPath || null};
}

function cardNode(itemId, pool) {
  const view = cardArt(itemId), card = el('div', 'csr-card');
  card.dataset.pool = pool; card.dataset.itemId = String(itemId);
  if (view.art) {
    const img = el('img'); img.src = view.art; img.alt = ''; img.decoding = 'async'; img.draggable = false;
    card.append(img); card.classList.add('csr-card-art');
  } else {
    card.classList.add('csr-card-plain');
    const icon = el('span', 'csr-card-icon');
    if (view.icon) { const img = el('img'); img.src = view.icon; img.alt = ''; icon.append(img); }
    card.append(icon);
  }
  card.append(el('span', 'csr-card-name', view.name));
  return card;
}

// Marquee filler: cards with original art first, so the strip shows real RO illustrations.
function fillerFrom(cards) {
  const withArt = cards.filter(id => cardArt(id).art);
  return withArt.length >= 6 ? withArt : [...withArt, ...cards.slice(0, 40)];
}

function bolt(width, height) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'csr-bolt'); svg.setAttribute('viewBox', `0 0 ${width} ${height}`); svg.setAttribute('preserveAspectRatio', 'none');
  for (let b = 0; b < 3; b++) {
    let x = width / 2 + (Math.random() - 0.5) * width * 0.7, y = 0;
    const pts = [[x, y]];
    while (y < height * 0.5) { y += height * (0.06 + Math.random() * 0.08); x += (Math.random() - 0.5) * width * 0.16; pts.push([x, y]); }
    pts.push([width / 2, height * 0.5]);
    const line = document.createElementNS(SVG, 'polyline');
    line.setAttribute('points', pts.map(p => p.map(n => n.toFixed(1)).join(',')).join(' '));
    line.style.animationDelay = `${b * 70}ms`; svg.append(line);
  }
  return svg;
}

export class CardSynthesisReveal {
  constructor({host, catalog, sourcePool, lanes, onClose}) {
    Object.assign(this, {catalog, sourcePool, onClose, landed: 0, animations: [], timers: [], state: 'SPINNING', results: null, startedAt: Date.now(), total: lanes});
    lanes = Math.min(lanes, MAX_LANES);
    const p = catalog.pools[sourcePool];
    this.filler = fillerFrom(p.cards);
    this.upFiller = p.upgrade ? fillerFrom(catalog.pools[p.upgrade.targetPool].cards) : [];
    this.stage = el('div', 'csr-stage'); this.stage.dataset.pool = sourcePool;
    this.stage.setAttribute('role', 'dialog'); this.stage.setAttribute('aria-modal', 'true'); this.stage.setAttribute('aria-label', '卡片合成');
    this.flash = el('div', 'csr-flash');
    this.panel = el('div', 'csr-panel'); this.title = el('div', 'csr-title', this.total > 1 ? `${p.label}　合成 ×${this.total}` : `${p.label}　合成中`);
    this.lanesBox = el('div', 'csr-lanes');
    if (lanes > 3) this.lanesBox.classList.add('csr-compact');
    if (lanes > 4) { this.lanesBox.classList.add('csr-grid'); this.panel.classList.add('csr-panel-wide'); }
    this.status = el('p', 'csr-status', '等待伺服器確認結果'); this.status.setAttribute('aria-live', 'polite');
    this.actions = el('div', 'csr-actions');
    this.panel.append(this.title, this.lanesBox, this.status, this.actions);
    this.stage.append(this.panel, this.flash);
    this.lanes = Array.from({length: lanes}, () => this.lane());
    this.stage.addEventListener('click', event => { if (!event.target.closest('button')) this.skip(); });
    this.stage.addEventListener('keydown', event => { if (event.key === 'Escape' || event.key === ' ') { event.preventDefault(); this.skip(); } });
    this.stage.tabIndex = -1; host.append(this.stage); this.stage.focus({preventScroll: true});
  }
  lane() {
    const lane = el('div', 'csr-lane'), strip = el('div', 'csr-strip'), marker = el('div', 'csr-marker');
    const loop = Array.from({length: 14}, () => pick(this.filler));
    for (const id of [...loop, ...loop]) strip.append(cardNode(id, this.sourcePool));
    lane.append(strip, marker); this.lanesBox.append(lane);
    const step = (strip.firstChild?.getBoundingClientRect().width || 84) + 8;
    const spin = strip.animate([{transform: 'translateX(0)'}, {transform: `translateX(${-14 * step}px)`}], {duration: 1100, iterations: Infinity});
    return {lane, strip, spin};
  }
  // results: [{itemId, pool, upgraded}] taken from a confirmed receipt only.
  land(results) {
    if (this.state !== 'SPINNING' || results.length !== this.total) return;
    const wait = MIN_SPIN_MS - (Date.now() - this.startedAt);
    if (wait > 0) { this.state = 'QUEUED'; setTimeout(() => { this.state = 'SPINNING'; this.land(results); }, wait); return; }
    this.state = 'LANDING'; this.results = results;
    this.status.textContent = this.total > this.lanes.length ? `共 ${this.total} 張，顯示其中 ${this.lanes.length} 條・點擊畫面可跳過` : '點擊畫面可跳過';
    this.stage.classList.remove('csr-stopped');
    this.lanes.forEach((_, i) => {
      const res = results[i];
      const {lane, strip, spin} = this.lanes[i]; spin?.cancel();
      const before = Array.from({length: 26}, (_, k) => res.upgraded && k > 18 && this.upFiller.length && Math.random() < 0.5 ? pick(this.upFiller) : pick(this.filler));
      const after = Array.from({length: 4}, () => pick(this.filler));
      strip.replaceChildren(...before.map(id => cardNode(id, this.sourcePool)), cardNode(res.itemId, res.pool), ...after.map(id => cardNode(id, this.sourcePool)));
      const target = strip.children[before.length]; target.classList.add('csr-target');
      const w = target.getBoundingClientRect().width || 84, gap = 8, laneW = lane.getBoundingClientRect().width || 320;
      const end = laneW / 2 - (before.length * (w + gap) + w / 2), step = w + gap;
      const duration = 5600 + i * 240 + Math.random() * 500;
      const anim = strip.animate(LANDING.map(([offset, left]) => ({offset, transform: `translateX(${end + left * step}px)`,
        filter: left > 6 ? 'blur(2px)' : left > 1.5 ? 'blur(0.6px)' : 'blur(0)', easing: offset < 0.5 ? 'linear' : 'ease-in-out'})),
      {duration, fill: 'forwards'});
      this.animations.push(anim); anim.finished.then(() => this.hit(i), () => {});
      this.timers.push(setTimeout(() => { if (!lane.classList.contains('csr-landed')) lane.classList.add('csr-teasing'); }, duration * TEASE_FROM));
    });
  }
  hit(i) {
    const {lane, strip} = this.lanes[i], res = this.results[i], target = strip.querySelector('.csr-target');
    if (!target || lane.classList.contains('csr-landed')) return;
    lane.classList.remove('csr-teasing'); lane.classList.add('csr-landed'); target.classList.add('csr-hit');
    lane.append(el('div', 'csr-burst'));
    if (res.upgraded) {
      lane.classList.add('csr-upgraded');
      lane.append(el('span', 'csr-upgrade-badge', '升階！'));
    }
    if (++this.landed === this.lanes.length) this.done();
  }
  skip() {
    if (this.state === 'LANDING') for (const a of this.animations) a.finish();
    else if (this.state === 'SETTLED') { clearTimeout(this.showTimer); this.show(0); }
    else if (this.state === 'SHOW' && this.index < this.results.length - 1) this.show(this.index + 1);
  }
  done() {
    // Brief pause on the stopped marquee, then each result is shown alone.
    this.state = 'SETTLED'; this.status.textContent = '';
    this.showTimer = setTimeout(() => this.show(0), 1300);
  }
  // Single-card showcase: smoke jets start behind the card, so the card hides their core and
  // only the plume that spills past its edges is visible.
  show(index) {
    this.state = 'SHOW'; this.index = index;
    this.stopSmoke();
    const res = this.results[index], view = cardArt(res.itemId), total = this.results.length;
    this.panel.classList.add('csr-panel-out'); this.stage.classList.add('csr-showing'); this.showBox?.remove();
    const box = el('div', 'csr-show'); box.dataset.pool = res.pool;
    const smoke = el('div', 'csr-show-smoke');
    for (let k = 0; k < 18; k++) {
      const jet = el('span', 'csr-jet'), angle = (k / 9) * Math.PI * 2 + Math.random() * 0.5;
      const dist = 120 + Math.random() * 80;
      jet.style.setProperty('--x', `${(Math.cos(angle) * dist).toFixed(0)}px`);
      jet.style.setProperty('--y', `${(Math.sin(angle) * dist * 0.8).toFixed(0)}px`);
      jet.style.setProperty('--s', (0.8 + Math.random() * 0.7).toFixed(2));
      jet.style.animationDelay = `${(k < 9 ? Math.random() * 160 : 380 + Math.random() * 220).toFixed(0)}ms`;
      smoke.append(jet);
    }
    for (let k = 0; k < 10; k++) {
      const drift = el('span', 'csr-drift'), angle = (k / 10) * Math.PI * 2;
      drift.style.setProperty('--x', `${(Math.cos(angle) * 110).toFixed(0)}px`);
      drift.style.setProperty('--y', `${(Math.sin(angle) * 90).toFixed(0)}px`);
      drift.style.animationDelay = `${1200 + k * 340}ms`; smoke.append(drift);
    }
    const card = el('div', 'csr-show-card');
    if (view.art) { const img = el('img'); img.src = view.art; img.alt = ''; img.draggable = false; card.append(img); }
    else {
      card.classList.add('csr-show-plain');
      if (view.icon) { const img = el('img', 'csr-show-icon'); img.src = view.icon; img.alt = ''; card.append(img); }
      card.append(el('span', 'csr-show-plain-name', view.name));
    }
    const halo = el('div', 'csr-show-halo');
    const stageBox = el('div', 'csr-show-stage'); stageBox.append(halo, smoke, card);
    if (res.upgraded) {
      stageBox.append(bolt(320, 420), el('span', 'csr-show-badge', '升階！'));
      this.stage.classList.remove('csr-quake'); void this.stage.offsetWidth; this.stage.classList.add('csr-quake');
    }
    const name = el('div', 'csr-show-name', view.name), pool = el('div', 'csr-show-pool', this.catalog.pools[res.pool]?.label || '');
    const foot = el('div', 'csr-show-foot');
    if (total > 1) foot.append(el('span', 'csr-show-count', `${index + 1} / ${total}`));
    const last = index === total - 1;
    if (!last) foot.append(el('span', 'csr-show-hint', '點擊畫面看下一張'));
    // Screen-wide fog layer sits behind the card stage; the card art itself stays clear.
    const fog = el('div', 'csr-show-fog');
    box.append(fog, stageBox, name, pool, foot);
    if (!last && total > 2) {
      const jump = el('button', 'csr-show-skip', `略過剩下 ${total - index - 1} 張`); jump.type = 'button';
      jump.addEventListener('click', () => this.show(total - 1)); box.append(jump);
    }
    if (last) {
      const ok = el('button', 'primary csr-show-ok', '確定'); ok.type = 'button'; ok.addEventListener('click', () => this.close());
      box.append(ok); setTimeout(() => ok.focus({preventScroll: true}), 0);
    }
    this.flash.classList.remove('csr-flash-on'); void this.flash.offsetWidth; this.flash.classList.add('csr-flash-on');
    this.showBox = box; this.stage.append(box);
    this.startSmoke(smoke, fog);
  }
  // Keeps smoke pouring out from behind the card and rolling in along the screen edges
  // until the player confirms. Every puff removes itself when its animation ends.
  startSmoke(behind, fog) {
    const spawn = (parent, cls, vars, ms) => {
      const n = el('span', cls); for (const [k, v] of Object.entries(vars)) n.style.setProperty(k, v);
      n.style.animationDuration = `${ms}ms`; n.addEventListener('animationend', () => n.remove(), {once: true}); parent.append(n);
    };
    const jet = () => {
      const a = Math.random() * Math.PI * 2, d = 200 + Math.random() * 260;
      spawn(behind, 'csr-jet csr-jet-loop', {'--x': `${(Math.cos(a) * d).toFixed(0)}px`, '--y': `${(Math.sin(a) * d * 0.8).toFixed(0)}px`,
        '--s': (1 + Math.random() * 0.9).toFixed(2)}, 2600 + Math.random() * 1200);
    };
    const roll = () => {
      const side = Math.floor(Math.random() * 4), t = Math.random() * 100;
      const [x, y] = side === 0 ? [-8, t] : side === 1 ? [108, t] : side === 2 ? [t, 108] : [t, -8];
      spawn(fog, 'csr-fog', {left: `${x}%`, top: `${y}%`, '--dx': `${((50 - x) * 2.2).toFixed(0)}px`, '--dy': `${((50 - y) * 1.6).toFixed(0)}px`,
        '--s': (1 + Math.random()).toFixed(2)}, 4200 + Math.random() * 2400);
    };
    for (let k = 0; k < 10; k++) roll();
    this.smokeTimers = [setInterval(() => { jet(); jet(); }, 110), setInterval(roll, 260)];
  }
  stopSmoke() {
    for (const t of this.smokeTimers ?? []) clearInterval(t);
    this.smokeTimers = [];
  }
  fail(message) {
    if (this.state === 'DONE') return;
    this.state = 'DONE'; for (const l of this.lanes) l.spin?.cancel();
    this.stage.classList.add('csr-stopped'); this.title.textContent = '合成未完成'; this.status.textContent = message;
    this.buttons([['返回', () => this.close(), true]]);
  }
  uncertain(message, check) {
    if (this.state !== 'SPINNING') return;
    for (const l of this.lanes) l.spin?.pause();
    this.stage.classList.add('csr-stopped'); this.title.textContent = '合成結果待確認'; this.status.textContent = message;
    this.buttons([['核對原合成', () => { this.stage.classList.remove('csr-stopped'); for (const l of this.lanes) l.spin?.play(); this.status.textContent = '等待伺服器確認結果'; this.actions.replaceChildren(); check(); }, true],
      ['稍後再看', () => this.close(), false]]);
  }
  buttons(list) {
    this.actions.replaceChildren(...list.map(([label, fn, primary]) => { const b = el('button', primary ? 'primary' : '', label); b.type = 'button'; b.addEventListener('click', fn); return b; }));
    this.actions.firstChild?.focus({preventScroll: true});
  }
  close() {
    clearTimeout(this.showTimer); this.stopSmoke();
    for (const t of this.timers) clearTimeout(t);
    for (const a of this.animations) a.cancel();
    for (const l of this.lanes) l.spin?.cancel();
    this.stage.remove(); this.onClose?.();
  }
}
