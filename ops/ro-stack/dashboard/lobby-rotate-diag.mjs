// 暫時診斷，取證後刪。G8L-211: observe iOS standalone rotation; never change layout, input or the eye.
export const ROTATE_DIAG_ENABLED = true;
const ACTION = 'lobby_rotate_diag';
const EVENTS = new Set(['orientationchange', 'resize', 'visualViewport.resize', 'pointerdown', 'click']);
const ORIENTATIONS = new Set(['portrait-primary', 'portrait-secondary', 'landscape-primary', 'landscape-secondary']);
const NUMBERS = ['innerWidth', 'innerHeight', 'clientHeight', 'vvWidth', 'vvHeight', 'vvOffsetTop', 'vvOffsetLeft', 'vvScale', 'clientX', 'clientY', 'pointerSeq', 'pointerAgeMs'];
let totalCount = 0, session = null;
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
  const doc = panel.ownerDocument, win = doc.defaultView, viewport = win.visualViewport;
  let until = 0, windowCount = 0, windowSeq = 0, pointer = null;
  const clear = () => { until = 0; pointer = null; };
  const visible = () => panel.classList.contains('active') && !panel.closest('#game')?.classList.contains('hidden') && !doc.hidden;
  const record = (event, eventType = event.type) => {
    try {
      if (!visible()) { clear(); return; }
      const config = globalThis.__webExperienceTelemetryConfig;
      if (!config?.enabled || !config?.eligible || globalThis.stateWriter?.isCurrent?.() === false) return;
      const now = performance.now(), input = eventType === 'pointerdown' || eventType === 'click';
      if (!input && (eventType === 'orientationchange' || now >= until)) {
        until = now + 10000; windowCount = 0; windowSeq++; pointer = null;
      }
      if (now >= until || windowCount >= 20 || totalCount >= 100) return;
      const x = input ? finite(event.clientX) : null, y = input ? finite(event.clientY) : null;
      const follows = eventType === 'click' && pointer !== null && now - pointer.at <= 10000 &&
        (typeof event.pointerId === 'number' && event.pointerId >= 0 ? event.pointerId === pointer.id : event.detail > 0);
      session ??= 'rotate_' + crypto.randomUUID();
      const seq = ++totalCount;
      windowCount++;
      if (eventType === 'pointerdown') pointer = {seq, at: now, id: event.pointerId};
      const payload = normalizeRotateDiag({
        actionId: ACTION, timestamp: Date.now(), diagSession: session, seq, windowSeq, eventType,
        innerWidth: win.innerWidth, innerHeight: win.innerHeight, clientHeight: doc.documentElement.clientHeight,
        vvWidth: viewport?.width, vvHeight: viewport?.height, vvOffsetTop: viewport?.offsetTop, vvOffsetLeft: viewport?.offsetLeft, vvScale: viewport?.scale,
        orientationType: win.screen.orientation?.type, navigatorStandalone: win.navigator.standalone ?? null,
        displayModeStandalone: win.matchMedia('(display-mode: standalone)').matches, eyeOff: doc.body.classList.contains('lobby-eye-off'),
        clientX: x, clientY: y, hit: input ? selector(doc.elementFromPoint(x, y)) : null, target: selector(event.target),
        pointerSeq: eventType === 'pointerdown' ? seq : follows ? pointer.seq : null,
        pointerAgeMs: follows ? now - pointer.at : null, clickAfterPointerdown: eventType === 'click' ? follows : null,
      });
      globalThis.enqueueWebExperienceTelemetry(payload);
      globalThis.flushWebExperienceTelemetry();
      if (eventType === 'click') pointer = null;
    } catch { /* Diagnostics must never interfere with gameplay, even when transport or a browser API is absent. */ }
  };
  const onViewport = event => record(event, 'visualViewport.resize');
  const options = {capture: true, passive: true};
  win.addEventListener('orientationchange', record, options);
  win.addEventListener('resize', record, options);
  viewport?.addEventListener('resize', onViewport, options);
  doc.addEventListener('pointerdown', record, options);
  doc.addEventListener('click', record, options);
  return {clear, dispose() {
    clear();
    win.removeEventListener('orientationchange', record, options); win.removeEventListener('resize', record, options);
    viewport?.removeEventListener('resize', onViewport, options);
    doc.removeEventListener('pointerdown', record, options); doc.removeEventListener('click', record, options);
  }};
}
