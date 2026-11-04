// 暫時診斷，取證後刪。G8L-211: observe iOS standalone rotation; never change layout, input or the eye.
export const ROTATE_DIAG_ENABLED = true;
const ACTION = 'lobby_rotate_diag';
const EVENTS = new Set(['orientationchange', 'resize', 'visualViewport.resize', 'pointerdown', 'click']);
const ORIENTATIONS = new Set(['portrait-primary', 'portrait-secondary', 'landscape-primary', 'landscape-secondary']);
const NUMBERS = ['innerWidth', 'innerHeight', 'clientHeight', 'vvWidth', 'vvHeight', 'vvOffsetTop', 'vvOffsetLeft', 'vvScale', 'clientX', 'clientY', 'pointerSeq', 'pointerAgeMs', 'orientationchangeCount', 'resizeCount', 'visualViewportResizeCount'];
let totalCount = 0, totalSizes = 0, totalInputs = 0, session = null;
const finite = value => typeof value === 'number' && Number.isFinite(value) ? value : null;

// The existing rolling NDJSON sink uses this exact allowlist: no text, attributes, account, token or chat data.
export function normalizeRotateDiag(input) {
  if (!ROTATE_DIAG_ENABLED || input?.actionId !== ACTION || !EVENTS.has(input.eventType)) return null;
  if (!/^rotate_[a-zA-Z0-9-]{1,80}$/.test(input.diagSession ?? '') || !Number.isInteger(input.seq) || input.seq < 1 ||
      !Number.isInteger(input.windowSeq) || input.windowSeq < 1 || finite(input.timestamp) === null) return null;
  const result = {actionId: ACTION, timestamp: input.timestamp, diagSession: input.diagSession, seq: input.seq, windowSeq: input.windowSeq, eventType: input.eventType};
  for (const key of NUMBERS) result[key] = finite(input[key]);
  result.orientationType = ORIENTATIONS.has(input.orientationType) ? input.orientationType : null;
  for (const key of ['navigatorStandalone', 'displayModeStandalone', 'eyeOff', 'clickAfterPointerdown']) result[key] = typeof input[key] === 'boolean' ? input[key] : null;
  for (const key of ['hit', 'target']) result[key] = typeof input[key] === 'string' && /^[a-z][a-z0-9-]*(?:[#.][a-zA-Z0-9_-]+)*$/.test(input[key]) ? input[key].slice(0, 160) : null;
  return result;
}

const selector = node => {
  if (!node?.tagName) return null;
  const token = value => /^[a-zA-Z0-9_-]+$/.test(value) ? value : '';
  const id = token(node.id ?? ''), classes = [...(node.classList ?? [])].map(token).filter(Boolean).slice(0, 6);
  return (node.tagName.toLowerCase() + (id ? '#' + id : '') + classes.map(name => '.' + name).join('')).slice(0, 160);
};

export function watchLobbyRotation(panel) {
  if (!ROTATE_DIAG_ENABLED) return {clear() {}, dispose() {}};
  const doc = panel.ownerDocument, win = doc.defaultView, viewport = win.visualViewport, game = panel.closest('#game');
  let until = 0, windowCount = 0, windowSeq = 0, sizeCount = 0, inputCount = 0, pointer = null;
  let pending = null, lastSizeAt = -Infinity;
  const clear = () => { until = 0; pointer = null; pending = null; };
  const admitted = () => {
    if (!panel.classList.contains('active') || game?.classList.contains('hidden') || doc.hidden) { clear(); return false; }
    const config = globalThis.__webExperienceTelemetryConfig;
    return config?.enabled && config?.eligible && globalThis.stateWriter?.isCurrent?.() !== false;
  };
  const record = (event, eventType, now, counts = {}) => {
    const input = eventType === 'pointerdown' || eventType === 'click';
    if (now >= until || windowCount >= 20 || (input ? inputCount >= 16 : sizeCount >= 4) ||
        totalCount >= 100 || (input ? totalInputs >= 80 : totalSizes >= 20)) return false;
    const x = input ? finite(event.clientX) : null, y = input ? finite(event.clientY) : null;
    const follows = eventType === 'click' && pointer !== null && now - pointer.at <= 10000 &&
      (typeof event.pointerId === 'number' && event.pointerId >= 0 ? event.pointerId === pointer.id : event.detail > 0);
    session ??= 'rotate_' + crypto.randomUUID();
    const seq = ++totalCount;
    windowCount++;
    if (input) { inputCount++; totalInputs++; } else { sizeCount++; totalSizes++; lastSizeAt = now; }
    if (eventType === 'pointerdown') pointer = {seq, at: now, id: event.pointerId};
    const payload = normalizeRotateDiag({
      actionId: ACTION, timestamp: Date.now(), diagSession: session, seq, windowSeq, eventType, ...counts,
      innerWidth: win.innerWidth, innerHeight: win.innerHeight, clientHeight: doc.documentElement.clientHeight,
      vvWidth: viewport?.width, vvHeight: viewport?.height, vvOffsetTop: viewport?.offsetTop, vvOffsetLeft: viewport?.offsetLeft, vvScale: viewport?.scale,
      orientationType: win.screen.orientation?.type, navigatorStandalone: win.navigator.standalone ?? null,
      displayModeStandalone: win.matchMedia('(display-mode: standalone)').matches, eyeOff: doc.body.classList.contains('lobby-eye-off'),
      clientX: x, clientY: y, hit: input ? selector(doc.elementFromPoint(x, y)) : null, target: selector(event.target),
      pointerSeq: eventType === 'pointerdown' ? seq : follows ? pointer.seq : null,
      pointerAgeMs: follows ? now - pointer.at : null, clickAfterPointerdown: eventType === 'click' ? follows : null,
    });
    globalThis.enqueueWebExperienceTelemetry(payload);
    if (eventType === 'click') pointer = null;
    return true;
  };
  const recordSize = now => {
    if (!pending) return false;
    const sample = pending;
    pending = null;
    return record(sample.event, sample.eventType, now, sample.counts);
  };
  const onSize = (event, eventType = event.type) => {
    try {
      if (!admitted()) return;
      const now = performance.now();
      if (now >= until || (eventType === 'orientationchange' && !pending)) {
        until = now + 10000; windowCount = 0; sizeCount = 0; inputCount = 0; windowSeq++; pointer = null; lastSizeAt = -Infinity;
      }
      if (sizeCount >= 4 || totalSizes >= 20) return;
      pending ??= {counts: {orientationchangeCount: 0, resizeCount: 0, visualViewportResizeCount: 0}};
      pending.event = event; pending.eventType = eventType;
      pending.counts[eventType === 'visualViewport.resize' ? 'visualViewportResizeCount' : eventType + 'Count']++;
      // Input is the trailing boundary. Size handlers do no layout reads, serialization, POST or scheduling.
    } catch { /* Observation must never interfere with a size event. */ }
  };
  const onInput = event => {
    try {
      if (!admitted()) return;
      const now = performance.now();
      // Input is also a trailing boundary: the last sizes and hit/target ship together, not per resize.
      const sized = now - lastSizeAt >= 250 && recordSize(now), recorded = record(event, event.type, now);
      if (sized || recorded) globalThis.flushWebExperienceTelemetry();
    } catch { /* Diagnostics must never interfere with gameplay or the existing transport. */ }
  };
  const onViewport = event => onSize(event, 'visualViewport.resize');
  const options = {capture: true, passive: true};
  win.addEventListener('orientationchange', onSize, options);
  win.addEventListener('resize', onSize, options);
  viewport?.addEventListener('resize', onViewport, options);
  doc.addEventListener('pointerdown', onInput, options);
  doc.addEventListener('click', onInput, options);
  return {clear, dispose() {
    clear();
    win.removeEventListener('orientationchange', onSize, options); win.removeEventListener('resize', onSize, options);
    viewport?.removeEventListener('resize', onViewport, options);
    doc.removeEventListener('pointerdown', onInput, options); doc.removeEventListener('click', onInput, options);
  }};
}
