// Live observation window for AUTO_FARM scenarios. One window collects
// Native facts (byte window), normalized authoritative state samples and the
// Player Web combat-log cursor window for one character.
import { normalizeFarmState, inventoryDelta } from './normalize.mjs';
import { openLogWindow, readLogWindow } from './authority.mjs';
import { nativeEventsForChar, webLinesAfterCursor } from './events.mjs';

export class FarmObserver {
  constructor({ api, charId, logDir, authority = null, pollMs = 750, now = () => Date.now(),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
    this.api = api;
    this.charId = Number(charId);
    this.logDir = logDir;
    this.authority = authority;
    this.pollMs = pollMs;
    this.now = now;
    this.sleep = sleep;
    this.native = [];
    this.samples = [];
    this.webLines = [];
    this.errors = [];
    this.lineCount = 0;
  }

  async open() {
    this.openedAt = this.now();
    this.logWindow = openLogWindow(this.logDir);
    const events = await this.api.webEvents();
    this.webBaselineCursor = Number.isFinite(Number(events.body?.cursor)) ? Number(events.body.cursor) : null;
    this.webCursor = this.webBaselineCursor;
    this.combatWindow = null;
    if (this.authority) {
      try { this.combatWindow = this.authority.openCombatWindow(this.charId); }
      catch (error) { this.errors.push({ at: this.now(), source: 'combat_outlet', error: error.message }); }
    }
    this.first = await this.sample();
    this.firstInventory = this.first?.inventory ?? [];
    return this;
  }

  async sample() {
    const [state, controller] = await Promise.all([this.api.state(), this.api.controller(this.charId)]);
    if (!state.ok) this.errors.push({ at: this.now(), source: 'state', status: state.status });
    if (!controller.ok) this.errors.push({ at: this.now(), source: 'controller', status: controller.status });
    const normalized = { ...normalizeFarmState(state.body ?? {}, controller.ok ? controller.body : null), at: this.now(),
      stateHttp: state.status, controllerHttp: controller.status };
    this.samples.push({ ...normalized, inventory: undefined });
    this.last = normalized;
    return normalized;
  }

  readNative() {
    const read = readLogWindow(this.logWindow);
    if (!read.available) return [];
    if (read.rotated) {
      this.errors.push({ at: this.now(), source: 'map_log', error: 'MAP_LOG_ROTATED' });
      return [];
    }
    const fresh = read.lines.slice(this.lineCount);
    const at = this.now();
    const parsed = nativeEventsForChar(fresh, this.charId).map((event) => ({ ...event, index: event.index + this.lineCount, observedAt: at }));
    this.lineCount = read.lines.length;
    this.native.push(...parsed);
    return parsed;
  }

  async readWeb() {
    if (this.webCursor === null) return [];
    const response = await this.api.webEvents(this.webCursor);
    if (!response.ok) {
      this.errors.push({ at: this.now(), source: 'web_events', status: response.status });
      return [];
    }
    const lines = webLinesAfterCursor(this.webCursor, response.body);
    if (response.body?.reset === true) this.errors.push({ at: this.now(), source: 'web_events', error: 'CURSOR_RESET' });
    if (Number.isFinite(Number(response.body?.cursor))) this.webCursor = Number(response.body.cursor);
    const at = this.now();
    this.webLines.push(...lines.map((line) => ({ line, at })));
    return lines;
  }

  async poll() {
    const native = this.readNative();
    const [sample] = await Promise.all([this.sample(), this.readWeb()]);
    return { native, sample };
  }

  // Polls until predicate(observer) is truthy or the timeout expires.
  async until(predicate, timeoutMs, label = 'condition') {
    const started = this.now();
    while (this.now() - started <= timeoutMs) {
      await this.poll();
      if (predicate(this)) return { ok: true, label, elapsedMs: this.now() - started };
      await this.sleep(this.pollMs);
    }
    await this.poll();
    return { ok: Boolean(predicate(this)), label, elapsedMs: this.now() - started, timedOut: true };
  }

  count(name, sinceIndex = -1) {
    return this.native.filter((event) => event.name === name && event.index > sinceIndex).length;
  }

  lastIndex() {
    return this.native.at(-1)?.index ?? -1;
  }

  combatRows() {
    if (!this.authority || !this.combatWindow) return null;
    try { return this.authority.readCombatWindow(this.combatWindow); }
    catch (error) { this.errors.push({ at: this.now(), source: 'combat_outlet', error: error.message }); return null; }
  }

  async inventoryReadback() {
    const state = await this.api.state();
    const after = normalizeFarmState(state.body ?? {}).inventory;
    return { delta: inventoryDelta(this.firstInventory, after), after };
  }

  summary() {
    return {
      openedAt: this.openedAt,
      mapLog: this.logWindow?.available ? { path: this.logWindow.path, offset: this.logWindow.offset } : this.logWindow,
      nativeEvents: this.native.length,
      samples: this.samples.length,
      webBaselineCursor: this.webBaselineCursor,
      webCursor: this.webCursor,
      webLines: this.webLines.length,
      combatOutletWindow: this.combatWindow ? { openedAt: this.combatWindow.openedAt } : null,
      errors: this.errors.slice(0, 20),
    };
  }
}
