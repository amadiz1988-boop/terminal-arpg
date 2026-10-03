// CI-824-TW card synthesis reveal. Presentation only: lanes spin while the command is
// pending and only land on results taken from a confirmed, read-back Native receipt.
// Skipping or finishing the animation never changes or decides the transaction.
const SVG = 'http://www.w3.org/2000/svg';
const el = (tag, cls = '', text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const pick = list => list[Math.floor(Math.random() * list.length)];
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const MIN_SPIN_MS = 1400; // the marquee always runs long enough to be seen before it slows down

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
    Object.assign(this, {catalog, sourcePool, onClose, landed: 0, animations: [], state: 'SPINNING', results: null, startedAt: Date.now()});
    const p = catalog.pools[sourcePool];
    this.filler = fillerFrom(p.cards);
    this.upFiller = p.upgrade ? fillerFrom(catalog.pools[p.upgrade.targetPool].cards) : [];
    this.stage = el('div', 'csr-stage'); this.stage.dataset.pool = sourcePool;
    this.stage.setAttribute('role', 'dialog'); this.stage.setAttribute('aria-modal', 'true'); this.stage.setAttribute('aria-label', '卡片合成');
    this.smoke = el('div', 'csr-smoke'); this.flash = el('div', 'csr-flash');
    this.panel = el('div', 'csr-panel'); this.title = el('div', 'csr-title', `${p.label}　合成中`);
    this.lanesBox = el('div', 'csr-lanes');
    if (lanes > 3) this.lanesBox.classList.add('csr-compact');
    this.status = el('p', 'csr-status', '等待伺服器確認結果'); this.status.setAttribute('aria-live', 'polite');
    this.actions = el('div', 'csr-actions');
    this.panel.append(this.title, this.lanesBox, this.status, this.actions);
    this.stage.append(this.smoke, this.panel, this.flash);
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
    const spin = reduced() ? null : strip.animate([{transform: 'translateX(0)'}, {transform: `translateX(${-14 * step}px)`}], {duration: 1100, iterations: Infinity});
    return {lane, strip, spin};
  }
  // results: [{itemId, pool, upgraded}] taken from a confirmed receipt only.
  land(results) {
    if (this.state !== 'SPINNING' || results.length !== this.lanes.length) return;
    const wait = MIN_SPIN_MS - (Date.now() - this.startedAt);
    if (wait > 0 && !reduced()) { this.state = 'QUEUED'; setTimeout(() => { this.state = 'SPINNING'; this.land(results); }, wait); return; }
    this.state = 'LANDING'; this.results = results; this.status.textContent = '點擊畫面可跳過';
    this.stage.classList.remove('csr-stopped');
    results.forEach((res, i) => {
      const {lane, strip, spin} = this.lanes[i]; spin?.cancel();
      const before = Array.from({length: 26}, (_, k) => res.upgraded && k > 18 && this.upFiller.length && Math.random() < 0.5 ? pick(this.upFiller) : pick(this.filler));
      const after = Array.from({length: 4}, () => pick(this.filler));
      strip.replaceChildren(...before.map(id => cardNode(id, this.sourcePool)), cardNode(res.itemId, res.pool), ...after.map(id => cardNode(id, this.sourcePool)));
      const target = strip.children[before.length]; target.classList.add('csr-target');
      const w = target.getBoundingClientRect().width || 84, gap = 8, laneW = lane.getBoundingClientRect().width || 320;
      const end = laneW / 2 - (before.length * (w + gap) + w / 2), start = laneW / 2 - (2 * (w + gap) + w / 2);
      if (reduced()) { strip.style.transform = `translateX(${end}px)`; this.hit(i); return; }
      const anim = strip.animate([
        {transform: `translateX(${start}px)`, filter: 'blur(2px)'},
        {transform: `translateX(${end + (w + gap) * 0.9}px)`, filter: 'blur(0.6px)', offset: 0.82},
        {transform: `translateX(${end}px)`, filter: 'blur(0)'}],
      {duration: 2400 + i * 260, easing: 'cubic-bezier(.15,.7,.2,1)', fill: 'forwards'});
      this.animations.push(anim); anim.finished.then(() => this.hit(i), () => {});
    });
  }
  hit(i) {
    const {lane, strip} = this.lanes[i], res = this.results[i], target = strip.querySelector('.csr-target');
    if (!target || lane.classList.contains('csr-landed')) return;
    lane.classList.add('csr-landed'); target.classList.add('csr-hit');
    lane.append(el('div', 'csr-burst'));
    for (let k = 0; k < 6; k++) {
      const puff = el('span', 'csr-puff'); puff.style.setProperty('--dx', `${((Math.random() - 0.5) * 160).toFixed(0)}px`);
      puff.style.animationDelay = `${k * 60}ms`; lane.append(puff);
    }
    for (let k = 0; k < 7; k++) {
      const puff = el('span', 'csr-bg-puff'); puff.style.left = `${(8 + Math.random() * 84).toFixed(0)}%`;
      puff.style.animationDelay = `${k * 140}ms`; this.smoke.append(puff);
    }
    this.flash.classList.remove('csr-flash-on'); void this.flash.offsetWidth; this.flash.classList.add('csr-flash-on');
    if (res.upgraded) {
      lane.classList.add('csr-upgraded');
      const r = lane.getBoundingClientRect();
      lane.append(bolt(Math.max(120, Math.round(r.width)), Math.max(100, Math.round(r.height))), el('span', 'csr-upgrade-badge', '升階！'));
      this.stage.classList.remove('csr-quake'); void this.stage.offsetWidth; this.stage.classList.add('csr-quake');
    }
    if (++this.landed === this.lanes.length) this.done();
  }
  skip() { if (this.state === 'LANDING') for (const a of this.animations) a.finish(); }
  done() {
    this.state = 'DONE';
    const ups = this.results.filter(r => r.upgraded).length;
    this.title.textContent = ups ? `合成完成　升階 ${ups} 張` : '合成完成';
    this.status.textContent = `取得：${this.results.map(r => cardArt(r.itemId).name).join('、')}`;
    this.buttons([['確定', () => this.close(), true]]);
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
    for (const a of this.animations) a.cancel();
    for (const l of this.lanes) l.spin?.cancel();
    this.stage.remove(); this.onClose?.();
  }
}
