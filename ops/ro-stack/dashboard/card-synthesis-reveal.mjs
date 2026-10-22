// CI-824-TW card synthesis reveal. Presentation only: the integrated surface opens
// after a confirmed, read-back Native receipt; every target comes from that receipt.
// Skipping or finishing the animation never changes or decides the transaction.
import {BBCardEffects} from './card-synthesis-effects.mjs';
import {readResponseJson} from './http-read.mjs';
const el = (tag, cls = '', text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const pick = (list, random = Math.random) => list[Math.floor(random() * list.length)];
const jitter = (value, amount, random) => value + (random() * 2 - 1) * amount;
// The marquee is the requested synthesis presentation, so it plays even when the OS asks for reduced motion.
const MIN_SPIN_MS = 2000;
const REEL_MS = 15000; // visible reel start to final stop; end rays/audio/hold follow separately
const MAX_LANES = 8;      // a large batch shows at most this many marquees; every result is still shown afterwards
const TEASE_FROM = 0.46;

// Landing in "cards left before the target" (negative = past it). Every lane shares the fast run
// and slow-down. All five endings are available for either outcome and always finish on the receipt.
const RUN = [[0, 14], [0.12, 10], [0.28, 6.5], [0.46, 3]]; // after two seconds, immediately slow to about 56% of opening speed, then keep slowing
const ENDINGS = [
  r => [[0.62, jitter(1.2, 0.15, r)], [0.77, jitter(0.2, 0.05, r)], [0.88, jitter(-0.55, 0.12, r)], [0.95, -0.18], [1, 0]], // slow overshoot
  r => [[0.62, jitter(0.9, 0.1, r)], [0.76, jitter(-1.15, 0.1, r)], [0.87, -0.85], [0.95, -0.22], [1, 0]],             // reverse from the next card
  r => [[0.62, jitter(1.1, 0.1, r)], [0.74, 0.5], [0.84, 0.5], [0.92, jitter(-0.5, 0.1, r)], [0.97, -0.15], [1, 0]], // half-card pause, overshoot
  r => [[0.62, jitter(0.8, 0.1, r)], [0.74, -0.5], [0.84, -0.5], [0.93, -0.2], [1, 0]],                              // half-card pause, reverse
  r => [[0.62, jitter(1.4, 0.15, r)], [0.77, 0.6], [0.89, 0.22], [0.96, 0.04], [1, 0]],                            // clean, slow stop
];
export function landingProfile(random = Math.random) { return [...RUN, ...pick(ENDINGS, random)(random)]; }

// Cosmetic decoys only. Every shuffled ten-card block has seven source-pool and three
// upgrade-pool cards, regardless of the result. MVP has no upgrade pool and stays MVP-only.
// Shuffle bags keep several different illustrations visible instead of repeating one winner.
export function marqueeCards(primary, secondary, count, random = Math.random) {
  const shuffle = cards => {
    for (let i = cards.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1)); [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    return cards;
  };
  const bags = new Map(), cards = [];
  const next = source => {
    let bag = bags.get(source);
    if (!bag?.length) { bag = shuffle([...new Set(source.cards)]); bags.set(source, bag); }
    return {itemId: bag.pop(), pool: source.pool};
  };
  while (cards.length < count) {
    const deck = shuffle(Array.from({length: 10}, (_, i) => secondary && i >= 7 ? secondary : primary));
    for (const source of deck) { cards.push(next(source)); if (cards.length === count) break; }
  }
  return cards;
}

// On-demand art cache. Nothing loads up front: the window warms a small random sample of its
// pool in the background, confirmed results jump the queue, and a card shows its illustration
// only once the image is decoded; until then it keeps the light icon tile and swaps in place.
const ART = new Map(); // url -> {state: 'loading' | 'ready' | 'failed', waiters: []}
const queue = [];
let active = 0;
const MAX_PARALLEL = 4;
function pump() {
  while (active < MAX_PARALLEL && queue.length) {
    const url = queue.shift(), entry = ART.get(url);
    if (!entry || entry.state !== 'queued') continue;
    entry.state = 'loading'; active++;
    const img = new Image(); img.decoding = 'async';
    let finished = false, reader, cleanup = () => {};
    const done = ok => {
      if (finished) return;
      finished = true; cleanup(); img.onload = img.onerror = null;
      if (reader) {reader.onload = reader.onerror = null; if (reader.readyState === 1) reader.abort();}
      active--; entry.state = ok ? 'ready' : 'failed';
      try {for (const w of entry.waiters.splice(0)) {try {w(ok);} catch {}}} finally {pump();}
    };
    // One deadline includes bytes, FileReader and image decode. A timed-out slot releases once;
    // late callbacks cannot revive it or start a second download for a displayed illustration.
    void readResponseJson(fetch, url, {decode: async (response, signal) => {
      if (!response.ok) throw Error('CARD_ART_UNAVAILABLE');
      const blob = await response.blob();
      if (signal.aborted || finished) return;
      return new Promise((resolve, reject) => {
        const cancel = () => {cleanup(); reject(Error('CARD_ART_CANCELLED'));};
        cleanup = () => signal.removeEventListener('abort', cancel);
        signal.addEventListener('abort', cancel, {once: true});
        img.onload = () => Promise.resolve().then(() => img.decode?.()).then(() => {
          if (signal.aborted || finished) return;
          cleanup(); resolve(reader.result);
        }, reject);
        img.onerror = () => reject(Error('CARD_ART_UNAVAILABLE'));
        reader = new FileReader(); reader.onerror = () => reject(Error('CARD_ART_UNAVAILABLE'));
        reader.onload = () => {if (!signal.aborted && !finished) img.src = reader.result;};
        reader.readAsDataURL(blob);
      });
    }}).then(({data}) => {if (!finished) {entry.src = data; done(true);}}, () => done(false));
  }
}
function request(url, urgent) {
  let entry = ART.get(url);
  if (!entry) { entry = {state: 'queued', waiters: []}; ART.set(url, entry); }
  if (entry.state === 'queued' && (urgent || !queue.includes(url))) { const i = queue.indexOf(url); if (i >= 0) queue.splice(i, 1); urgent ? queue.unshift(url) : queue.push(url); }
  pump(); return entry;
}
const artReady = url => ART.get(url)?.state === 'ready';
// Warm a bounded random sample of art for a pool; urgent ids (confirmed results) go first.
export function warmArt(ids, {limit = 24, urgent = false} = {}) {
  const urls = [];
  for (const id of urgent ? ids : [...ids].sort(() => Math.random() - 0.5)) {
    const url = cardArt(id).art; if (url && !artReady(url)) urls.push(url);
    if (urls.length >= limit) break;
  }
  for (const url of urgent ? urls.reverse() : urls) request(url, urgent);
}

// Verified original card illustration (client cardbmp, 300x400) when the shared resolver has one.
export function cardArt(itemId) {
  const r = window.roAssetResolver?.resolveItemAsset({itemId});
  const art = [r?.cardArt, r?.asset].find(a => a?.assetRole === 'card-art' && a.verified === true && a.webPath);
  return {name: r?.displayName || r?.name || `物品 #${itemId}`, art: art?.webPath || null, icon: r?.asset?.webPath || null,
    iconIsArt: r?.asset?.assetRole === 'card-art'};
}

function paintIcon(img, view, urgent = false) {
  if (!view.icon) { img.hidden = true; return; }
  if (!view.iconIsArt) { img.src = view.icon; return; }
  const entry = request(view.icon, urgent), show = ok => { if (ok) img.src = entry.src; else img.remove(); };
  if (entry.state === 'ready') show(true);
  else if (entry.state === 'failed') show(false);
  else entry.waiters.push(show);
}
// The shared displayItem can return a full illustration as its icon. Keep the same icon wrapper,
// while routing that illustration through the existing queue; genuine item icons remain direct.
export function cardIcon(item) {
  const holder = el('span', 'town-service-item-icon'), img = el('img'); img.alt = '';
  img.onerror = () => { holder.dataset.iconStatus = 'missing'; img.remove(); };
  holder.append(img); paintIcon(img, cardArt(item.itemId)); return holder;
}

// Shows the illustration when decoded, otherwise the icon tile; an urgent card swaps in place.
function paintArt(card, view, imgClass, urgent) {
  const showArt = () => {
    if (card.classList.contains('csr-has-art')) return;
    const img = el('img', imgClass); img.src = ART.get(view.art).src; img.alt = ''; img.draggable = false;
    card.replaceChildren(img, ...[...card.children].filter(c => c.classList.contains('csr-card-name')));
    card.classList.add('csr-has-art', 'csr-card-art'); card.classList.remove('csr-card-plain', 'csr-show-plain');
  };
  if (view.art && artReady(view.art)) { showArt(); return; }
  if (view.art && urgent) { const entry = request(view.art, true); if (entry.state === 'ready') showArt(); else entry.waiters.push(ok => { if (ok) showArt(); }); }
}

function cardNode(itemId, pool, urgent = false) {
  const view = cardArt(itemId), card = el('div', 'csr-card csr-card-plain');
  card.dataset.pool = pool; card.dataset.itemId = String(itemId);
  const icon = el('span', 'csr-card-icon');
  if (view.icon) {
    const img = el('img'); img.alt = ''; img.onerror = () => img.remove();
    paintIcon(img, view, urgent); icon.append(img);
  }
  card.append(icon, el('span', 'csr-card-name', view.name));
  paintArt(card, view, '', urgent);
  return card;
}

// Marquee filler: decoded illustrations first; plain tiles fill in while more art warms up.
function fillerFrom(cards) {
  const ready = cards.filter(id => { const url = cardArt(id).art; return url && artReady(url); });
  return ready.length >= 8 ? ready : [...ready, ...cards.slice(0, Math.max(0, 16 - ready.length))];
}

export class CardSynthesisReveal {
  constructor({host, catalog, sourcePool, lanes, onClose, effectsFactory = (stage, blocked) => new BBCardEffects(stage, blocked)}) {
    Object.assign(this, {catalog, sourcePool, onClose, landed: 0, animations: [], endings: [], lanes: [], timers: [], state: 'PREPARING', results: null, total: lanes});
    lanes = Math.min(lanes, MAX_LANES);
    const p = catalog.pools[sourcePool];
    this.primaryFiller = {pool: sourcePool, cards: fillerFrom(p.cards)};
    this.secondaryFiller = p.upgrade ? {pool: p.upgrade.targetPool, cards: fillerFrom(catalog.pools[p.upgrade.targetPool].cards)} : null;
    this.stage = el('div', 'csr-stage'); this.stage.dataset.pool = sourcePool;
    this.stage.setAttribute('role', 'dialog'); this.stage.setAttribute('aria-modal', 'true'); this.stage.setAttribute('aria-label', '卡片合成');
    this.flash = el('div', 'csr-flash');
    this.panel = el('div', 'csr-panel'); this.title = el('div', 'csr-title', this.total > 1 ? `${p.label}　合成 ×${this.total}` : `${p.label}　合成中`);
    this.lanesBox = el('div', 'csr-lanes');
    if (lanes > 3) this.lanesBox.classList.add('csr-compact');
    if (lanes > 4) { this.lanesBox.classList.add('csr-grid'); this.panel.classList.add('csr-panel-wide'); }
    this.status = el('p', 'csr-status', '結果已核對，正在準備動畫'); this.status.setAttribute('aria-live', 'polite');
    this.actions = el('div', 'csr-actions');
    this.panel.append(this.title, this.lanesBox, this.status, this.actions);
    this.stage.append(this.panel, this.flash);
    this.stage.addEventListener('click', event => { if (!event.target.closest('button')) this.skip(); });
    this.stage.addEventListener('keydown', event => { if (event.key === 'Escape' || event.key === ' ') { event.preventDefault(); this.skip(); } });
    this.stage.tabIndex = -1; host.append(this.stage); this.stage.focus({preventScroll: true});
    this.effects = effectsFactory(this.stage, () => this.buttons([
      ['重試音效', () => { this.effects.playSound(); this.actions.replaceChildren(); }, true],
      ['查看已確認卡片', () => { if (this.results) this.show(0); }, false],
    ]));
    this.ready = this.effects.ready.then(() => {
      if (this.state !== 'PREPARING') return;
      this.lanes = Array.from({length: lanes}, () => this.lane());
      this.state = 'SPINNING'; this.startedAt = Date.now();
      this.status.textContent = '結果已核對，點擊畫面可跳過';
      this.effects.start(this.lanes.map(l => l.frame));
      if (this.results) this.land(this.results);
      if (this.skipRequested) this.skip();
    }).catch(() => {
      if (this.state === 'CLOSED') return;
      this.effects.dispose(); this.state = 'ASSET_ERROR';
      for (const l of this.lanes) l.spin?.cancel();
      this.status.textContent = '動畫素材載入失敗；合成結果已確認。';
      this.buttons([['查看已確認卡片', () => { if (this.results) this.show(0); }, true]]);
    });
  }
  lane() {
    const lane = el('div', 'csr-lane'), strip = el('div', 'csr-strip'), marker = el('div', 'csr-marker');
    const loop = marqueeCards(this.primaryFiller, this.secondaryFiller, 20);
    for (const card of [...loop, ...loop]) strip.append(cardNode(card.itemId, card.pool));
    lane.append(strip, marker); this.lanesBox.append(lane);
    const step = (strip.firstChild?.getBoundingClientRect().width || 84) + 8;
    const spin = strip.animate([{transform: 'translateX(0)'}, {transform: `translateX(${-loop.length * step}px)`}], {duration: 4400, iterations: Infinity});
    const frame = {readCardMotion: () => {
      const r = marker.getBoundingClientRect(), c = strip.firstChild.getBoundingClientRect();
      return {offset: r.left + r.width / 2 - strip.getBoundingClientRect().left - c.width / 2,
        step: c.width + 8, clearance: Math.max(0, (r.width - c.width) / 2)};
    }, getBoundingClientRect: () => {
      const r = marker.getBoundingClientRect(), c = strip.firstChild.getBoundingClientRect();
      return {left: r.left + (r.width - c.width) / 2, top: r.top + (r.height - c.height) / 2, width: c.width, height: c.height};
    }};
    return {lane, strip, spin, frame};
  }
  // results: [{itemId, pool, upgraded}] taken from a confirmed receipt only.
  land(results) {
    if (this.state === 'PREPARING' || this.state === 'ASSET_ERROR') { if (results.length === this.total) this.results = results; return; }
    if (this.state !== 'SPINNING' || results.length !== this.total) return;
    this.results = results;
    const wait = MIN_SPIN_MS - (Date.now() - this.startedAt);
    if (wait > 0) { this.state = 'QUEUED'; this.timers.push(setTimeout(() => { if (this.state !== 'QUEUED') return; this.state = 'SPINNING'; this.land(results); }, wait)); return; }
    this.state = 'LANDING'; this.results = results;
    warmArt(results.map(r => r.itemId), {limit: results.length, urgent: true});
    this.status.textContent = this.total > this.lanes.length ? `共 ${this.total} 張，顯示其中 ${this.lanes.length} 條・點擊畫面可跳過` : '點擊畫面可跳過';
    this.stage.classList.remove('csr-stopped');
    this.lanes.forEach((_, i) => {
      const res = results[i];
      const {lane, strip, spin} = this.lanes[i]; spin?.cancel();
      const decoys = marqueeCards(this.primaryFiller, this.secondaryFiller, 40);
      const before = decoys.slice(0, 30), after = decoys.slice(30);
      strip.replaceChildren(...before.map(c => cardNode(c.itemId, c.pool)), cardNode(res.itemId, res.pool, true), ...after.map(c => cardNode(c.itemId, c.pool)));
      const target = strip.children[before.length]; target.classList.add('csr-target');
      const w = target.getBoundingClientRect().width || 84, gap = 8, laneW = lane.getBoundingClientRect().width || 320;
      const end = laneW / 2 - (before.length * (w + gap) + w / 2), step = w + gap;
      const duration = Math.max(1000, REEL_MS - (Date.now() - this.startedAt) - (this.lanes.length - 1 - i) * 100);
      const anim = strip.animate(landingProfile().map(([offset, left]) => ({offset, transform: `translateX(${end + left * step}px)`,
        easing: offset < 0.46 ? 'linear' : 'ease-in-out'})),
      {duration, fill: 'forwards'});
      this.animations.push(anim); anim.finished.then(() => this.hit(i), () => {});
      this.effects.resetLane(i);
      this.timers.push(setTimeout(() => { if (!lane.classList.contains('csr-landed')) lane.classList.add('csr-teasing'); }, duration * TEASE_FROM));
    });
  }
  hit(i) {
    const {lane, strip} = this.lanes[i], res = this.results[i], target = strip.querySelector('.csr-target');
    if (this.state !== 'LANDING' || !target || lane.classList.contains('csr-landed')) return;
    lane.classList.remove('csr-teasing'); lane.classList.add('csr-landed');
    this.endings.push(this.effects.land(i, target));
    if (res.upgraded) {
      lane.classList.add('csr-upgraded');
      lane.append(el('span', 'csr-upgrade-badge', '升階！'));
    }
    if (++this.landed === this.lanes.length) this.done();
  }
  skip() {
    if (this.state === 'PREPARING') { this.skipRequested = true; return; }
    if (this.state === 'QUEUED' && this.results) { this.startedAt = Date.now() - MIN_SPIN_MS; this.state = 'SPINNING'; this.land(this.results); }
    if (this.state === 'LANDING') for (const a of this.animations) a.finish();
    else if (this.state === 'SHOW' && this.index < this.results.length - 1) this.show(this.index + 1);
  }
  done() {
    this.state = 'SETTLED'; this.status.textContent = ''; this.actions.replaceChildren();
    Promise.all(this.endings).then(() => {
      if (this.state !== 'SETTLED') return;
      this.timers.push(setTimeout(() => { if (this.state === 'SETTLED') this.show(0); }, 1000));
    });
  }
  // Single-card showcase: smoke jets start behind the card, so the card hides their core and
  // only the plume that spills past its edges is visible.
  show(index) {
    if (this.state === 'CLOSED') return;
    this.effects.dispose();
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
    const card = el('div', 'csr-show-card csr-show-plain');
    if (view.icon) {
      const img = el('img', 'csr-show-icon'); img.alt = ''; img.onerror = () => img.remove();
      paintIcon(img, view, true); card.append(img);
    }
    card.append(el('span', 'csr-show-plain-name', view.name));
    paintArt(card, view, '', true); // the result art was requested at confirmation; swap in place if still decoding
    const halo = el('div', 'csr-show-halo');
    // Halo sits above the smoke and below the card so the breathing glow reads first.
    const stageBox = el('div', 'csr-show-stage'); stageBox.append(smoke, halo, card);
    if (res.upgraded) {
      stageBox.append(el('span', 'csr-show-badge', '升階！'));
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
    this.state = 'DONE'; this.effects.dispose(); for (const l of this.lanes) l.spin?.cancel();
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
    this.state = 'CLOSED';
    this.effects.dispose(); this.stopSmoke();
    for (const t of this.timers) clearTimeout(t);
    for (const a of this.animations) a.cancel();
    for (const l of this.lanes) l.spin?.cancel();
    this.stage.remove(); this.onClose?.();
  }
}
