import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { dashboardModuleUrl, dashboardModuleScriptUrl, generatedDashboardHtml } from '../scripts/lib/dashboard-asset-version-test.mjs';
import { createHubReturn } from '../ops/ro-stack/dashboard/world-tree-return.mjs';
import { createGachaClient } from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';
import { gachaDispose } from '../scripts/lib/service-page-source.mjs';
import { playerPageSource } from '../scripts/lib/player-page-source.mjs';

// Checkout uses core.autocrlf, so the CSS blob is LF in git and CRLF on disk.
// The baseline strip below matches the LF source the rule was committed as.
const read = (file: string) => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const app = read('ops/ro-stack/dashboard/poc/gacha-v1/app.js');
const dashboard = playerPageSource().replace(/\r\n/g, '\n');
const hub = read('ops/ro-stack/dashboard/world-tree-return.mjs');

describe('G8L-257 gacha result X', () => {
  it('closing, with or without a result on screen, stops the page and hands a pending draw over before the seven cards show', async () => {
    for (const resultVisible of [false, true]) {
      const liveScope = new AbortController();
      const stored = new Map<string, string>();
      const storage = { get length() { return stored.size; }, clear: () => stored.clear(),
        key: (index: number) => [...stored.keys()][index] ?? null,
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => { stored.set(key, value); },
        removeItem: (key: string) => { stored.delete(key); } };
      const client = createGachaClient({ storage, newId: () => 'g257-draw',
        request: async () => new Response(JSON.stringify({ command: { status: 'ACCEPTED' } }), { status: 202 }) });
      await client.submit('draw', { available: true, charId: 150111,
        native: { admission: { service_gacha_draw: true }, revision: 7, inventory: [] } },
      { machineId: 'refine', drawCount: 1, poolVersion: 'g8l125-pools-v1', inventoryGeneration: 3 });
      const key = 'ghost-island.gacha.pending.v1';
      const pending = JSON.parse(storage.getItem(key)!);
      expect(pending.body.commandId).toBe('g257-draw');
      expect(pending.expired).toBeUndefined();
      let resultsClosed = 0;
      runInNewContext(app.match(/^function abortLiveScope\(.*$/m)![0] + '\n' + gachaDispose(app), {
        liveScope, AbortController, servicePush: null, client, busy: true, LIVE: true, iosxStopHold() {}, iosxStopPress() {},
        reveal: resultVisible ? { onClose: () => { throw new Error('a page that is going away is not painted again'); }, close() { this.onClose?.(); resultsClosed++; } } : null,
      });
      expect(liveScope.signal.aborted).toBe(true);
      expect(JSON.parse(storage.getItem(key)!)).toEqual({ ...pending, expired: true });
      expect(createGachaClient({ storage }).pending).toEqual({ ...pending, expired: true });
      expect(resultsClosed).toBe(resultVisible ? 1 : 0);
    }
  });

  it.each(['prt_fild08', 'g8l_hub'])('waits for a delayed module listener before returning from %s', async (map) => {
    const returnPage = dashboard.match(/^async function returnToWorldTreePage\(\) \{[^]*?^}/m)![0];
    const moduleUrl = returnPage.match(/await import\('([^']+)'\)/)![1];
    const html = generatedDashboardHtml();
    expect(dashboardModuleScriptUrl(html, 'world-tree-return.mjs')).toBe(dashboardModuleUrl(moduleUrl, html));
    let opens = 0, posts = 0, reads = 0, shows = 0, hides = 0;
    let release!: () => void, load!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const moduleGate = new Promise<void>(resolve => { load = resolve; });
    const pending: Promise<void>[] = [];
    const entry = new class extends EventTarget {
      addEventListener(type: string, listener: EventListener) {
        super.addEventListener(type, event => { pending.push(Promise.resolve(listener(event))); });
      }
      dispatchEvent(event: Event) { opens++; return super.dispatchEvent(event); }
    }();
    let flow!: ReturnType<typeof createHubReturn>;
    const context = {
      gameEntryBootstrap: true,
      $: () => ({ classList: { contains: () => false } }),
      enterGame: async () => {}, CustomEvent,
      document: { querySelector: (selector: string) => selector === '#hubReturnService' ? null : entry,
        querySelectorAll: () => [entry] },
      window: Object.assign(new EventTarget(), { getServiceEntryIdentity: () => 150111 }),
      teleportLock: { held: false, claim: () => ({}), owns: () => true, release() {} },
      domOverlay: () => ({ show: () => { shows++; }, hide: () => { hides++; } }), toast() {}, setInterval() {},
      createHubReturn: (options: object) => (flow = createHubReturn({
        ...options, storage: { length: 0, clear() {}, key: () => null,
          getItem: () => null, setItem() {}, removeItem() {} }, newId: () => 'g257-return',
        request: async (path: string, options: { body?: string } = {}) => {
          if (path === '/api/world-map-teleport') {
            posts++;
            expect(JSON.parse(options.body!)).toEqual({ mapId: 'g8l_hub', requestId: 'g257-return', commandId: 'g257-return', preservePendingTeleport: true });
            await gate;
            return { command: { commandId: 'g257-return', charId: 150111, status: 'CONFIRMED',
              controller: { liveStatus: { fresh: true, map: 'g8l_hub' }, agentMode: 'PERSISTENT_IDLE' } } };
          }
          if (path.endsWith('/controller')) {
            expect(++reads).toBe(1);
            return { liveStatus: { fresh: true, map }, agentMode: 'PERSISTENT_IDLE' };
          }
          throw new Error('Unexpected post-action read: ' + path);
        },
      })),
      loadReturnModule: async () => {
        await moduleGate;
        // Execute the module's actual initialization and addEventListener wiring only after load resolves.
        runInNewContext(hub.slice(hub.indexOf('export const worldTreeReturn =')).replaceAll('export ', ''), context);
      },
    };
    const returning = runInNewContext(returnPage.replace(`import('${moduleUrl}')`, 'loadReturnModule()') + '\nreturnToWorldTreePage()', context);
    await Promise.resolve(); await Promise.resolve();
    expect(opens).toBe(0);
    expect(posts).toBe(0);
    load();
    await returning;
    expect(opens).toBe(1);
    await Promise.resolve(); await Promise.resolve();
    expect(posts).toBe(map === 'g8l_hub' ? 0 : 1);
    if (map !== 'g8l_hub') {
      expect(flow.busy).toBe(true);
      entry.dispatchEvent(new Event('click'));
      expect(posts).toBe(1);
    }
    release();
    await Promise.all(pending);
    expect(flow.busy).toBe(false);
    expect(shows).toBe(map === 'g8l_hub' ? 0 : 1);
    expect(hides).toBe(shows);
  }, 30000); // the first case also builds the versioned page (6.5 s on a loaded machine)
});
