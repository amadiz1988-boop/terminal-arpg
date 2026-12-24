// G8L-211 M9: minimap, moved verbatim from app.js (declarations only).
// Classic script loaded right before app.js and listed before it in scripts/lib/player-page-source.mjs; every top-level
// statement (wiring, timers, boot) stays in app.js, so nothing runs in a new order. Functions read app.js state when called.
function originalMinimapApi() {
  return globalThis.roOriginalMinimap ?? null;
}
function ensureOriginalMinimapManager() {
  const api = originalMinimapApi();
  if (!api) return null;
  if (!minimapOriginalManager) {
    minimapOriginalManager = api.createManager({
      onChange: () => {
        minimapStateVersion++;
        minimapTerrain = null;
        minimapTerrainKey = '';
        if (minimapLive && !minimapFrame)
          minimapFrame = requestAnimationFrame(paintMinimap);
      },
    });
    // G8L-212: wheel and pinch zoom belong to the in-window MapZoom (fit..3x).
    globalThis.RO_MINIMAP_DEBUG = Object.freeze({
      setMode(mode) {
        return minimapOriginalManager.setMode(mode);
      },
      getMode() {
        return minimapOriginalManager.getMode();
      },
      setZoom(zoom) {
        return minimapOriginalManager.setZoom(zoom);
      },
      getZoom() {
        return minimapOriginalManager.getZoom();
      },
      getState(map = minimapLive?.map) {
        return minimapOriginalManager.state(map);
      },
    });
  }
  return minimapOriginalManager;
}
let mapFieldRequestId = 0;
async function ensureMap(name) {
  if (!name) return;
  const originalManager = ensureOriginalMinimapManager();
  void originalManager?.load(name);
  if (mapFieldName === name) return;
  const requestId = ++mapFieldRequestId;
  const current = () => requestId === mapFieldRequestId && mapFieldName === name;
  mapFieldName = name;
  mapField = null;
  mapFieldError = '';
  try {
    const bytes = await readClassicAsset('/ro/maps/' + encodeURIComponent(name) + '.fld2.bin?v=2',
      { cache: 'default', decode: 'arrayBuffer', isCurrent: current });
    if (!current()) return;
    mapField = parseFld2(new Uint8Array(bytes));
    minimapTerrain = null;
    minimapTerrainKey = '';
  } catch {
    if (!current()) return;
    mapFieldError = '地形檔讀取失敗';
    mapFieldName = '';
  }
}
const trackAt = { x: 0, y: 0 }; // the minimap paint's one scratch: read at once (projected), never kept
function sampleMinimapTrackInto(out, track, now) {
  if (!track || now >= track.until) {
    out.x = track?.toX ?? 0;
    out.y = track?.toY ?? 0;
    return out;
  }
  const progress = Math.max(
    0,
    Math.min(1, (now - track.since) / (track.until - track.since)),
  );
  const eased = progress * progress * (3 - 2 * progress);
  out.x = track.fromX + (track.toX - track.fromX) * eased;
  out.y = track.fromY + (track.toY - track.fromY) * eased;
  return out;
}
function sampleMinimapTrack(track, now) {
  return sampleMinimapTrackInto({ x: 0, y: 0 }, track, now);
}
function updateMinimapTrack(key, x, y, now) {
  const previous = minimapTracks.get(key);
  if (!previous) {
    minimapTracks.set(key, {
      fromX: x,
      fromY: y,
      toX: x,
      toY: y,
      since: now,
      until: now,
    });
    return;
  }
  if (previous.toX === x && previous.toY === y) return;
  const current = sampleMinimapTrack(previous, now),
    distance = Math.hypot(x - current.x, y - current.y),
    duration = distance > 6 ? 0 : Math.max(260, Math.min(420, distance * 145));
  minimapTracks.set(key, {
    fromX: duration ? current.x : x,
    fromY: duration ? current.y : y,
    toX: x,
    toY: y,
    since: now,
    until: now + duration,
  });
}
function minimapPresenceApi() {
  return globalThis.minimapPresence ?? null;
}
function compactMinimapViewport() {
  return window.innerWidth <= 600;
}
// G8L-211 I-43: minimap freshness is the push stream's health, never derived.freshness. That block is the age a
// /api/state read measured once (read time - last Native frame); pushed frames carry none, so it stayed in the merged
// derived for good and froze the minimap as 資料延遲 with an ever-growing number. Live = the current stream itself
// delivered a frame or heartbeat within one liveness window (stateStreamHeartbeatMs; the server heartbeat, state-sse.mjs
// heartbeatMs, is well inside it): a character standing still sends no frame and is still live; a reopened stream is
// live from its first frame (the reconnect full renders before the lock lifts). The server withholds the heartbeat
// while it cannot vouch for the data (hub down, congested, waiting on a full), so a missed heartbeat shows 資料延遲 on
// the next 250 ms clock tick, not after the watchdog's two windows (stateStreamHealthy); a closed stream (onerror nulls
// stateStream) shows it at once. Otherwise the delay counts from the last frame or heartbeat this page received.
function minimapPushLive() {
  return !stateStreamWaiting.waiting() && stateStreamSeenStream === stateStream && Date.now() - stateStreamSeenAt < stateStreamHeartbeatMs;
}
function minimapPushAgeMs() {
  return stateStreamSeenAt > 0 ? Math.max(0, Date.now() - stateStreamSeenAt) : null;
}
// g211-fps-main: four times a second, so only what changed is written (the same text is a new text node, and the page is laid out again), and nothing while the eye's full
// screen covers the page.
function renderMinimapFreshness() {
  const element = $('#mapFreshness'),
    presence = minimapPresenceApi();
  if (!element || !presence || document.documentElement?.classList.contains('odin-fs')) return;
  const ageMs = minimapPushAgeMs(),
    [text, state, title] = ageMs === null ? ['—', 'unknown', '小地圖資料即時性：等待資料']
      : minimapPushLive() ? ['即時', 'live', '小地圖資料即時：推送連線正常']
        : [`資料延遲 ${presence.formatFreshnessMs(ageMs)}`, 'stale', `小地圖距離上次收到推送 ${Math.round(ageMs)}ms`];
  if (element.textContent !== text) element.textContent = text;
  if (element.dataset.state !== state) element.dataset.state = state;
  if (element.title !== title) element.title = title;
}
function startMinimapFreshnessClock() {
  if (minimapFreshnessTimer !== null) return;
  minimapFreshnessTimer = setInterval(renderMinimapFreshness, 250);
}
function updateMinimapTargets(live, options = {}) {
  const now = performance.now(),
    combatObserved = options.combatObserved ?? true,
    // I-43: stale only while the push stream is not live (minimapPushLive), not from a read's freshness.ageMs.
    pushLive = minimapPushLive(),
    playerStale = combatObserved && !pushLive;
  minimapCombatObserved = combatObserved;
  minimapPlayerStale = playerStale;
  // Position advances only in authoritative time on the same map; interpolation smooths received samples.
  const incomingAuthoritativeAt = Number(live?.freshness?.authoritativeAt),
    displayedAuthoritativeAt = Number(
      minimapLive?.freshness?.authoritativeAt ?? minimapLive?.updatedAt,
    );
  if (
    minimapLive?.map &&
    live?.map === minimapLive.map &&
    Number.isFinite(incomingAuthoritativeAt) &&
    Number.isFinite(displayedAuthoritativeAt) &&
    incomingAuthoritativeAt < displayedAuthoritativeAt
  ) {
    live = {
      ...live,
      playerX: minimapLive.playerX,
      playerY: minimapLive.playerY,
      updatedAt: minimapLive.updatedAt,
      freshness: minimapLive.freshness ?? live.freshness,
    };
  }
  const monsters = combatObserved && !playerStale ? live.monsters ?? [] : [],
    players = combatObserved && !playerStale ? live.players ?? [] : [],
    mapMonsterCount = Number(
      live.mapMonsterCount ?? mapInfoData?.maps?.[live.map]?.totalMonsters ?? 0,
    ),
    mapPlayerCount = Number(live.mapPlayerCount ?? 0),
    nextKeys = new Set(['self']);
  if (minimapLive?.map && minimapLive.map !== live.map) {
    minimapTracks.clear();
    minimapPlayerStale = false;
  }
  // STALE: authoritative state is delayed. Keep the last known terrain and
  // marker tracks on screen (the freshness banner shows 資料延遲) instead of
  // blanking the minimap. Only a genuine map change (cleared above) or an
  // unavailable map (OFFLINE) removes markers.
  const mapUnavailable = !live.map;
  if (mapUnavailable) minimapTracks.clear();
  const retainStale = !mapUnavailable
    && Boolean(playerStale)
    && Boolean(minimapLive?.map);
  noteMinimapDeliveryGap(live, now);
  if (!retainStale) {
    updateMinimapTrack('self', live.playerX, live.playerY, now);
    for (const monster of monsters) {
      const key = `monster:${monster.id}`;
      nextKeys.add(key);
      updateMinimapTrack(key, monster.x, monster.y, now);
    }
    for (const player of players) {
      const key = `player:${player.id}`;
      nextKeys.add(key);
      updateMinimapTrack(key, player.x, player.y, now);
    }
    for (const key of minimapTracks.keys())
      if (!nextKeys.has(key)) minimapTracks.delete(key);
  }
  const telemetryPosition = `${live.map ?? ''}:${Number(live.playerX ?? 0)}:${Number(live.playerY ?? 0)}`;
  const telemetryMoved = minimapTelemetryLastPosition !== telemetryPosition;
  if (
    webExperienceTelemetry.enabled &&
    webExperienceTelemetry.eligible &&
    webExperienceTelemetry.actions.has('minimap_marker_update') &&
    (now - minimapTelemetryLastAt >= 1000 || minimapTelemetryLastPosition === null)
  ) {
    sendWebExperienceTelemetry({
      actionId: 'minimap_marker_update',
      success: true,
      authoritySource: 'RATHENA_LIVE_STATUS',
    });
    minimapTelemetryLastAt = now;
    minimapTelemetryLastPosition = telemetryPosition;
  }
  // MINIMAP_FRESHNESS: the rendered marker's data age, not a user click. This
  // is what feeds dataAgeP50/P95/Max for the minimap in the health read model.
  if (
    webExperienceTelemetry.enabled &&
    webExperienceTelemetry.eligible &&
    webExperienceTelemetry.actions.has('minimap_freshness') &&
    telemetryMoved &&
    (now - minimapFreshnessTelemetryLastAt >= 1000 || minimapFreshnessTelemetryLastAt === 0)
  ) {
    // I-43: the same push-stream age the banner shows (time since the last frame or heartbeat), not a read's ageMs.
    const freshnessAgeMs = Number(minimapPushAgeMs() ?? NaN);
    const stale = !pushLive;
    sendWebExperienceTelemetry({
      actionId: 'minimap_freshness',
      success: !stale,
      stale,
      freshnessMs: Number.isFinite(freshnessAgeMs) ? freshnessAgeMs : null,
      durationMs: Number.isFinite(freshnessAgeMs) ? freshnessAgeMs : null,
      visibleDurationMs: Number.isFinite(freshnessAgeMs) ? freshnessAgeMs : null,
      playerPerceivedMs: Number.isFinite(freshnessAgeMs) ? freshnessAgeMs : null,
      errorCode: stale ? 'STALE_AUTHORITATIVE_STATE' : null,
      authoritySource: 'RATHENA_LIVE_STATUS',
    });
    minimapFreshnessTelemetryLastAt = now;
  }
  minimapLive = live;
  if (lastLiveHp !== null && live.hp < lastLiveHp) damageFlashUntil = now + 180;
  lastLiveHp = live.hp;
  if (globalThis.hallOwed?.('map', () => updateMinimapTargets(minimapLive, options))) return; // the words and the canvas, on the way out
  $('#mapMonsterCount').textContent = String(
    Number.isFinite(mapMonsterCount) ? mapMonsterCount : 0,
  );
  $('#mapPlayerCount').textContent = String(
    Number.isFinite(mapPlayerCount) ? mapPlayerCount : 0,
  );
  $('#mapPosition').textContent = (live.map === undefined || live.map === null || live.map === '')
    ? '—'
    : mapFieldError
    ? `${mapDisplayName(live.map)} · ${mapFieldError}`
    : compactMinimapViewport()
      ? `${mapDisplayName(live.map)} (${live.playerX}, ${live.playerY})`
      : `${mapDisplayName(live.map)} (${live.playerX}, ${live.playerY}) · 視野怪物 ${retainStale ? (minimapLive?.monsters?.length ?? monsters.length) : monsters.length}${retainStale ? ' · 狀態更新延遲' : ''}`;
  $('#logMapPosition').textContent = logPositionLabel(live, mapFieldError);
  startMinimapFreshnessClock();
  renderMinimapFreshness();
  if (!minimapFrame) minimapFrame = requestAnimationFrame(paintMinimap);
}
function syncMinimapCanvas(canvas) {
  const available = Math.floor(canvas.closest('.minimap-wrap').clientWidth - 12);
  if (available < 240) return;
  const original = ensureOriginalMinimapManager()?.state(mapFieldName),
    originalWidth = Number(original?.entry?.width),
    originalHeight = Number(original?.entry?.height),
    useOriginal =
      original?.mode === 'RO_ORIGINAL' &&
      Number.isFinite(originalWidth) &&
      Number.isFinite(originalHeight),
    naturalWidth = useOriginal ? originalWidth : mapField?.width,
    naturalHeight = useOriginal ? originalHeight : mapField?.height;
  const width = available,
    ratio = naturalWidth && naturalHeight ? naturalHeight / naturalWidth : 1,
    height = Math.max(240, Math.round(width * ratio));
  canvas.style.height = `${height}px`;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    minimapTerrain = null;
    minimapTerrainKey = '';
  }
}
function terrainLayer() {
  const key = `${mapFieldName}:${mapField?.width}:${mapField?.height}`;
  if (minimapTerrain && minimapTerrainKey === key) return minimapTerrain;
  const layer = document.createElement('canvas');
  layer.width = mapField.width;
  layer.height = mapField.height;
  const ctx = layer.getContext('2d');
  ctx.fillStyle = '#050805';
  ctx.fillRect(0, 0, layer.width, layer.height);
  ctx.fillStyle = '#617365';
  for (let y = 0; y < mapField.height; y++)
    for (let x = 0; x < mapField.width; x++)
      if (mapField.cells[y * mapField.width + x] & 1)
        ctx.fillRect(x, mapField.height - 1 - y, 1, 1);
  minimapTerrain = layer;
  minimapTerrainKey = key;
  return layer;
}
function paintMinimap(now) {
  minimapFrame = null;
  if (!minimapLive) return;
  if (now - minimapLastPaint < 30) {
    minimapFrame = requestAnimationFrame(paintMinimap);
    return;
  }
  minimapLastPaint = now;
  const live = minimapLive,
    canvas = $('#minimap');
  syncMinimapCanvas(canvas);
  // phone-std 8b: nobody sees it (scrolled away, another tab, under the full-screen eye): sized for the page's layout, not painted. app.js paints it
  // again when it shows (its IntersectionObserver, and the way out of full screen).
  if (!minimapOnScreen || document.documentElement.classList.contains('odin-fs')) return;
  const ctx = canvas.getContext('2d'),
    width = canvas.width,
    height = canvas.height;
  ctx.fillStyle = '#050805';
  ctx.fillRect(0, 0, width, height);
  if (mapField) {
    const originalApi = originalMinimapApi(),
      originalManager = ensureOriginalMinimapManager(),
      background = originalManager?.state(mapFieldName),
      sourceWidth =
        background?.mode === 'RO_ORIGINAL'
          ? Number(background.entry?.width)
          : mapField.width,
      sourceHeight =
        background?.mode === 'RO_ORIGINAL'
          ? Number(background.entry?.height)
          : mapField.height,
      baseRect = originalApi
        ? originalApi.fitRect(width, height, sourceWidth, sourceHeight)
        : { x: 0, y: 0, width, height },
      rect = originalApi
        ? originalApi.viewportRect(
            baseRect,
            mapField,
            { x: live.playerX, y: live.playerY },
            originalManager?.getZoom() ?? 1,
            { width, height },
          )
        : baseRect;
    ctx.imageSmoothingEnabled = true;
    if (background?.mode === 'RO_ORIGINAL' && background.image)
      ctx.drawImage(background.image, rect.x, rect.y, rect.width, rect.height);
    else
      ctx.drawImage(terrainLayer(), rect.x, rect.y, rect.width, rect.height);
    canvas.dataset.backgroundMode = background?.mode ?? 'COLLISION_MAP';
    canvas.dataset.fallbackReason = background?.reason ?? '';
    canvas.title =
      background?.mode === 'RO_ORIGINAL'
        ? 'RO 原廠彩色小地圖'
        : `碰撞地圖${background?.reason ? `：${background.reason}` : ''}`;
    const projected = (x, y) =>
      originalApi
        ? originalApi.worldMapCoordinate({ x, y }, mapField, rect)
        : { x: rect.x + x, y: rect.y + mapField.height - y };
    const point = (x, y, size, color) => {
      const pixel = projected(x, y);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(pixel.x, pixel.y, size / 2, 0, Math.PI * 2);
      ctx.fill();
    };
    const route = Array.isArray(live.route) ? live.route : [];
    for (const step of route) point(step.x, step.y, 2, '#fff2a8');
    for (const portal of live.portals ?? [])
      point(portal.x ?? portal.pos?.x, portal.y ?? portal.pos?.y, 6, '#ff9854');
    for (const npc of live.npcs ?? [])
      point(npc.x ?? npc.pos?.x, npc.y ?? npc.pos?.y, 5, '#c873ff');
    if (minimapCombatObserved) {
      for (const monster of live.monsters ?? []) {
        const position = sampleMinimapTrackInto(
          trackAt,
          minimapTracks.get(`monster:${monster.id}`),
          now,
        );
        point(
          position.x,
          position.y,
          monster.engaged ? 6 : 4,
          monster.engaged ? '#ff4f62' : '#f4a7d2',
        );
      }
    }
    const self = sampleMinimapTrack(minimapTracks.get('self'), now);
    const selfPixel = projected(self.x, self.y),
      selfX = selfPixel.x,
      selfY = selfPixel.y,
      presence = minimapPresenceApi();
    if (
      minimapCombatObserved &&
      !minimapPlayerStale &&
      presence &&
      Array.isArray(live.players)
    ) {
      const compact = compactMinimapViewport(),
        fontSize = compact ? 10 : 11,
        labelCandidates = [];
      for (const player of live.players) {
        const position = sampleMinimapTrackInto(
          trackAt,
          minimapTracks.get(`player:${player.id}`),
          now,
        );
        const playerPixel = projected(position.x, position.y),
          playerX = playerPixel.x,
          playerY = playerPixel.y;
        ctx.fillStyle = '#70b8ff';
        ctx.strokeStyle = '#0b2a45';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.rect(playerX - 3, playerY - 3, 6, 6);
        ctx.fill();
        ctx.stroke();
        const name = String(player.name ?? '').trim();
        if (!name) continue;
        labelCandidates.push({
          key: `player:${player.id}`,
          text: name,
          x: playerX,
          y: playerY,
          distance: Math.hypot(playerX - selfX, playerY - selfY),
          markerSize: 6,
        });
      }
      const placements = presence.placePlayerLabels(labelCandidates, {
        width,
        height,
        fontSize,
        maxLabels: presence.maxPlayerLabels(window.innerWidth),
        margin: 2,
      });
      ctx.font = `${fontSize}px "Noto Sans TC", "Microsoft JhengHei", sans-serif`;
      ctx.textBaseline = 'middle';
      for (const placement of placements) {
        ctx.fillStyle = '#04121fdd';
        ctx.fillRect(placement.x, placement.y, placement.w, placement.h);
        ctx.strokeStyle = '#2f6ea5';
        ctx.lineWidth = 1;
        ctx.strokeRect(
          placement.x + 0.5,
          placement.y + 0.5,
          placement.w - 1,
          placement.h - 1,
        );
        ctx.fillStyle = '#dff0ff';
        ctx.fillText(placement.text, placement.x + 3, placement.y + placement.h / 2);
      }
    }
    point(
      self.x,
      self.y,
      performance.now() < damageFlashUntil ? 9 : 6,
      performance.now() < damageFlashUntil ? '#ff354a' : '#50ffb1',
    );
  }
  const moving = [...minimapTracks.values()].some((track) => now < track.until);
  if (moving || now < damageFlashUntil)
    minimapFrame = requestAnimationFrame(paintMinimap);
}
