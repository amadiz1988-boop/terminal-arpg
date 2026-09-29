// Player API client for AUTO_FARM validation. Uses only the canonical Player
// endpoints a normal Player Web session uses; one instance = one session.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export class FarmApi {
  constructor({ origin = 'http://127.0.0.1:8788', credentialsPath, traceId = null, fetchImpl = fetch } = {}) {
    this.origin = origin.replace(/\/$/, '');
    this.credentialsPath = credentialsPath;
    this.traceId = traceId;
    this.cookie = '';
    this.fetch = fetchImpl;
    this.account = null;
    this.requests = [];
  }

  async request(path, init = {}) {
    const started = Date.now();
    const headers = {
      accept: 'application/json',
      ...(this.traceId ? { 'x-scenario-trace-id': this.traceId } : {}),
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(this.cookie ? { cookie: this.cookie } : {}),
      ...(init.headers ?? {}),
    };
    const response = await this.fetch(this.origin + path, { ...init, headers });
    const text = await response.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text.slice(0, 500) }; }
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0];
    const record = { method: init.method ?? 'GET', path: path.split('?')[0], status: response.status,
      ms: Date.now() - started, at: started };
    this.requests.push(record);
    if (this.requests.length > 5000) this.requests.shift();
    return { status: response.status, ok: response.ok, body, ms: record.ms };
  }

  async credentials() {
    return JSON.parse(await readFile(resolve(this.credentialsPath), 'utf8'));
  }

  async login() {
    const credentials = await this.credentials();
    const response = await this.request('/api/account', { method: 'POST',
      body: JSON.stringify({ username: credentials.username, password: credentials.password, sex: credentials.sex ?? 'M' }) });
    if (response.ok) this.account = response.body?.account ?? null;
    return response;
  }

  // A fresh session for the same account: the reconnect fixture.
  async reconnect() {
    this.cookie = '';
    return this.login();
  }

  get charId() {
    return Number(this.account?.characterId ?? 0) || null;
  }

  state() { return this.request('/api/state?view=full'); }
  controller(charId = this.charId) { return this.request('/api/ro/agents/' + Number(charId) + '/controller'); }
  ownership(charId = this.charId) { return this.request('/api/ro/agents/' + Number(charId) + '/ownership'); }
  command(commandId, charId = this.charId) {
    return this.request('/api/ro/agents/' + Number(charId) + '/ownership/commands/' + encodeURIComponent(commandId));
  }
  automation(action) { return this.request('/api/automation', { method: 'POST', body: JSON.stringify({ action }) }); }
  grindTarget(mapId) { return this.request('/api/grind-target', { method: 'POST', body: JSON.stringify({ mapId }) }); }
  farmAvailability() { return this.request('/api/farm-map-availability'); }
  webEvents(cursor = null) {
    const query = cursor === null || cursor === undefined ? 'interest=combat' : 'interest=combat&cursor=' + encodeURIComponent(cursor);
    return this.request('/api/events?' + query);
  }
}
