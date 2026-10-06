(function attachRiftViewer(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.roRiftViewer = api;
})(typeof globalThis === 'object' ? globalThis : this, function buildRiftViewer(root) {
  'use strict';

  // 奧丁之眼：Odin gave one eye to Mímir's well and in return sees across the
  // worlds. The rift is that eye opening onto Midgard, showing only what the
  // server has already reported about the character.

  const DEFAULTS = Object.freeze({
    width: 300,
    height: 220,
    cell: 24,
    delayMs: 900,
    staleMs: 3500,
    assetRoot: '/ro',
    sex: 'male',
    storageKey: 'ghostIsland.riftViewer.position',
    theme: 'c',
    themeStorageKey: 'ghostIsland.riftViewer.theme',
    themeRoot: '/assets/odin-eye/',
  });
  // roBrowserLegacy SpriteRenderer: size / 175 * xSize(5) => 35 sprite px per cell.
  const SPRITE_PX_PER_CELL = 35;
  const SPRITE = { width: 96, height: 160, originX: 48, originY: 108 };
  const HIT_MS = 260;
  const DAMAGE_MS = 1200;
  const IMPACT_DELAY_MS = 260;
  const FADE_AFTER_DEATH_MS = 900;
  const IDLE_SHRINK_MS = 25_000;
  const RUNES = 'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛏᛒᛖᛗᛚᛜᛞᛟ';
  const ICON_SIZE = 60;
  // Closed eye sigils, derived in RO pixel style from the
  // authorised reference art in ops/ro-stack/dashboard/assets/odin-eye.
  const THEMES = Object.freeze({
    a: { name: '金鴉枝眼', closed: 'a-closed.png', halo: '255, 196, 90', fringe: '255, 230, 150', core: '255, 248, 225', rune: '255, 214, 130', shard: ['255, 215, 140', '150, 190, 255'] },
    b: { name: '符文石盤', closed: 'b-closed.png', halo: '110, 230, 240', fringe: '220, 214, 196', core: '240, 250, 250', rune: '140, 240, 255', shard: ['225, 220, 205', '140, 240, 255'] },
    c: { name: '星空符文', closed: 'c-closed.png', halo: '90, 190, 255', fringe: '200, 220, 255', core: '235, 248, 255', rune: '140, 220, 255', shard: ['170, 220, 255', '255, 255, 255'] },
  });

  function easeOutBack(k) {
    const c = 1.4;
    return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2);
  }
  function makeRng(seed) {
    let state = seed >>> 0;
    return () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }
  function loadImage(src) {
    return new Promise((resolve) => {
      const image = new Image();
      image.decoding = 'async';
      image.onload = () => resolve(image);
      image.onerror = () => resolve(null);
      image.src = src;
    });
  }
  function angleDelta(a, b) {
    let d = a - b;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  function createRiftViewer(options = {}) {
    const core = options.core ?? root.roRiftCore;
    if (!core) throw new Error('roRiftCore is required');
    const opts = { ...DEFAULTS, ...options };
    const host = opts.container;
    const W = opts.width;
    const H = opts.height;
    const cell = opts.cell;
    const spriteScale = cell / SPRITE_PX_PER_CELL;
    const dpr = Math.min(2, root.devicePixelRatio || 1);
    const assetUrl = (value) => {
      const base = opts.assetRoot.replace(/\/$/, '');
      const text = String(value);
      return text.startsWith('/ro/') ? base + text.slice(3) : base + '/' + text.replace(/^\//, '');
    };

    const element = document.createElement('div');
    element.className = 'ro-rift';
    element.classList.add('is-closed');
    element.style.width = W + 'px';
    element.style.height = H + 'px';
    element.setAttribute('role', 'img');
    element.setAttribute('aria-label', '奧丁之眼：角色周圍的戰鬥景象');
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.className = 'ro-rift__canvas';
    const caption = document.createElement('div');
    caption.className = 'ro-rift__caption';
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'ro-rift__close';
    closeButton.setAttribute('aria-label', '闔上奧丁之眼');
    closeButton.textContent = '×';
    const icon = document.createElement('button');
    icon.type = 'button';
    icon.className = 'ro-rift__eye';
    icon.setAttribute('aria-label', '奧丁之眼');
    icon.title = '奧丁之眼';
    const iconImage = document.createElement('img');
    iconImage.alt = '';
    iconImage.draggable = false;
    icon.append(iconImage);
    element.append(canvas, caption, closeButton, icon);
    let theme = THEMES.c;
    function applyTheme(key) {
      const chosen = key in THEMES ? key : 'c';
      theme = THEMES[chosen];
      iconImage.src = opts.themeRoot + theme.closed;
      element.dataset.theme = chosen;
      return chosen;
    }
    let savedTheme = null;
    try {
      savedTheme = root.localStorage?.getItem(opts.themeStorageKey) ?? null;
    } catch {
      savedTheme = null;
    }
    let themeKey = applyTheme(savedTheme ?? opts.theme);
    host.append(element);

    const ctx = canvas.getContext('2d');
    const scene = document.createElement('canvas');
    scene.width = canvas.width;
    scene.height = canvas.height;
    const sctx = scene.getContext('2d');
    const noise = document.createElement('canvas');
    noise.width = 96;
    noise.height = 96;
    {
      const nctx = noise.getContext('2d');
      const data = nctx.createImageData(96, 96);
      const rng = makeRng(7);
      for (let index = 0; index < data.data.length; index += 4) {
        const value = Math.floor(rng() * 255);
        data.data[index] = value;
        data.data[index + 1] = value;
        data.data[index + 2] = value;
        data.data[index + 3] = 255;
      }
      nctx.putImageData(data, 0, 0);
    }

    // ---- rift outline --------------------------------------------------------
    const rng = makeRng(opts.seed ?? 1337);
    const POINTS = 72;
    const waves = [
      { k: 2, a: 0.07, p: rng() * 6.28 },
      { k: 3, a: 0.05, p: rng() * 6.28 },
      { k: 5, a: 0.035, p: rng() * 6.28 },
      { k: 9, a: 0.02, p: rng() * 6.28 },
    ];
    const outline = [];
    for (let index = 0; index < POINTS; index += 1) {
      const angle = (index / POINTS) * Math.PI * 2;
      let radius = 1;
      for (const wave of waves) radius += Math.sin(angle * wave.k + wave.p) * wave.a;
      radius += (rng() - 0.5) * 0.07;
      const spike = rng() < 0.09;
      if (spike) radius += 0.08 + rng() * 0.07;
      else if (rng() < 0.12) radius -= 0.05;
      outline.push({ angle: angle + (rng() - 0.5) * 0.04, radius, phase: rng() * Math.PI * 2, speed: 0.0011 + rng() * 0.0012, spike });
    }
    const makeCrack = (index, born = null) => {
      const segments = [];
      let bend = 0;
      const count = 2 + Math.floor(Math.random() * 3);
      for (let step = 0; step < count; step += 1) {
        bend += (Math.random() - 0.5) * 0.9;
        segments.push({ bend, length: 5 + Math.random() * 10 });
      }
      return { index, segments, phase: Math.random() * 10, born };
    };
    const cracks = outline.map((point, index) => (point.spike ? makeCrack(index) : null)).filter(Boolean);
    const shards = [];
    const runeMarks = [];
    const floatingRunes = [];

    const state = {
      open: false,
      openedAt: 0,
      closingAt: null,
      status: 'IDLE',
      lastArrival: null,
      lastCombatAt: 0,
      energy: 0.85,
      bumps: [],
      ripples: [],
      drag: { vx: 0, vy: 0, lastX: 0, lastY: 0, lastT: 0 },
      targetId: null,
      highlightId: null,
      attackStart: -1e9,
      facing: 0,
      hits: [],
      damages: [],
      monsterFx: new Map(),
      flashAt: -1e9,
      frame: null,
      lastShardAt: 0,
      lastRuneAt: 0,
      lastPositions: new Map(),
      appearance: { sex: 'M', hair: 1, equipment: [] },
      swingStart: -1e9,
      playerAction: 'stand',
      paperDollKey: '',
      paperDoll: null,
      ringShownAt: 0,
    };
    let timeline = core.createTimeline();
    // Server time axis: position, monsters and combat hits are placed by their
    // server timestamps, so the three stay in step and keep the server's rhythm.
    const serverClock = core.createServerClock();
    const stampFor = (serverMs) => {
      const perfNow = performance.now(), epochNow = Date.now();
      if (!Number.isFinite(serverMs)) return perfNow;
      serverClock.observe(serverMs, epochNow);
      return Math.min(perfNow, serverClock.toLocal(serverMs, perfNow, epochNow));
    };
    let source = options.source ?? null;
    let delayMs = opts.delayMs;
    let onEvent = options.onEvent ?? null;
    let onStatus = options.onStatus ?? null;

    // ---- assets --------------------------------------------------------------
    // The rift is silent by design: combat sound belongs to the Dashboard LOG,
    // which plays it once per line. See poc/rift-viewer/RESULTS.md.
    const assets = { showcase: null, monsterActions: new Map(), images: new Map(), grounds: new Map(), digits: [], lens: null };
    function image(src) {
      if (!src) return null;
      let record = assets.images.get(src);
      if (!record) {
        record = { image: null };
        assets.images.set(src, record);
        loadImage(src).then((loaded) => {
          record.image = loaded;
        });
      }
      return record.image;
    }
    async function loadJson(value) {
      try {
        const response = await fetch(assetUrl(value), { cache: 'default' });
        return response.ok ? await response.json() : null;
      } catch {
        return null;
      }
    }
    const ready = (async () => {
      const [showcase, actions, combat] = await Promise.all([
        loadJson('/ro/client/showcase/manifest.json'),
        loadJson('/ro/client/monster-actions/manifest.json'),
        loadJson('/ro/client/rift-actions/manifest.json'),
      ]);
      assets.showcase = showcase;
      assets.combat = combat;
      // Same paper-doll resolver the Dashboard showcase uses (weapon type,
      // shield, headgear view ids). Optional: without it only body + hair draw.
      try {
        await root.roAssetResolver?.load?.();
      } catch {
        // Equipment layers stay hidden when the asset index is unavailable.
      }
      for (const entry of Object.values(actions?.monsters ?? {}))
        if (Number.isSafeInteger(entry?.mobId) && entry.file)
          assets.monsterActions.set(entry.mobId, {
            ...entry,
            src: assetUrl('/ro/client/monster-actions/' + entry.file),
            metaUrl: entry.meta ? '/ro/client/monster-actions/' + entry.meta : null,
            // Frame rects are inlined in the manifest; older builds kept them per monster.
            detail: entry.actions ? { actions: entry.actions } : null,
            loading: false,
          });
      for (let digit = 0; digit < 10; digit += 1) assets.digits[digit] = assetUrl('/ro/client/damage/number-' + digit + '.png');
      assets.lens = assetUrl('/ro/client/damage/lens1.png');
    })();

    async function buildGround(map, meta) {
      let field = null;
      try {
        const response = await fetch(assetUrl('/ro/maps/' + encodeURIComponent(map) + '.fld2.bin'), { cache: 'default' });
        if (response.ok) {
          const bytes = new Uint8Array(await response.arrayBuffer());
          const width = bytes[0] | (bytes[1] << 8);
          const height = bytes[2] | (bytes[3] << 8);
          if (width && height && bytes.length === width * height + 4) field = { width, height, cells: bytes.subarray(4) };
        }
      } catch {
        field = null;
      }
      const width = field?.width ?? meta.mapWidth;
      const height = field?.height ?? meta.mapHeight;
      if (!width || !height) return null;
      const manifest = await loadJson('/ro/client/minimaps/manifest.json');
      const entry = manifest?.entries?.find((item) => item.map === map && item.availability === 'AVAILABLE');
      const minimap = entry?.webAsset ? await loadImage(assetUrl(entry.webAsset)) : null;
      const groundCanvas = document.createElement('canvas');
      groundCanvas.width = width;
      groundCanvas.height = height;
      const gctx = groundCanvas.getContext('2d', { willReadFrequently: true });
      if (minimap) {
        gctx.imageSmoothingEnabled = true;
        gctx.drawImage(minimap, 0, 0, width, height);
      }
      const pixels = gctx.getImageData(0, 0, width, height);
      const data = pixels.data;
      const grain = makeRng(width * 31 + height);
      for (let row = 0; row < height; row += 1) {
        const cellY = height - 1 - row;
        for (let column = 0; column < width; column += 1) {
          const offset = (row * width + column) * 4;
          const cell = field ? field.cells[cellY * width + column] : 1;
          const walkable = (cell & 1) === 1;
          const water = (cell & 4) === 4;
          const jitter = 0.9 + grain() * 0.2;
          let r = data[offset];
          let g = data[offset + 1];
          let b = data[offset + 2];
          if (data[offset + 3] < 16) [r, g, b] = walkable ? [66, 78, 52] : [22, 18, 30];
          if (water) {
            r = r * 0.4 + 30;
            g = g * 0.5 + 60;
            b = b * 0.5 + 110;
          } else if (!walkable && field) {
            r = r * 0.38 + 8;
            g = g * 0.34 + 4;
            b = b * 0.42 + 16;
          }
          // Seen through the well: dimmer and slightly drained of colour.
          const grey = (r + g + b) / 3;
          const dim = 0.72 * jitter;
          data[offset] = Math.min(255, (r * 0.8 + grey * 0.2) * dim);
          data[offset + 1] = Math.min(255, (g * 0.8 + grey * 0.2) * dim);
          data[offset + 2] = Math.min(255, (b * 0.8 + grey * 0.2) * dim + 6);
          data[offset + 3] = 255;
        }
      }
      gctx.putImageData(pixels, 0, 0);
      return { canvas: groundCanvas, width, height };
    }
    function ground(map, meta) {
      let record = assets.grounds.get(map);
      if (!record) {
        record = { value: null };
        assets.grounds.set(map, record);
        buildGround(map, meta).then((value) => {
          record.value = value;
          if (!value) assets.grounds.delete(map);
        });
      }
      return record.value;
    }

    // ---- data intake -----------------------------------------------------------
    const sink = {
      snapshot(live, serverMs) {
        const snapshot = core.normalizeSnapshot(live);
        if (!snapshot) return;
        const now = performance.now();
        state.lastArrival = now;
        timeline.pushSnapshot(snapshot, stampFor(Number(serverMs)));
      },
      position(map, x, y, serverMs) {
        if (!map || !Number.isFinite(x) || !Number.isFinite(y)) return;
        const now = performance.now();
        state.lastArrival = now;
        timeline.pushPosition(map, x, y, stampFor(Number(serverMs)));
      },
      lines(lines) {
        timeline.pushLines(lines, performance.now());
      },
      // Native combat events carry the server's millisecond timestamp.
      events(list) {
        // Observe the whole batch first: its newest fact bounds the clock offset,
        // so earlier facts of a late batch keep their spacing instead of piling up.
        const parsed = (Array.isArray(list) ? list : []).map((raw) => core.parseNativeCombatEvent(raw)).filter(Boolean);
        const epochNow = Date.now();
        for (const event of parsed) serverClock.observe(event.serverMs, epochNow);
        const perfNow = performance.now();
        for (const event of parsed)
          timeline.pushEvent(event, Math.min(perfNow, serverClock.toLocal(event.serverMs, perfNow, epochNow)));
      },
      appearance(value) {
        const hair = Number(value?.hair);
        state.appearance = {
          sex: value?.sex === 'F' ? 'F' : 'M',
          hair: Number.isSafeInteger(hair) && hair > 0 ? Math.min(42, hair) : 1,
          equipment: Array.isArray(value?.equipment) ? value.equipment : [],
        };
        state.paperDollKey = '';
      },
      status(value) {
        if (state.status === value) return;
        state.status = value;
        onStatus?.(value);
      },
    };

    // Screen-space centre of the rift and the angle toward a scene point.
    function angleTo(point) {
      return point ? Math.atan2(point.y - H / 2, point.x - W / 2) : Math.random() * Math.PI * 2;
    }
    function fx(id) {
      let record = state.monsterFx.get(id);
      if (!record) {
        record = { hurtAt: -1e9, diedAt: null, facing: 0 };
        state.monsterFx.set(id, record);
      }
      return record;
    }
    function markRune(now, point, strong) {
      runeMarks.push({ born: now, angle: angleTo(point), glyph: RUNES[Math.floor(Math.random() * RUNES.length)], strong });
    }

    function handleEvent(event, now) {
      const id = event.targetId ?? null;
      const point = id ? state.lastPositions.get(id) : null;
      state.lastCombatAt = now;
      switch (event.type) {
        case 'TARGET':
          state.targetId = id;
          state.energy = Math.min(1.3, state.energy + 0.12);
          state.bumps.push({ angle: angleTo(point), born: now, amount: 0.07, life: 500 });
          break;
        case 'ATTACK':
          state.attackStart = now;
          state.swingStart = now;
          if (id) state.targetId = id;
          break;
        case 'HIT':
          state.attackStart = now;
          // A HIT without a preceding ATTACK line still gets one swing.
          if (now - state.swingStart > 400) state.swingStart = now;
          state.energy = Math.min(1.3, state.energy + 0.2);
          if (id) {
            state.targetId = id;
            state.hits.push({ id, born: now + IMPACT_DELAY_MS });
            state.damages.push({ id, born: now + IMPACT_DELAY_MS, value: event.damage });
            fx(id).hurtAt = now + IMPACT_DELAY_MS;
          }
          state.bumps.push({ angle: angleTo(point), born: now + IMPACT_DELAY_MS, amount: 0.13, life: 520 });
          break;
        case 'KILL':
          state.energy = Math.min(1.3, state.energy + 0.45);
          if (id) fx(id).diedAt = now + IMPACT_DELAY_MS;
          if (id && state.targetId === id) state.targetId = null;
          state.ripples.push({ born: now + IMPACT_DELAY_MS });
          markRune(now + IMPACT_DELAY_MS, point, true);
          {
            const index = Math.floor(((angleTo(point) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * POINTS) % POINTS;
            cracks.push(makeCrack(index, now));
          }
          break;
        case 'LOOT':
          markRune(now, null, false);
          break;
        case 'MAP_CHANGE':
          state.flashAt = now;
          state.targetId = null;
          state.ripples.push({ born: now });
          break;
        default:
          break;
      }
      onEvent?.(event, { origin: riftOrigin(point) });
    }

    // Page coordinates of the rift centre, or of the monster involved.
    function riftOrigin(point) {
      const rect = element.getBoundingClientRect();
      const local = point ?? { x: W / 2, y: H / 2 };
      return { x: rect.left + local.x, y: rect.top + local.y - 10 };
    }

    // ---- outline dynamics ---------------------------------------------------------
    function outlinePoints(now) {
      let openY;
      let openX;
      if (state.closingAt !== null) {
        const k = Math.min(1, (now - state.closingAt) / 380);
        openY = Math.max(0.02, 1 - k);
        openX = 1 - k * 0.3;
      } else {
        const k = Math.min(1, (now - state.openedAt) / 900);
        openY = Math.max(0.03, easeOutBack(k));
        openX = 0.65 + 0.35 * Math.min(1, k * 1.4);
      }
      // Idle drains the eye; combat feeds it.
      const idle = now - Math.max(state.lastCombatAt, state.openedAt);
      const target = idle > IDLE_SHRINK_MS ? 0.62 : 0.85;
      state.energy += (target - state.energy) * 0.004;
      const power = 0.78 + 0.22 * Math.min(1.25, state.energy);
      openX *= 0.9 + 0.1 * power;
      openY *= power;
      state.bumps = state.bumps.filter((bump) => now < bump.born + bump.life);
      state.ripples = state.ripples.filter((ripple) => now < ripple.born + 1000);
      const drag = state.drag;
      drag.vx *= 0.9;
      drag.vy *= 0.9;
      const speed = Math.hypot(drag.vx, drag.vy);
      const cx = W / 2;
      const cy = H / 2;
      const rx = W * 0.37 * openX;
      const ry = H * 0.31 * openY;
      const tilt = -0.12;
      const cos = Math.cos(tilt);
      const sin = Math.sin(tilt);
      return outline.map((point) => {
        let radius = point.radius + Math.sin(now * point.speed + point.phase) * 0.014;
        for (const bump of state.bumps) {
          if (now < bump.born) continue;
          const k = (now - bump.born) / bump.life;
          const d = angleDelta(point.angle, bump.angle);
          radius += bump.amount * Math.exp(-(d * d) / 0.18) * Math.sin(Math.PI * Math.min(1, k * 1.6)) * (1 - k);
        }
        for (const ripple of state.ripples) {
          if (now < ripple.born) continue;
          const k = (now - ripple.born) / 1000;
          radius += 0.07 * (1 - k) * Math.sin(point.angle * 7 - k * 18);
        }
        let x = Math.cos(point.angle) * rx * radius;
        let y = Math.sin(point.angle) * ry * radius;
        if (speed > 1) {
          // The edge trails behind while the eye is dragged.
          const ux = drag.vx / speed;
          const uy = drag.vy / speed;
          const trailing = Math.max(0, -(Math.cos(point.angle) * ux + Math.sin(point.angle) * uy));
          const pull = Math.min(18, speed * 0.02) * trailing;
          x -= ux * pull;
          y -= uy * pull;
        }
        return { x: cx + x * cos - y * sin, y: cy + x * sin + y * cos, angle: point.angle };
      });
    }
    function tracePath(context, points) {
      context.beginPath();
      points.forEach((point, index) => (index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y)));
      context.closePath();
    }

    function drawDigits(context, value, x, y, alpha) {
      const text = String(value);
      const glyphs = [...text].map((digit) => image(assets.digits[Number(digit)]));
      context.save();
      context.globalAlpha = alpha;
      if (glyphs.every(Boolean)) {
        const total = glyphs.reduce((sum, glyph) => sum + glyph.naturalWidth + 1, 0);
        let cursor = x - total / 2;
        for (const glyph of glyphs) {
          context.drawImage(glyph, cursor, y - glyph.naturalHeight);
          cursor += glyph.naturalWidth + 1;
        }
      } else {
        context.font = 'bold 13px sans-serif';
        context.textAlign = 'center';
        context.lineWidth = 3;
        context.strokeStyle = '#000';
        context.fillStyle = '#fff';
        context.strokeText(text, x, y);
        context.fillText(text, x, y);
      }
      context.restore();
    }

    // ---- scene ------------------------------------------------------------------------
    function drawScene(now, renderTime) {
      const c = sctx;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = 1;
      c.filter = 'none';
      c.fillStyle = '#060a10';
      c.fillRect(0, 0, W, H);
      const view = timeline.view(renderTime);
      if (!view) return null;
      const self = view.self;
      const centerX = W / 2;
      const centerY = H / 2 + 12;
      const worldX = self.x + 0.5;
      const worldY = self.y + 0.5;
      const toScreen = (x, y) => ({ x: centerX + (x + 0.5 - worldX) * cell, y: centerY - (y + 0.5 - worldY) * cell });

      const field = ground(self.map, view.meta);
      if (field) {
        c.imageSmoothingEnabled = true;
        c.imageSmoothingQuality = 'high';
        c.drawImage(field.canvas, worldX - centerX / cell, field.height - worldY - centerY / cell, W / cell, H / cell, 0, 0, W, H);
      }
      c.save();
      c.globalAlpha = 0.07;
      c.globalCompositeOperation = 'overlay';
      const drift = (now * 0.01) % 96;
      for (let x = -96; x < W + 96; x += 96) for (let y = -96; y < H + 96; y += 96) c.drawImage(noise, x + drift, y + drift * 0.5);
      c.restore();

      const actors = [];
      for (const monster of view.monsters) {
        const effect = state.monsterFx.get(monster.id);
        let alpha = 1;
        if (effect?.diedAt != null && now >= effect.diedAt) {
          const dieMs = dieDuration(monster.mobId);
          alpha = 1 - Math.max(0, now - effect.diedAt - dieMs) / FADE_AFTER_DEATH_MS;
          if (alpha <= 0) continue;
        } else if (monster.gone && effect?.diedAt == null) {
          alpha = 1 - (renderTime - (monster.goneAt ?? renderTime)) / 450;
          if (alpha <= 0) continue;
        }
        actors.push({ kind: 'monster', monster, alpha, pos: monster.position });
      }
      actors.push({ kind: 'player', pos: self });
      actors.sort((a, b) => b.pos.y - a.pos.y);

      const ring = (id, color) => {
        const record = view.monsters.find((monster) => monster.id === id);
        if (!record || state.monsterFx.get(id)?.diedAt != null) return;
        const point = toScreen(record.position.x, record.position.y);
        c.save();
        c.strokeStyle = color;
        c.lineWidth = 1.3;
        c.beginPath();
        c.ellipse(point.x, point.y + 1, 0.45 * cell, 0.18 * cell, 0, 0, Math.PI * 2);
        c.stroke();
        c.restore();
      };
      ring(state.targetId, 'rgba(255, 90, 90, 0.6)');
      if (state.highlightId) ring(state.highlightId, 'rgba(255, 214, 120, 0.95)');

      const positions = new Map();
      for (const actor of actors) {
        const point = toScreen(actor.pos.x, actor.pos.y);
        c.save();
        c.globalAlpha = actor.alpha ?? 1;
        c.fillStyle = 'rgba(0,0,0,0.38)';
        c.beginPath();
        c.ellipse(point.x, point.y + 1, 0.36 * cell, 0.14 * cell, 0, 0, Math.PI * 2);
        c.fill();
        c.restore();
        if (actor.kind === 'monster') drawMonster(c, actor, point, now);
        else drawPlayer(c, view, point, now);
        positions.set(actor.kind === 'player' ? '@self' : actor.monster.id, point);
      }
      for (const [id, point] of positions) if (id !== '@self') state.lastPositions.set(id, point);

      if (state.highlightId && positions.has(state.highlightId)) {
        const point = positions.get(state.highlightId);
        c.save();
        c.font = '14px "Segoe UI Historic", "Noto Sans Runic", serif';
        c.textAlign = 'center';
        c.fillStyle = 'rgba(255, 220, 140, ' + (0.7 + 0.3 * Math.sin(now / 160)).toFixed(3) + ')';
        c.shadowColor = '#ffcf6a';
        c.shadowBlur = 8;
        c.fillText('ᚨ', point.x, point.y - 1.9 * cell);
        c.restore();
      }

      const lens = image(assets.lens);
      state.hits = state.hits.filter((hit) => now < hit.born + HIT_MS);
      for (const hit of state.hits) {
        if (now < hit.born || !lens) continue;
        const point = positions.get(hit.id);
        if (!point) continue;
        const k = (now - hit.born) / HIT_MS;
        c.save();
        c.globalCompositeOperation = 'screen';
        c.globalAlpha = 1 - k;
        c.translate(point.x, point.y - 0.6 * cell);
        for (let ray = 0; ray < 8; ray += 1) {
          c.save();
          c.rotate((ray * Math.PI) / 4);
          const length = 1.3 * cell * (0.2 + k * 0.8);
          c.drawImage(lens, -3, -length, 6, length);
          c.restore();
        }
        c.restore();
      }
      state.damages = state.damages.filter((damage) => now < damage.born + DAMAGE_MS);
      for (const damage of state.damages) {
        if (now < damage.born) continue;
        const point = positions.get(damage.id) ?? damage.anchor;
        if (!point) continue;
        damage.anchor = point;
        const k = (now - damage.born) / DAMAGE_MS;
        drawDigits(c, damage.value, point.x, point.y - 1.3 * cell - k * 22, k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4);
      }

      const vignette = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.18, W / 2, H / 2, Math.max(W, H) * 0.56);
      vignette.addColorStop(0, 'rgba(0,0,0,0)');
      vignette.addColorStop(0.7, 'rgba(4,14,26,0.45)');
      vignette.addColorStop(1, 'rgba(2,8,18,0.92)');
      c.fillStyle = vignette;
      c.fillRect(0, 0, W, H);
      c.save();
      c.globalCompositeOperation = 'screen';
      c.fillStyle = 'rgba(40, 90, 130, 0.10)';
      c.fillRect(0, 0, W, H);
      c.restore();
      return view;
    }

    // Per-monster frame rects are loaded the first time the monster is seen.
    function monsterDetail(mobId) {
      const entry = assets.monsterActions.get(mobId);
      if (!entry) return null;
      if (!entry.detail && !entry.loading && entry.metaUrl) {
        entry.loading = true;
        loadJson(entry.metaUrl).then((detail) => {
          entry.detail = detail;
        });
      }
      return entry.detail ? entry : null;
    }
    function dieDuration(mobId) {
      const die = monsterDetail(mobId)?.detail.actions.die;
      return die ? Math.max(...die.rects.map((list) => list.length)) * Math.max(...die.delayMs) : 0;
    }

    function drawMonster(c, actor, point, now) {
      const monster = actor.monster;
      const entry = monsterDetail(monster.mobId);
      const sheet = entry ? image(entry.src) : null;
      const effect = fx(monster.id);
      const moving = monster.previous && Math.hypot(monster.position.x - monster.previous.x, monster.position.y - monster.previous.y) > 0.02;
      if (moving) {
        const direction = core.roDirection(monster.position.x - monster.previous.x, monster.position.y - monster.previous.y);
        if (direction !== null) effect.facing = direction;
      }
      c.save();
      c.globalAlpha = Math.max(0, Math.min(1, actor.alpha));
      if (!sheet || !entry) {
        // No verified native sprite: only an indistinct shape is shown.
        const mist = c.createRadialGradient(point.x, point.y - 0.4 * cell, 1, point.x, point.y - 0.4 * cell, 0.6 * cell);
        mist.addColorStop(0, 'rgba(200,225,255,0.35)');
        mist.addColorStop(1, 'rgba(200,225,255,0)');
        c.fillStyle = mist;
        c.fillRect(point.x - cell, point.y - 1.2 * cell, 2 * cell, 1.6 * cell);
        c.restore();
        return;
      }
      let name = 'stand';
      let started = 0;
      let once = false;
      if (effect.diedAt != null && now >= effect.diedAt) {
        name = 'die';
        started = effect.diedAt;
        once = true;
      } else if (now >= effect.hurtAt && now < effect.hurtAt + 400) {
        name = 'hurt';
        started = effect.hurtAt;
        once = true;
      } else if (moving) name = 'move';
      const actions = entry.detail.actions;
      const action = actions[name] ?? actions.stand;
      const direction = effect.facing;
      const count = action.rects[direction].length;
      const delay = Math.max(40, action.delayMs[direction]);
      const elapsed = now - started;
      const frame = once ? Math.min(count - 1, Math.floor(elapsed / delay)) : Math.floor(now / delay) % count;
      const rect = action.rects[direction][frame];
      if (!rect) {
        c.restore();
        return;
      }
      const [sx, sy, sw, sh, ox, oy] = rect;
      c.imageSmoothingEnabled = true;
      c.drawImage(sheet, sx, sy, sw, sh, point.x - ox * spriteScale, point.y - oy * spriteScale, sw * spriteScale, sh * spriteScale);
      c.restore();
    }

    const FIRST_JOB_ID = { novice: 0, swordsman: 1, mage: 2, archer: 3, acolyte: 4, merchant: 5, thief: 6, taekwon: 4046, supernovice: 23, gunslinger: 24, ninja: 25 };
    const LAYER_ORDER = [
      ['headTop', 'back'], ['headMid', 'back'], ['headLow', 'back'], ['weapon', 'back'], ['hair', 'back'], ['shield', 'back'],
      ['body', 'main'],
      ['shield', 'front'], ['weapon', 'front'], ['hair', 'front'], ['headLow', 'front'], ['headMid', 'front'], ['headTop', 'front'],
    ];
    const WEAPON_KEY_BY_TYPE = { bow: 'bow', dagger: 'dagger', '1hsword': 'sword', '2hsword': 'twoHandSword', '1hspear': 'spear', '2hspear': 'twoHandSpear', '1haxe': 'axe', '2haxe': 'twoHandAxe', mace: 'club', staff: 'rod', revolver: 'revolver' };
    // roBrowserLegacy 6470972 src/DB/Jobs/WeaponAction.js: 0/1/2 = ATTACK1/2/3.
    const WEAPON_ACTION = {
      'novice-female': { none: 0, rod: 1, sword: 1, twoHandSword: 1, axe: 1, twoHandAxe: 1, club: 1, dagger: 2 },
      'novice-male': { none: 0, dagger: 1, rod: 2, sword: 2, twoHandSword: 2, axe: 2, twoHandAxe: 2, club: 2 },
      swordsman: { none: 0, dagger: 1, sword: 1, twoHandSword: 1, axe: 1, twoHandAxe: 1, club: 1, spear: 2, twoHandSpear: 2 },
      mage: { none: 0, rod: 1, dagger: 2 },
      archer: { none: 0, bow: 1, dagger: 2 },
      acolyte: { none: 0, rod: 1, club: 1 },
      merchant: { none: 0, club: 1, axe: 1, twoHandAxe: 1, sword: 1, twoHandSword: 1, dagger: 2 },
      thief: { none: 0, sword: 1, twoHandSword: 1, dagger: 1, bow: 2 },
    };
    function attackActionFor(job, sexName, weaponKey) {
      const table = WEAPON_ACTION[job + '-' + sexName] ?? WEAPON_ACTION[job];
      const index = table?.[weaponKey ?? 'none'] ?? 0;
      return ['attack1', 'attack2', 'attack3'][index];
    }

    // Paper-doll layers for the current look, resolved with the Dashboard
    // resolver so the rift shows the same weapon / shield / headgear. Combat
    // actions come from the rift-actions sheets built from the same client.
    function paperDoll(jobId) {
      const body = core.bodyForJob(jobId ?? 0);
      const resolver = root.roAssetResolver;
      const key = [body.key, state.appearance.sex, state.appearance.hair, resolver?.version?.() ?? '', state.appearance.equipment.map((item) => item.slot + ':' + item.itemId).join(',')].join('|');
      if (state.paperDollKey === key && state.paperDoll) return state.paperDoll;
      const sexName = state.appearance.sex === 'F' ? 'female' : 'male';
      const manifest = assets.showcase;
      if (!manifest || !body.key) return null;
      let layers = null;
      if (resolver?.resolvePaperDoll && resolver.version?.()) {
        layers = resolver.resolvePaperDoll(
          { character: { classId: FIRST_JOB_ID[body.key], sex: state.appearance.sex, hair: state.appearance.hair }, equipment: state.appearance.equipment },
          manifest,
        ).layers;
      }
      if (!layers) layers = { body: manifest.body?.[body.key + '-' + sexName] ?? null, hair: manifest.hair?.[sexName + '-' + state.appearance.hair] ?? null };
      const rightHand = state.appearance.equipment.find((item) => item.slot === 'rightHand');
      const weapon = rightHand ? resolver?.resolveEquipmentAsset?.(rightHand) : null;
      const weaponType = String(rightHand?.weaponType ?? weapon?.weaponType ?? '').toLowerCase();
      const weaponKey = rightHand ? weapon?.paperDollAsset?.key ?? WEAPON_KEY_BY_TYPE[weaponType] ?? null : null;
      const combat = assets.combat;
      const jobSex = body.key + '-' + sexName;
      // Merge combat actions into each layer so one lookup serves every action.
      const merge = (base, extra) => (base || extra ? { ...(base ?? {}), ...(extra ?? {}) } : null);
      const merged = {
        ...layers,
        body: merge(layers.body, combat?.body?.[jobSex]),
        hair: merge(layers.hair, combat?.hair?.[sexName + '-' + state.appearance.hair]),
        weapon: weaponKey ? merge(layers.weapon, combat?.weapon?.[weaponKey]?.[jobSex]) : layers.weapon,
      };
      state.paperDoll = { layers: merged, weaponKey, attack: attackActionFor(body.key, sexName, weaponKey) };
      state.paperDollKey = key;
      return state.paperDoll;
    }

    function actionDuration(asset) {
      if (!asset) return 0;
      return Math.max(...(asset.frameCounts ?? [1])) * Math.max(25, asset.delay ?? 100);
    }

    function drawPlayer(c, view, point, now) {
      const doll = paperDoll(view.meta.jobId);
      const moving = view.before && Math.hypot(view.self.x - view.before.x, view.self.y - view.before.y) > 0.02;
      const target = view.monsters.find((monster) => monster.id === state.targetId && !monster.gone);
      const layerAsset = (layer, name) => layer?.[name] ?? null;
      const swingAsset = layerAsset(doll?.layers?.body, doll?.attack);
      const swinging = swingAsset && now - state.swingStart < actionDuration(swingAsset);
      let actionName = 'stand';
      if (Number(view.meta.hp) === 0 && doll?.layers?.body?.die) actionName = 'die';
      else if (swinging) actionName = doll.attack;
      else if (moving) actionName = 'walk';
      // READYFIGHT: the stance RO holds between swings while engaged.
      else if (target || now - state.attackStart < 1500) actionName = doll?.layers?.body?.readyFight ? 'readyFight' : 'attack';
      state.playerAction = actionName;
      if (moving && !swinging) {
        const direction = core.roDirection(view.self.x - view.before.x, view.self.y - view.before.y);
        if (direction !== null) state.facing = direction;
      } else if (target) {
        const direction = core.roDirection(target.position.x - view.self.x, target.position.y - view.self.y);
        if (direction !== null) state.facing = direction;
      }
      const bodyAsset = layerAsset(doll?.layers?.body, actionName) ?? layerAsset(doll?.layers?.body, 'stand');
      const bodySheet = bodyAsset ? image(assetUrl(bodyAsset.src)) : null;
      c.save();
      if (!bodySheet) {
        c.fillStyle = 'rgba(230, 240, 255, 0.5)';
        c.beginPath();
        c.ellipse(point.x, point.y - 0.9 * cell, 0.3 * cell, 0.9 * cell, 0, 0, Math.PI * 2);
        c.fill();
        c.restore();
        return;
      }
      const count = Math.max(1, Number(bodyAsset.frameCounts?.[state.facing] ?? bodyAsset.columns ?? 1));
      const delay = Math.max(25, bodyAsset.delay ?? 100);
      // Stand / sit frames are head directions; one-shot actions hold their last frame.
      const frame = actionName === 'stand' || actionName === 'sit'
        ? 0
        : actionName === doll.attack
          ? Math.min(count - 1, Math.floor((now - state.swingStart) / delay))
          : actionName === 'die'
            ? count - 1
            : Math.floor(now / delay) % count;
      // rowBase: combined sheets stack every action; showcase sheets start at row 0.
      const drawSheet = (asset, src, rowBase = 0) => {
        const sheet = src ? image(assetUrl(src)) : null;
        if (!sheet) return;
        const layerCount = Math.max(1, Number(asset.frameCounts?.[state.facing] ?? 1));
        const layerFrame = Math.min(frame, layerCount - 1);
        // Welded to the body head anchor of the exact frame (layerAnchorOffset).
        const own = asset.anchors?.[state.facing]?.[layerFrame];
        const anchor = bodyAsset.anchors?.[state.facing]?.[frame];
        const dx = own && anchor && asset !== bodyAsset ? anchor.offsetX - own.offsetX : 0;
        const dy = own && anchor && asset !== bodyAsset ? anchor.offsetY - own.offsetY : 0;
        c.drawImage(
          sheet,
          layerFrame * SPRITE.width,
          (rowBase + state.facing) * SPRITE.height,
          SPRITE.width,
          SPRITE.height,
          point.x + (dx - SPRITE.originX) * spriteScale,
          point.y + (dy - SPRITE.originY) * spriteScale,
          SPRITE.width * spriteScale,
          SPRITE.height * spriteScale,
        );
      };
      for (const [name, part] of LAYER_ORDER) {
        const layer = doll.layers?.[name];
        const asset = name === 'body' ? bodyAsset : layerAsset(layer, actionName) ?? (actionName === 'readyFight' ? layerAsset(layer, 'attack') : null) ?? layerAsset(layer, 'stand');
        if (!asset) continue;
        if (part === 'main') drawSheet(asset, asset.src, asset.row ?? 0);
        else if (part === 'back') drawSheet(asset, asset.backSrc, asset.backRow ?? asset.row ?? 0);
        else drawSheet(asset, asset.frontSrc ?? (asset.backSrc ? null : asset.src), asset.row ?? 0);
      }
      c.restore();
    }

    function statusText(now) {
      if (state.status === 'AUTH_REQUIRED') return '奧丁之眼尚未認得你（需要登入）';
      if (state.status === 'UNAVAILABLE' && !state.lastArrival) return '泉水映不出這裡的景象';
      if (!state.lastArrival) return '奧丁之眼緩緩睜開⋯⋯';
      if (now - state.lastArrival > opts.staleMs) return '密米爾之泉起了漣漪，景象逐漸模糊⋯⋯';
      return '';
    }

    // ---- frame -------------------------------------------------------------------------
    function render(now) {
      state.frame = null;
      if (!state.open && state.closingAt === null) return;
      if (state.closingAt !== null && now - state.closingAt > 400) {
        state.closingAt = null;
        element.classList.add('is-closed');
        element.classList.remove('is-open');
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        caption.hidden = true;
        return;
      }
      const renderTime = now - delayMs;
      drawScene(now, renderTime);
      for (const event of timeline.due(renderTime)) handleEvent(event, now);
      for (const [id, record] of state.monsterFx)
        if (record.diedAt != null && now - record.diedAt > 8000) state.monsterFx.delete(id);

      const message = statusText(now);
      const staleness = state.lastArrival ? Math.min(1, Math.max(0, (now - state.lastArrival - opts.staleMs) / 2500)) : 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const points = outlinePoints(now);
      const glow = 0.55 + 0.45 * Math.min(1, state.energy);

      ctx.save();
      tracePath(ctx, points);
      ctx.shadowColor = 'rgba(' + theme.halo + ', ' + (0.6 + 0.35 * glow).toFixed(3) + ')';
      ctx.shadowBlur = 16 + 14 * glow;
      ctx.fillStyle = '#050b12';
      ctx.fill();
      ctx.restore();

      ctx.save();
      tracePath(ctx, points);
      ctx.clip();
      ctx.drawImage(scene, 0, 0, W, H);
      if (staleness > 0) {
        ctx.globalAlpha = 0.25 + staleness * 0.5;
        ctx.fillStyle = '#03070c';
        ctx.fillRect(0, 0, W, H);
        ctx.globalAlpha = 0.12 + staleness * 0.18;
        ctx.globalCompositeOperation = 'screen';
        const ox = Math.floor(Math.random() * 96);
        const oy = Math.floor(Math.random() * 96);
        for (let x = -96; x < W; x += 96) for (let y = -96; y < H; y += 96) ctx.drawImage(noise, x + ox, y + oy);
      }
      const flash = now - state.flashAt;
      if (flash < 500) {
        ctx.globalAlpha = 1 - flash / 500;
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = 'rgba(170,220,255,0.9)';
        ctx.fillRect(0, 0, W, H);
      }
      ctx.restore();

      // Edge of the well: cold halo, split fringe, silver core.
      ctx.save();
      ctx.lineJoin = 'round';
      tracePath(ctx, points);
      ctx.strokeStyle = 'rgba(' + theme.halo + ', ' + (0.25 + 0.2 * glow).toFixed(3) + ')';
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.translate(-1, 0);
      tracePath(ctx, points);
      ctx.strokeStyle = 'rgba(' + theme.fringe + ', 0.45)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.translate(2, 0);
      tracePath(ctx, points);
      ctx.strokeStyle = 'rgba(80, 230, 255, 0.55)';
      ctx.stroke();
      ctx.translate(-1, 0);
      tracePath(ctx, points);
      ctx.strokeStyle = 'rgba(' + theme.core + ', 0.92)';
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.lineWidth = 0.8;
      for (let index = cracks.length - 1; index >= 0; index -= 1) {
        const crack = cracks[index];
        let life = 1;
        if (crack.born !== null) {
          life = 1 - (now - crack.born) / 2400;
          if (life <= 0) {
            cracks.splice(index, 1);
            continue;
          }
        }
        const start = points[crack.index];
        const base = Math.atan2(start.y - H / 2, start.x - W / 2);
        const flicker = (0.35 + 0.45 * Math.abs(Math.sin(now * 0.004 + crack.phase))) * life;
        ctx.strokeStyle = 'rgba(210, 235, 255, ' + flicker.toFixed(3) + ')';
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        let x = start.x;
        let y = start.y;
        for (const segment of crack.segments) {
          x += Math.cos(base + segment.bend) * segment.length;
          y += Math.sin(base + segment.bend) * segment.length;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.restore();

      // Runes flare on the rim when a kill or loot is witnessed.
      ctx.save();
      ctx.font = '13px "Segoe UI Historic", "Noto Sans Runic", serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let index = runeMarks.length - 1; index >= 0; index -= 1) {
        const mark = runeMarks[index];
        if (now < mark.born) continue;
        const k = (now - mark.born) / 1600;
        if (k >= 1) {
          runeMarks.splice(index, 1);
          continue;
        }
        const nearest = points.reduce((best, point) => (Math.abs(angleDelta(point.angle, mark.angle)) < Math.abs(angleDelta(best.angle, mark.angle)) ? point : best));
        const out = 10 + k * 8;
        const x = nearest.x + Math.cos(mark.angle) * out;
        const y = nearest.y + Math.sin(mark.angle) * out;
        ctx.fillStyle = 'rgba(' + theme.rune + ', ' + ((mark.strong ? 1 : 0.7) * (1 - k)).toFixed(3) + ')';
        ctx.shadowColor = 'rgb(' + theme.rune + ')';
        ctx.shadowBlur = 10;
        ctx.fillText(mark.glyph, x, y);
      }
      ctx.restore();

      // Faint runes rise from the rim, as if they were holding the tear open.
      // More and brighter runes while combat feeds the eye; a burst on opening.
      const opening = state.closingAt === null && now - state.openedAt < 1200;
      const runeGap = opening ? 35 : 150 / Math.max(0.45, Math.min(1.3, state.energy));
      if (state.closingAt === null && now - state.lastRuneAt > runeGap) {
        state.lastRuneAt = now;
        // Runes stay on the rim and move outward from it, never across the
        // centre where the character stands. The upward lift is small so
        // runes on the lower edge still travel away from the tear.
        const from = points[Math.floor(Math.random() * points.length)];
        const outward = Math.atan2(from.y - H / 2, from.x - W / 2);
        const speed = 7 + Math.random() * 7;
        floatingRunes.push({
          x: from.x + Math.cos(outward) * 3,
          y: from.y + Math.sin(outward) * 3,
          vx: Math.cos(outward) * speed,
          vy: Math.sin(outward) * speed - (4 + Math.random() * 5),
          sway: Math.random() * Math.PI * 2,
          born: now,
          life: 2000 + Math.random() * 1500,
          size: 12 + Math.random() * 6,
          peak: 0.6 + Math.random() * 0.3,
          glyph: RUNES[Math.floor(Math.random() * RUNES.length)],
        });
      }
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const fade = state.closingAt !== null ? Math.max(0, 1 - (now - state.closingAt) / 300) : 1;
      for (let index = floatingRunes.length - 1; index >= 0; index -= 1) {
        const rune = floatingRunes[index];
        const age = now - rune.born;
        if (age > rune.life) {
          floatingRunes.splice(index, 1);
          continue;
        }
        const k = age / rune.life;
        const t = age / 1000;
        // Quick fade in, hold, then dissolve while rising.
        const alpha = rune.peak * Math.min(1, k * 6) * Math.min(1, (1 - k) * 2.2) * fade * (0.85 + 0.15 * glow);
        if (alpha <= 0.01) continue;
        const px = rune.x + rune.vx * t + Math.sin(t * 1.6 + rune.sway) * 2;
        const py = rune.y + rune.vy * t;
        ctx.font = 'bold ' + rune.size + 'px "Segoe UI Historic", "Noto Sans Runic", serif';
        ctx.shadowColor = 'rgb(' + theme.rune + ')';
        ctx.shadowBlur = 10;
        ctx.fillStyle = 'rgba(' + theme.rune + ', ' + Math.min(0.95, alpha).toFixed(3) + ')';
        ctx.fillText(rune.glyph, px, py);
        // Bright core so the glyph reads on both the dark LOG and the ground.
        ctx.shadowBlur = 0;
        ctx.fillStyle = 'rgba(255, 255, 255, ' + Math.min(0.7, alpha * 0.55).toFixed(3) + ')';
        ctx.fillText(rune.glyph, px, py);
      }
      ctx.restore();

      if (state.closingAt === null && now - state.lastShardAt > 110 / Math.max(0.5, glow)) {
        state.lastShardAt = now;
        const from = points[Math.floor(Math.random() * points.length)];
        const angle = Math.atan2(from.y - H / 2, from.x - W / 2) + (Math.random() - 0.5) * 0.6;
        shards.push({
          x: from.x,
          y: from.y,
          vx: Math.cos(angle) * (6 + Math.random() * 10),
          vy: Math.sin(angle) * (6 + Math.random() * 10),
          born: now,
          life: 1400 + Math.random() * 1500,
          size: 1.2 + Math.random() * 2.4,
          spin: Math.random() * Math.PI,
          hue: Math.random() < 0.7 ? theme.shard[0] : theme.shard[1],
        });
      }
      ctx.save();
      for (let index = shards.length - 1; index >= 0; index -= 1) {
        const shard = shards[index];
        const age = now - shard.born;
        if (age > shard.life) {
          shards.splice(index, 1);
          continue;
        }
        const t = age / 1000;
        const k = age / shard.life;
        ctx.save();
        ctx.translate(shard.x + shard.vx * t, shard.y + shard.vy * t);
        ctx.rotate(shard.spin + t * 2);
        ctx.fillStyle = 'rgba(' + shard.hue + ', ' + (0.8 * (1 - k)).toFixed(3) + ')';
        ctx.beginPath();
        ctx.moveTo(0, -shard.size);
        ctx.lineTo(shard.size * 0.7, shard.size);
        ctx.lineTo(-shard.size * 0.7, shard.size * 0.6);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();

      caption.textContent = message;
      caption.hidden = !message;
      state.frame = requestAnimationFrame(render);
    }

    // ---- dragging -------------------------------------------------------------------------
    let drag = null;
    function clampPosition(left, top) {
      const maxLeft = Math.max(0, host.clientWidth - W);
      const maxTop = Math.max(0, host.clientHeight - H);
      return { left: Math.min(maxLeft, Math.max(0, left)), top: Math.min(maxTop, Math.max(0, top)) };
    }
    function place(left, top) {
      const position = clampPosition(left, top);
      element.style.left = position.left + 'px';
      element.style.top = position.top + 'px';
      return position;
    }
    function restorePosition() {
      let saved = null;
      try {
        saved = JSON.parse(root.localStorage?.getItem(opts.storageKey) ?? 'null');
      } catch {
        saved = null;
      }
      if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) place(saved.left, saved.top);
      else place(host.clientWidth - W - 12, host.clientHeight - H - 12);
    }
    // Pointer handling without pointer capture: capture retargets the click to
    // the container, so the eye never received it. Movement is tracked on the
    // window instead, and a press that barely moves is treated as a click.
    const onPointerMove = (event) => {
      if (!drag || drag.id !== event.pointerId) return;
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 6) {
        if (!drag.moved) element.classList.add('is-dragging');
        drag.moved = true;
      }
      if (!drag.moved) return;
      event.preventDefault();
      const now = performance.now();
      const dt = Math.max(8, now - state.drag.lastT);
      state.drag.vx = state.drag.vx * 0.5 + ((event.clientX - state.drag.lastX) / dt) * 1000 * 0.5;
      state.drag.vy = state.drag.vy * 0.5 + ((event.clientY - state.drag.lastY) / dt) * 1000 * 0.5;
      state.drag.lastX = event.clientX;
      state.drag.lastY = event.clientY;
      state.drag.lastT = now;
      place(event.clientX - drag.dx, event.clientY - drag.dy);
    };
    const endDrag = (event) => {
      if (!drag || drag.id !== event.pointerId) return;
      const finished = drag;
      drag = null;
      root.removeEventListener('pointermove', onPointerMove);
      root.removeEventListener('pointerup', endDrag);
      root.removeEventListener('pointercancel', endDrag);
      element.classList.remove('is-dragging');
      if (!finished.moved) {
        // A tap on the closed eye opens it.
        if (event.type === 'pointerup' && finished.onEye && !state.open) api.open();
        return;
      }
      try {
        root.localStorage?.setItem(opts.storageKey, JSON.stringify({ left: element.offsetLeft, top: element.offsetTop }));
      } catch {
        // Position memory is optional.
      }
    };
    element.addEventListener('pointerdown', (event) => {
      if (event.target === closeButton || event.button !== 0) return;
      const onEye = event.target === icon || icon.contains(event.target);
      if (!state.open && !onEye) return;
      drag = { id: event.pointerId, dx: event.clientX - element.offsetLeft, dy: event.clientY - element.offsetTop, startX: event.clientX, startY: event.clientY, moved: false, onEye };
      state.drag.lastX = event.clientX;
      state.drag.lastY = event.clientY;
      state.drag.lastT = performance.now();
      root.addEventListener('pointermove', onPointerMove);
      root.addEventListener('pointerup', endDrag);
      root.addEventListener('pointercancel', endDrag);
    });
    closeButton.addEventListener('click', () => api.close());
    // Keyboard: Enter / Space on the focused eye opens it.
    icon.addEventListener('keydown', (event) => {
      if ((event.key === 'Enter' || event.key === ' ') && !state.open) {
        event.preventDefault();
        api.open();
      }
    });
    icon.addEventListener('click', (event) => event.preventDefault());
    const onResize = () => place(element.offsetLeft, element.offsetTop);
    root.addEventListener?.('resize', onResize);
    // The LOG window may be hidden (0×0) when the eye mounts; place it again
    // whenever the host gains or changes size.
    const hostObserver = root.ResizeObserver ? new root.ResizeObserver(() => restorePosition()) : null;
    hostObserver?.observe(host);
    const onVisibility = () => {
      if (!state.open) return;
      if (document.hidden) source?.stop();
      else {
        timeline.reset();
        state.lastArrival = null;
        void source?.start(sink);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    requestAnimationFrame(restorePosition);
    const api = {
      element,
      ready,
      open() {
        if (state.open) return;
        state.open = true;
        state.closingAt = null;
        state.openedAt = performance.now();
        state.lastArrival = null;
        state.energy = 0.85;
        floatingRunes.length = 0;
        timeline.reset();
        element.classList.remove('is-closed');
        element.classList.add('is-open');
        void source?.start(sink);
        if (state.frame === null) state.frame = requestAnimationFrame(render);
      },
      close() {
        if (!state.open) return;
        state.open = false;
        state.closingAt = performance.now();
        source?.stop();
        opts.onClose?.();
        if (state.frame === null) state.frame = requestAnimationFrame(render);
      },
      toggle() {
        if (state.open) api.close();
        else api.open();
      },
      isOpen: () => state.open,
      reset() {
        timeline.reset();
        state.lastArrival = null;
        state.targetId = null;
        state.monsterFx.clear();
        state.lastPositions.clear();
        state.hits.length = 0;
        state.damages.length = 0;
        state.attackStart = -1e9;
        state.swingStart = -1e9;
        state.playerAction = 'stand';
      },
      // Read-only diagnostics for previews and tests.
      diagnostics: () => ({ playerAction: state.playerAction, attack: state.paperDoll?.attack ?? null, weaponKey: state.paperDoll?.weaponKey ?? null }),
      setTheme(key) {
        themeKey = applyTheme(key);
        try {
          root.localStorage?.setItem(opts.themeStorageKey, themeKey);
        } catch {
          // Theme memory is optional.
        }
        return themeKey;
      },
      getTheme: () => themeKey,
      themes: () => Object.fromEntries(Object.entries(THEMES).map(([key, value]) => [key, value.name])),
      // A LOG line can point at the monster it describes.
      setHighlight(id) {
        state.highlightId = id ? String(id) : null;
      },
      setSource(next) {
        const wasOpen = state.open;
        source?.stop();
        source = next;
        timeline.reset();
        state.lastArrival = null;
        state.targetId = null;
        state.status = 'IDLE';
        if (wasOpen) void source?.start(sink);
      },
      setDelay(ms) {
        delayMs = Math.max(0, Number(ms) || 0);
      },
      delay: () => delayMs,
      // Milliseconds until a server timestamp is played (the LOG line waits the same time).
      delayFor(serverMs) {
        const perfNow = performance.now();
        const local = Number.isFinite(serverMs) ? Math.min(perfNow, serverClock.toLocal(serverMs, perfNow, Date.now())) : perfNow;
        return Math.max(0, local + delayMs - perfNow);
      },
      set onEvent(handler) {
        onEvent = handler;
      },
      set onStatus(handler) {
        onStatus = handler;
      },
      destroy() {
        api.close();
        source?.stop();
        if (state.frame !== null) cancelAnimationFrame(state.frame);
        root.removeEventListener?.('resize', onResize);
        hostObserver?.disconnect();
        document.removeEventListener('visibilitychange', onVisibility);
        element.remove();
      },
    };
    return api;
  }

  return { createRiftViewer };
});
