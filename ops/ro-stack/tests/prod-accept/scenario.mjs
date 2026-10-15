import fs from 'node:fs';
import path from 'node:path';

export const ACTIONS = ['goto', 'click', 'fill-secret', 'press', 'wait_for',
  'assert_text', 'assert_attr', 'assert_number', 'eval_assert', 'screenshot', 'navigate_tab', 'latency_probe'];
const need = (ok, message) => { if (!ok) throw Error(message); };
const text = value => typeof value === 'string' && value.length > 0;
const targetOK = t => t && (text(t.selector) !== text(t.text)) &&
  (t.selector === undefined || text(t.selector)) && (t.text === undefined || text(t.text));
const safeName = s => text(s) && /^[a-zA-Z0-9_-]+$/.test(s);
export const DEFAULT_VIEWPORTS = [
  { name: 'desktop1280', width: 1280, height: 800, is_mobile: false, has_touch: false, device_scale_factor: 1 },
  { name: 'phone390', width: 390, height: 844, is_mobile: true, has_touch: true, device_scale_factor: 1 },
];

export function validateScenario(s) {
  need(s?.version === 1 && text(s.name), 'SCENARIO_VERSION_OR_NAME');
  need(s.baseUrl === 'https://play.g8land.com', 'PLAYER_ORIGIN_REQUIRED');
  need(Array.isArray(s.steps) && s.steps.length > 0 && s.steps.length <= 200, 'STEPS_REQUIRED');
  const ids = new Set();
  for (const step of s.steps) {
    need(safeName(step.id) && !ids.has(step.id), 'STEP_ID_INVALID_OR_DUPLICATE'); ids.add(step.id);
    need(ACTIONS.includes(step.action), `UNKNOWN_ACTION:${step.id}`);
    need(step.timeout === undefined || (Number.isInteger(step.timeout) && step.timeout > 0 && step.timeout <= 120000), `TIMEOUT:${step.id}`);
    if (['click', 'fill-secret', 'press', 'wait_for', 'assert_text', 'assert_attr', 'assert_number', 'navigate_tab'].includes(step.action))
      need(targetOK(step.target), `TARGET:${step.id}`);
    if (step.action === 'goto') need(text(step.url) && new URL(step.url, s.baseUrl).origin === s.baseUrl, `URL:${step.id}`);
    if (step.action === 'fill-secret') need(['username', 'password'].includes(step.secret) && step.value === undefined, `SECRET_REFERENCE:${step.id}`);
    if (step.action === 'press') need(text(step.key), `KEY:${step.id}`);
    if (['assert_text', 'assert_attr'].includes(step.action)) need(typeof step.expected === 'string', `EXPECTED_STRING:${step.id}`);
    if (step.action === 'assert_attr') need(text(step.attr), `ATTR:${step.id}`);
    if (step.action === 'assert_number') need(Number.isFinite(step.expected) && ['eq', 'gte', 'lte'].includes(step.compare ?? 'eq'), `EXPECTED_NUMBER:${step.id}`);
    if (step.action === 'eval_assert') need(text(step.expression), `EXPRESSION:${step.id}`);
    if (step.action === 'latency_probe') need(['combat_delta', 'state', 'events_poll', 'state_poll'].includes(step.stream) && text(step.target?.selector) && step.target.text === undefined &&
      Number.isInteger(step.samples) && step.samples > 0 && step.samples <= 200 &&
      (step.minSamples === undefined || (Number.isInteger(step.minSamples) && step.minSamples > 0 && step.minSamples <= step.samples)) &&
      (step.domWaitMs === undefined || (Number.isInteger(step.domWaitMs) && step.domWaitMs > 0 && step.domWaitMs <= 10000)), `LATENCY_PROBE:${step.id}`);
    if (step.action === 'screenshot') need(safeName(step.name), `SCREENSHOT_NAME:${step.id}`);
    if (step.action === 'navigate_tab') need(targetOK(step.more), `MORE_TARGET:${step.id}`);
    if (step.state !== undefined) need(['attached', 'detached', 'visible', 'hidden'].includes(step.state), `STATE:${step.id}`);
    if (step.wait !== undefined) need(targetOK(step.wait.target) && ['attached', 'detached', 'visible', 'hidden'].includes(step.wait.state ?? 'visible'), `WAIT:${step.id}`);
  }
  s.viewports ??= structuredClone(DEFAULT_VIEWPORTS);
  need(Array.isArray(s.viewports) && s.viewports.length > 0 && s.viewports.length <= 8, 'VIEWPORTS');
  const names = new Set();
  for (const v of s.viewports) {
    need(safeName(v.name) && !names.has(v.name), 'VIEWPORT_NAME'); names.add(v.name);
    need(Number.isInteger(v.width) && v.width >= 320 && v.width <= 2560 && Number.isInteger(v.height) && v.height >= 400 && v.height <= 2000, 'VIEWPORT_SIZE');
    need(typeof v.is_mobile === 'boolean' && typeof v.has_touch === 'boolean' && v.device_scale_factor === 1, 'NATIVE_VIEWPORT_REQUIRED');
  }
  return s;
}

// Includes are JSON arrays within the entry's directory tree, never executable files.
export function loadScenario(file) {
  const entry = path.resolve(file), root = path.dirname(entry);
  const allowed = fs.realpathSync(root);
  const read = p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
  const expand = (steps, seen = new Set()) => {
    need(Array.isArray(steps), 'STEPS_REQUIRED');
    return steps.flatMap(step => {
      if (step.include === undefined) return [step];
      need(text(step.include), 'INCLUDE_PATH');
      const p = fs.realpathSync(path.resolve(root, step.include));
      need(p.startsWith(allowed + path.sep) && !seen.has(p) && seen.size < 8, 'INCLUDE_OUTSIDE_ROOT_OR_CYCLE');
      return expand(read(p), new Set([...seen, p]));
    });
  };
  const s = read(entry); s.steps = expand(s.steps);
  return validateScenario(s);
}
