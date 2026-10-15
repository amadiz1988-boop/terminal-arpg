// G8L-203: integer paper-doll scaling. The equipment preview renders the
// character rig at one uniform integer scale chosen from the opaque bounds of
// every authored frame, so every job/sex shows the whole character at the same
// pixel density instead of a fixed fractional CSS scale.
(function (global) {
  // G8L-203 ruling (2026-10-15): no 3x floor; small frames drop to 2x/1x
  // rather than crop the character or resize the frame.
  const MIN_SCALE = 1;
  const MAX_SCALE = 4;
  // Ground shadow ellipse in unscaled frame pixels, centred on the feet origin.
  const SHADOW = Object.freeze({ width: 20, height: 6 });

  // Opaque bounds of each frameWidth x frameHeight cell of an RGBA sheet.
  // Returns cells[row][column] = { left, top, right, bottom } (right/bottom
  // exclusive, cell-local) or null for a fully transparent cell.
  function cellBounds(rgba, width, height, frameWidth, frameHeight) {
    const columns = Math.floor(width / frameWidth);
    const rows = Math.floor(height / frameHeight);
    const cells = Array.from({ length: rows }, () => Array(columns).fill(null));
    for (let y = 0; y < rows * frameHeight; y += 1) {
      const row = Math.floor(y / frameHeight);
      const localY = y - row * frameHeight;
      for (let x = 0; x < columns * frameWidth; x += 1) {
        if (rgba[(y * width + x) * 4 + 3] === 0) continue;
        const column = Math.floor(x / frameWidth);
        const localX = x - column * frameWidth;
        const cell = cells[row][column];
        if (!cell) {
          cells[row][column] = { left: localX, top: localY, right: localX + 1, bottom: localY + 1 };
          continue;
        }
        if (localX < cell.left) cell.left = localX;
        if (localX + 1 > cell.right) cell.right = localX + 1;
        if (localY + 1 > cell.bottom) cell.bottom = localY + 1;
      }
    }
    return cells;
  }

  function unionBounds(current, next, dx = 0, dy = 0) {
    if (!next) return current;
    const moved = { left: next.left + dx, top: next.top + dy, right: next.right + dx, bottom: next.bottom + dy };
    if (!current) return moved;
    return {
      left: Math.min(current.left, moved.left),
      top: Math.min(current.top, moved.top),
      right: Math.max(current.right, moved.right),
      bottom: Math.max(current.bottom, moved.bottom),
    };
  }

  // scale = min(MAX, largest integer that fits), never below MIN (1x). Only when
  // even 1x does not fit is `fits` false so the caller can surface the overflow.
  function fitScale(bounds, frameWidth, frameHeight) {
    const width = bounds ? bounds.right - bounds.left : 0;
    const height = bounds ? bounds.bottom - bounds.top : 0;
    if (!(width > 0 && height > 0 && frameWidth > 0 && frameHeight > 0))
      return { scale: MIN_SCALE, largestFit: 0, fits: false, width, height };
    const largestFit = Math.floor(Math.min(frameWidth / width, frameHeight / height));
    return {
      scale: Math.max(MIN_SCALE, Math.min(MAX_SCALE, largestFit)),
      largestFit,
      fits: largestFit >= MIN_SCALE,
      width,
      height,
    };
  }

  // Top-left of the unscaled frame inside the viewport: feet (origin) sit on
  // the floor line and the origin is horizontally centred, then the result is
  // clamped so the opaque bounds stay inside the viewport whenever they fit.
  function placement(bounds, scale, viewportWidth, viewportHeight, origin, floorRatio = 0.82) {
    const clamp = (value, low, high) => (low > high ? (low + high) / 2 : Math.min(Math.max(value, low), high));
    const left = clamp(
      viewportWidth / 2 - origin.x * scale,
      -bounds.left * scale,
      viewportWidth - bounds.right * scale,
    );
    const top = clamp(
      viewportHeight * floorRatio - origin.y * scale,
      -bounds.top * scale,
      viewportHeight - bounds.bottom * scale,
    );
    return { left: Math.round(left), top: Math.round(top) };
  }

  // Character bounds grown by the shadow ellipse centred on the feet origin,
  // so the fit reserves room for the shadow's overhang below (and beside) the feet.
  function shadowBounds(bounds, origin, shadow = SHADOW) {
    return unionBounds(bounds, {
      left: origin.x - shadow.width / 2,
      top: origin.y - shadow.height / 2,
      right: origin.x + shadow.width / 2,
      bottom: origin.y + shadow.height / 2,
    });
  }

  // Pure layout: integer scale and sprite position fitted to character + shadow,
  // and the shadow box in viewport pixels. Shadow centre = sprite position +
  // origin * scale, i.e. exactly under the scaled feet; size = SHADOW * scale.
  function fitLayout(bounds, viewportWidth, viewportHeight, origin, shadow = SHADOW) {
    const reserved = bounds ? shadowBounds(bounds, origin, shadow) : null;
    const result = fitScale(reserved, viewportWidth, viewportHeight);
    const position = reserved ? placement(reserved, result.scale, viewportWidth, viewportHeight, origin) : { left: 0, top: 0 };
    const centerX = position.left + origin.x * result.scale;
    const centerY = position.top + origin.y * result.scale;
    const width = shadow.width * result.scale;
    const height = shadow.height * result.scale;
    return {
      ...result,
      width: bounds ? bounds.right - bounds.left : 0,
      height: bounds ? bounds.bottom - bounds.top : 0,
      ...position,
      shadow: { centerX, centerY, width, height, left: centerX - width / 2, top: centerY - height / 2 },
    };
  }

  const measured = new Map();
  function measureSheet(image, frameWidth, frameHeight) {
    const key = image.currentSrc || image.src;
    if (measured.has(key)) return measured.get(key);
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const cells = cellBounds(data, canvas.width, canvas.height, frameWidth, frameHeight);
    measured.set(key, cells);
    return cells;
  }

  // Union of the opaque pixels of every frame the doll can render (each layer
  // placed by its body anchor), in unscaled frame coordinates. `rig` supplies
  // the dashboard's own asset lookup and anchor rule so the fit can never
  // disagree with what is painted. Yields between sheets to avoid long tasks.
  async function measureRig(rig) {
    const { layers, actions, frameWidth, frameHeight, assetFor, anchorOffset, loadImage } = rig;
    let bounds = null;
    for (const name of ['body', 'hair', 'headTop', 'headMid', 'headLow', 'weapon', 'shield']) {
      if (!layers?.[name]) continue;
      for (const action of actions) {
        const asset = assetFor(layers[name], action);
        const bodyAsset = assetFor(layers.body, action);
        if (!asset || !bodyAsset) continue;
        for (const source of new Set([asset.src, asset.backSrc, asset.frontSrc].filter(Boolean))) {
          const image = await loadImage(source).catch(() => null);
          if (!image?.naturalWidth) continue;
          const cells = measureSheet(image, frameWidth, frameHeight);
          for (let direction = 0; direction < 8; direction += 1) {
            const bodyFrames = Math.max(1, Number(bodyAsset.frameCounts?.[direction] ?? 1));
            const count = Math.max(1, Number(asset.frameCounts?.[direction] ?? 1));
            for (let frame = 0; frame < bodyFrames; frame += 1) {
              const safeFrame = Math.min(frame, count - 1);
              const anchor = anchorOffset(asset, bodyAsset, direction, safeFrame, frame);
              bounds = unionBounds(bounds, cells[direction]?.[safeFrame], anchor.x, anchor.y);
            }
          }
          await new Promise((resolve) => setTimeout(resolve));
        }
      }
    }
    return bounds;
  }

  // Applies the fit to the 96x160 rig element and its ground shadow inside the
  // existing viewport (the frame is never resized). Returns null while the frame is not laid out.
  function applyFit(sprite, bounds, manifest) {
    const viewport = sprite?.parentElement;
    if (!viewport || !bounds || !manifest) return null;
    const width = viewport.clientWidth;
    const height = viewport.clientHeight;
    if (!width || !height) return null;
    const result = fitLayout(bounds, width, height, {
      x: Number(manifest.originX ?? 48),
      y: Number(manifest.originY ?? 108),
    });
    const shadow = viewport.querySelector('.paperdoll-shadow');
    if (shadow) {
      const { left, top, width: shadowWidth, height: shadowHeight } = result.shadow;
      Object.assign(shadow.style, { left: `${left}px`, top: `${top}px`, width: `${shadowWidth}px`, height: `${shadowHeight}px` });
      shadow.hidden = false;
    }
    Object.assign(sprite.style, {
      left: `${result.left}px`,
      top: `${result.top}px`,
      transformOrigin: '0 0',
      transform: `scale(${result.scale})`,
    });
    Object.assign(sprite.dataset, {
      paperdollScale: String(result.scale),
      paperdollFit: result.fits ? 'fit' : 'overflow',
      paperdollBounds: `${result.width}x${result.height}`,
      paperdollFrame: `${width}x${height}`,
    });
    return result;
  }

  // The live character packet (derived.jobId) is authoritative after a job
  // change; the SQL-backed character snapshot trails it (same rule as the
  // dashboard skill tree), so the doll follows the live job.
  function liveCharacter(character, derived) {
    const raw = derived?.jobId;
    const liveJob = raw === null || raw === undefined ? NaN : Number(raw);
    return Number.isSafeInteger(liveJob) && liveJob >= 0 && liveJob !== Number(character.classId)
      ? { ...character, classId: liveJob }
      : character;
  }

  // True when the live job differs from the job the doll currently shows for
  // the same character (job change seen on a live-only merge path).
  function jobChanged(shown, character, derived) {
    if (!shown || !character || Number(shown.charId) !== Number(character.charId)) return false;
    return Number(liveCharacter(character, derived).classId) !== Number(shown.classId);
  }

  // Body and hair are the required rig; optional weapon/headgear sheets may fail.
  function rigLoaded(layers, failed, assetFor) {
    return [layers?.body, layers?.hair].every((layer) => {
      const asset = assetFor(layer, 'stand');
      return Boolean(asset) && [asset.src, asset.backSrc, asset.frontSrc].filter(Boolean).every((src) => !failed.has(src));
    });
  }

  // Settles every sheet of the rig; a missing optional sheet must not pin the
  // doll on the fallback (body+hair are required). Resolves { ready, fitBounds },
  // or null once `isCurrent()` reports the preload was superseded.
  async function loadRig({ sources, isCurrent, ...rig }) {
    const results = await Promise.allSettled(sources.map(rig.loadImage));
    if (!isCurrent()) return null;
    const failed = new Set(sources.filter((_, index) => results[index].status === 'rejected'));
    if (!rigLoaded(rig.layers, failed, rig.assetFor)) return { ready: false, fitBounds: null };
    const fitBounds = await measureRig(rig).catch(() => null);
    return isCurrent() ? { ready: true, fitBounds } : null;
  }

  // G8L-108 anchored original-palette novice render (head attached, real hair
  // colour); the default-colour paperdoll is only a fallback when the private
  // hair-color set is absent. Shown only when `allowed` (a novice, or a job
  // with no showcase body), so a promoted job never shows the novice body.
  function setFallbackBody(image, character, allowed, defaultAsset) {
    const hairStyle = Math.max(1, Math.min(42, Number(character.hair) || 1));
    const hairTone = Math.max(0, Math.min(8, Number(character.hairColor) || 0));
    image.onerror = () => {
      image.onerror = null;
      if (allowed && hairTone === 0) image.src = defaultAsset(character.sex, character.hair);
      else image.removeAttribute('src');
    };
    if (allowed) image.src = `/ro/client/paperdoll/hair-color/novice-${character.sex === 'F' ? 'female' : 'male'}-hair-${hairStyle}-c${hairTone}.png`;
    else image.removeAttribute('src');
  }

  const api = Object.freeze({
    MIN_SCALE, MAX_SCALE, SHADOW, cellBounds, unionBounds, fitScale, placement, shadowBounds, fitLayout, measureSheet,
    measureRig, applyFit, liveCharacter, jobChanged, rigLoaded, loadRig, setFallbackBody,
  });
  if (typeof module === 'object' && module.exports) module.exports = api;
  else global.RoPaperdollFit = api;
})(typeof window === 'undefined' ? globalThis : window);
