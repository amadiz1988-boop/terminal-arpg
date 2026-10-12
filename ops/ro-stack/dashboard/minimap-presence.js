// UI5 minimap realtime presence helpers.
// Pure, dependency-free logic shared by the Dashboard minimap renderer and the
// Node verification script. It intentionally reuses the same rectangle-overlap
// idea already used for pet avoidance in pet-companion.js instead of pulling in
// a layout engine.
(function (root) {
  'use strict';

  var CJK_CHAR = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;

  var MINIMAP_FRESHNESS_STALE_FLOOR_MS = 1500;
  var MINIMAP_PLAYER_STALE_FLOOR_MS = 2000;

  // Snapshot-only movement model. The server remains authoritative; this
  // helper owns only the marker's render position between accepted samples.
  var MINIMAP_MOTION_CONFIG = Object.freeze({
    minInterpolationMs: 180,
    maxInterpolationMs: 700,
    maxExtrapolationMs: 350,
    snapDistanceCells: 6,
  });

  function estimateLabelWidth(text, fontSize) {
    var size = Number(fontSize) > 0 ? Number(fontSize) : 11;
    var units = 0;
    for (var index = 0; index < String(text == null ? '' : text).length; index += 1) {
      units += CJK_CHAR.test(String(text)[index]) ? 1 : 0.58;
    }
    return units * size;
  }

  // STATE_FRESHNESS = authoritative state age at receive time + elapsed local
  // time since receipt. The server owns `ageMs` (clock-skew free); the browser
  // only contributes its own monotonic elapsed time.
  function freshnessAgeMs(state, nowPerf) {
    if (!state || !Number.isFinite(Number(state.ageMs))) return null;
    var elapsed =
      Number.isFinite(Number(nowPerf)) && Number.isFinite(Number(state.atPerf))
        ? Number(nowPerf) - Number(state.atPerf)
        : 0;
    return Math.max(0, Number(state.ageMs) + Math.max(0, elapsed));
  }

  function freshnessStaleThresholdMs(statusIntervalMs) {
    var interval = Number(statusIntervalMs);
    if (!Number.isFinite(interval) || interval <= 0)
      return MINIMAP_FRESHNESS_STALE_FLOOR_MS;
    return Math.max(MINIMAP_FRESHNESS_STALE_FLOOR_MS, interval * 2.5 + 250);
  }

  function playerStaleThresholdMs(statusIntervalMs) {
    var interval = Number(statusIntervalMs);
    if (!Number.isFinite(interval) || interval <= 0)
      return MINIMAP_PLAYER_STALE_FLOOR_MS;
    return Math.max(MINIMAP_PLAYER_STALE_FLOOR_MS, interval * 3 + 500);
  }

  function formatFreshnessMs(ageMs) {
    var value = Math.max(0, Number(ageMs) || 0);
    if (value < 1000) return Math.round(value) + 'ms';
    return (value / 1000).toFixed(1) + 's';
  }

  function freshnessState(ageMs, statusIntervalMs) {
    if (!Number.isFinite(Number(ageMs))) return 'unknown';
    if (Number(ageMs) >= freshnessStaleThresholdMs(statusIntervalMs)) return 'stale';
    if (Number(ageMs) >= 1000) return 'slow';
    return 'live';
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function finiteNumber(value) {
    return Number.isFinite(Number(value)) ? Number(value) : null;
  }

  function sampleMotionTrack(track, now) {
    if (!track) return { x: 0, y: 0, mode: 'empty' };
    var current = Number(now);
    if (!Number.isFinite(current)) current = track.receivedAt;
    if (current < track.until) {
      var progress = clamp(
        (current - track.since) / Math.max(1, track.until - track.since),
        0,
        1,
      );
      var eased = progress * progress * (3 - 2 * progress);
      return {
        x: track.fromX + (track.toX - track.fromX) * eased,
        y: track.fromY + (track.toY - track.fromY) * eased,
        mode: 'interpolation',
      };
    }
    var elapsedAfterInterpolation = current - track.until;
    if (
      elapsedAfterInterpolation > 0 &&
      elapsedAfterInterpolation <= MINIMAP_MOTION_CONFIG.maxExtrapolationMs &&
      (track.velocityX || track.velocityY)
    ) {
      var extraMs = elapsedAfterInterpolation;
      return {
        x: track.toX + track.velocityX * extraMs,
        y: track.toY + track.velocityY * extraMs,
        mode: 'bounded-extrapolation',
      };
    }
    return { x: track.toX, y: track.toY, mode: 'authoritative-hold' };
  }

  function updateMotionTrack(previous, x, y, now, options) {
    var nextX = finiteNumber(x),
      nextY = finiteNumber(y),
      current = finiteNumber(now),
      opts = options || {};
    if (nextX === null || nextY === null || current === null) return previous;
    var authoritativeAt = finiteNumber(opts.authoritativeAt);
    if (!previous) {
      return {
        fromX: nextX,
        fromY: nextY,
        toX: nextX,
        toY: nextY,
        since: current,
        until: current,
        receivedAt: current,
        authoritativeAt: authoritativeAt,
        velocityX: 0,
        velocityY: 0,
        sampleGapMs: null,
      };
    }
    var gapMs = Number.isFinite(previous.receivedAt)
      ? Math.max(0, current - previous.receivedAt)
      : null;
    if (previous.toX === nextX && previous.toY === nextY) {
      return Object.assign({}, previous, {
        receivedAt: current,
        authoritativeAt: authoritativeAt === null ? previous.authoritativeAt : authoritativeAt,
        velocityX: 0,
        velocityY: 0,
        sampleGapMs: gapMs,
        since: current,
        until: current,
      });
    }
    var rendered = sampleMotionTrack(previous, current),
      distance = Math.hypot(nextX - rendered.x, nextY - rendered.y),
      snap = distance > MINIMAP_MOTION_CONFIG.snapDistanceCells,
      intervalMs = Number(opts.statusIntervalMs),
      duration = snap
        ? 0
        : clamp(
            Number.isFinite(gapMs) && gapMs > 0
              ? gapMs
              : Number.isFinite(intervalMs) && intervalMs > 0
                ? intervalMs
                : MINIMAP_MOTION_CONFIG.minInterpolationMs,
            MINIMAP_MOTION_CONFIG.minInterpolationMs,
            MINIMAP_MOTION_CONFIG.maxInterpolationMs,
          ),
      velocityGapMs = Number.isFinite(gapMs) && gapMs > 0 ? gapMs : duration;
    return {
      fromX: snap ? nextX : rendered.x,
      fromY: snap ? nextY : rendered.y,
      toX: nextX,
      toY: nextY,
      since: current,
      until: current + duration,
      receivedAt: current,
      authoritativeAt: authoritativeAt,
      velocityX: snap ? 0 : (nextX - previous.toX) / velocityGapMs,
      velocityY: snap ? 0 : (nextY - previous.toY) / velocityGapMs,
      sampleGapMs: gapMs,
    };
  }

  function summarizeMotionGaps(gaps) {
    var values = (gaps || [])
      .map(function (value) { return Number(value); })
      .filter(function (value) { return Number.isFinite(value) && value >= 0; })
      .sort(function (left, right) { return left - right; });
    function percentile(rank) {
      if (!values.length) return null;
      return values[Math.min(values.length - 1, Math.max(0, Math.ceil(values.length * rank) - 1))];
    }
    return {
      count: values.length,
      p50: percentile(0.5),
      p95: percentile(0.95),
      p99: percentile(0.99),
      max: values.length ? values[values.length - 1] : null,
      countGt500Ms: values.filter(function (value) { return value > 500; }).length,
      countGt1000Ms: values.filter(function (value) { return value > 1000; }).length,
      countGt2000Ms: values.filter(function (value) { return value > 2000; }).length,
    };
  }

  function maxPlayerLabels(viewportWidth) {
    var width = Number(viewportWidth);
    return Number.isFinite(width) && width > 0 && width <= 600 ? 3 : 8;
  }

  function overlaps(left, right) {
    return (
      left.x < right.x + right.w &&
      left.x + left.w > right.x &&
      left.y < right.y + right.h &&
      left.y + left.h > right.y
    );
  }

  // Bounded label placement: nearer players win; each label tries a small set of
  // fixed offsets and is dropped when it would leave the canvas or collide.
  // candidates: [{ key, x, y, text, distance, markerSize }]
  function placePlayerLabels(candidates, options) {
    var opts = options || {};
    var width = Number(opts.width) || 0;
    var height = Number(opts.height) || 0;
    var fontSize = Number(opts.fontSize) > 0 ? Number(opts.fontSize) : 11;
    var maxLabels = Math.max(0, Number(opts.maxLabels) || 0);
    var margin = Number(opts.margin) || 2;
    var ordered = (candidates || []).slice().sort(function (a, b) {
      return Number(a.distance) - Number(b.distance);
    });
    var placements = [];
    var taken = [];
    for (var index = 0; index < ordered.length; index += 1) {
      if (placements.length >= maxLabels) break;
      var candidate = ordered[index];
      var text = String(candidate.text == null ? '' : candidate.text).trim();
      if (!text) continue;
      var w = estimateLabelWidth(text, fontSize) + 6;
      var h = fontSize + 4;
      var gap = (Number(candidate.markerSize) || 6) / 2 + 3;
      var offsets = [
        [gap, -h / 2],
        [-gap - w, -h / 2],
        [-w / 2, -gap - h],
        [-w / 2, gap],
        [gap, -gap - h],
        [-gap - w, -gap - h],
        [gap, gap],
        [-gap - w, gap],
      ];
      var chosen = null;
      for (var offsetIndex = 0; offsetIndex < offsets.length; offsetIndex += 1) {
        var rect = {
          x: candidate.x + offsets[offsetIndex][0],
          y: candidate.y + offsets[offsetIndex][1],
          w: w,
          h: h,
        };
        if (
          rect.x < margin ||
          rect.y < margin ||
          rect.x + rect.w > width - margin ||
          rect.y + rect.h > height - margin
        )
          continue;
        var collides = false;
        for (var takenIndex = 0; takenIndex < taken.length; takenIndex += 1)
          if (overlaps(rect, taken[takenIndex])) {
            collides = true;
            break;
          }
        if (collides) continue;
        chosen = rect;
        break;
      }
      if (!chosen) continue;
      taken.push(chosen);
      placements.push({
        key: candidate.key,
        text: text,
        x: chosen.x,
        y: chosen.y,
        w: chosen.w,
        h: chosen.h,
        fontSize: fontSize,
      });
    }
    return placements;
  }

  root.minimapPresence = {
    estimateLabelWidth: estimateLabelWidth,
    freshnessAgeMs: freshnessAgeMs,
    freshnessStaleThresholdMs: freshnessStaleThresholdMs,
    playerStaleThresholdMs: playerStaleThresholdMs,
    formatFreshnessMs: formatFreshnessMs,
    freshnessState: freshnessState,
    motionConfig: MINIMAP_MOTION_CONFIG,
    sampleMotionTrack: sampleMotionTrack,
    updateMotionTrack: updateMotionTrack,
    summarizeMotionGaps: summarizeMotionGaps,
    maxPlayerLabels: maxPlayerLabels,
    overlaps: overlaps,
    placePlayerLabels: placePlayerLabels,
    MINIMAP_FRESHNESS_STALE_FLOOR_MS: MINIMAP_FRESHNESS_STALE_FLOOR_MS,
    MINIMAP_PLAYER_STALE_FLOOR_MS: MINIMAP_PLAYER_STALE_FLOOR_MS,
  };
})(typeof window !== 'undefined' ? window : globalThis);
