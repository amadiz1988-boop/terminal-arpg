import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { dashboardModuleUrl, dashboardModuleScriptUrl, generatedDashboardHtml } from '../scripts/lib/dashboard-asset-version-test.mjs';
import { createHubReturn } from '../ops/ro-stack/dashboard/world-tree-return.mjs';
import { createGachaClient } from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';
import { playerPageSource } from '../scripts/lib/player-page-source.mjs';

// Checkout uses core.autocrlf, so the CSS blob is LF in git and CRLF on disk.
// The baseline strip below matches the LF source the rule was committed as.
const read = (file: string) => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const app = read('ops/ro-stack/dashboard/poc/gacha-v1/app.js');
const dashboard = playerPageSource().replace(/\r\n/g, '\n');
const hub = read('ops/ro-stack/dashboard/world-tree-return.mjs');

describe('G8L-257 gacha result X', () => {
  it('uses the normal return URL during results and hands off pending transactions before leaving', async () => {
    const handler = app.match(/^\$\('#closeBtn'\)\.onclick = .*$/m)![0];
    for (const resultVisible of [false, true]) {
      const button: { onclick?: () => void } = {};
      const destinations: string[] = [];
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
      let pauses = 0;
      runInNewContext(app.match(/^function abortLiveScope\(.*$/m)![0] + '\n' + handler, {
        liveScope, AbortController, servicePush: null, client,
        $: (selector: string) => selector === '#closeBtn' ? button : resultVisible ? {} : null,
        busy: true, LIVE: true, bgm: { pause: () => pauses++ },
        location: { assign: (url: string) => {
          if (!resultVisible) {
            expect(liveScope.signal.aborted).toBe(true);
            expect(JSON.parse(storage.getItem(key)!)).toEqual({ ...pending, expired: true });
            expect(createGachaClient({ storage }).pending).toEqual({ ...pending, expired: true });
          }
          destinations.push(url);
        } },
      });
      button.onclick!();
      expect(destinations).toEqual(['/?return=world-tree']);
      expect(pauses).toBe(1);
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
  });

  it('keeps only X reachable through the result overlay without changing its painting', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'g257-gacha-x-'));
    const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
      '--headless', '--no-sandbox', '--disable-gpu', '--no-first-run', '--disable-background-networking',
      '--remote-debugging-port=0', '--user-data-dir=' + temp, 'about:blank',
    ], { windowsHide: true, stdio: 'ignore' });
    let socket: WebSocket | undefined;
    try {
      let port = '';
      for (let i = 0; i < 100 && !port; i++) {
        try { port = readFileSync(join(temp, 'DevToolsActivePort'), 'utf8').split('\n')[0]; }
        catch { await new Promise(resolve => setTimeout(resolve, 50)); }
      }
      expect(port).not.toBe('');
      const targets = await fetch('http://127.0.0.1:' + port + '/json/list').then(r => r.json()) as { type: string; webSocketDebuggerUrl: string }[];
      socket = new WebSocket(targets.find(t => t.type === 'page')!.webSocketDebuggerUrl);
      await new Promise<void>((resolve, reject) => {
        socket!.onopen = () => resolve(); socket!.onerror = () => reject(new Error('Chrome CDP connection failed'));
      });
      let id = 0;
      const call = <T = unknown>(method: string, params = {}): Promise<T> => new Promise((resolve, reject) => {
        const requestId = ++id;
        const timeout = setTimeout(() => { socket!.removeEventListener('message', receive); reject(new Error(method + ' timed out')); }, 10000);
        const receive = (event: MessageEvent) => {
          const message = JSON.parse(event.data);
          if (message.id !== requestId) return;
          clearTimeout(timeout); socket!.removeEventListener('message', receive);
          if (message.error) reject(new Error(message.error.message)); else resolve(message.result as T);
        };
        socket!.addEventListener('message', receive);
        socket!.send(JSON.stringify({ id: requestId, method, params }));
      });
      // Reconstruct the same historical baseline from either LF or Windows CRLF checkouts.
      const css = read('ops/ro-stack/dashboard/poc/gacha-v1/styles.css').replace(/\r\n/g, '\n');
      const baseline = css.replace(/\/\* Finished, transparent particles[^]*?\.gr-show \.gr-jet \{ pointer-events: none; }\n/, '');
      const markup = generatedDashboardHtml('poc/gacha-v1/live.html')
        .replace(/<link[^>]+>/g, '').replace(/<script[^]*?<\/script>/g, '')
        .replace('<div id="page"></div>', '<div id="page"><button class="pull">抽 1 次</button></div>')
        .replace('<div class="stage-host" id="stageHost"></div>',
          '<div class="stage-host" id="stageHost"><div class="gr-stage"><div class="gr-panel"></div><div class="gr-flash"></div></div></div>');
      // Render the actual result DOM, including the full-width foot and decorative effects.
      const reveal = app.match(/^class GachaReveal \{[^]*?^}/m)![0];
      const render = `<script>
        Math.random=()=>0.5;
        const el=(tag,cls,text='')=>Object.assign(document.createElement(tag),{className:cls,textContent:text});
        const TIER_RGB={E:'225 225 225'}, icon=()=> 'data:,';
        ${reveal}
        GachaReveal.prototype.show.call({results:[{id:6635,tier:'E',name:'鐵匠的祝福',qty:1}],
          panel:document.querySelector('.gr-panel'),flash:document.querySelector('.gr-flash'),
          stage:document.querySelector('.gr-stage'), effects:{dispose(){}}, close(){}},0);
        </script>`;
      const probe = `(() => {document.body.dataset.viewport=innerWidth+','+innerHeight;
        const x=document.querySelector('#closeBtn'), r=x.getBoundingClientRect();
        const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
        document.body.dataset.x=String(hit===x); document.body.dataset.top=hit?.className;
        const ok=document.querySelector('.gr-show-ok'), p=ok.getBoundingClientRect();
        document.body.dataset.ok=String(document.elementFromPoint(p.x+p.width/2,p.y+p.height/2)===ok);
        const win=document.querySelector('.win'), stage=document.querySelector('.stage-host');
        document.body.dataset.below=String(getComputedStyle(win).zIndex==='auto' && getComputedStyle(stage).zIndex==='20');
        let blocked=true;
        for(const selector of ['#minBtn','#pages button','.pull','#audioBtn']) {
          const b=document.querySelector(selector), q=b.getBoundingClientRect();
          blocked &&= !!document.elementFromPoint(q.x+q.width/2,q.y+q.height/2)?.closest('.gr-stage');
        }
        for(const [dx,dy] of [[-2,r.height/2],[r.width+2,r.height/2],[r.width/2,-2],[r.width/2,r.height+2]]) {
          blocked &&= !!document.elementFromPoint(r.x+dx,r.y+dy)?.closest('.gr-stage');
        }
        document.body.dataset.blocked=String(blocked);
        })()`;
      for (const [size, mobile] of [['1280,800', false], ['390,844', false], ['390,844', true]] as const) {
        const [width, height] = size.split(',').map(Number);
        await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 3 : 1, mobile });
        await call('Emulation.setTouchEmulationEnabled', { enabled: mobile });
        const screenshots: string[] = [];
        for (const [label, styles] of [['baseline', baseline], ['fixed', css]]) {
          if (label === 'baseline') {
            // The live failure resized an already-open desktop result into portrait.
            await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: mobile ? 3 : 1, mobile });
            // Keep the real forwards-filled particle end geometry, including its invisible hit box.
            const html = markup.replace('</head>', '<style>' + styles + '\n* { animation: none !important; transition:none !important; } .gr-jet { transform: translate(var(--x),var(--y)) scale(var(--s)); opacity:0; }</style></head>') + render;
            await call('Page.navigate', { url: 'about:blank' });
            const tree = await call<{ frameTree: { frame: { id: string } } }>('Page.getFrameTree');
            await call('Page.setDocumentContent', { frameId: tree.frameTree.frame.id, html });
            await call('Runtime.evaluate', { expression: 'document.body.offsetHeight', returnByValue: true });
            await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 3 : 1, mobile });
            await call('Runtime.evaluate', { expression: 'new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))', awaitPromise: true });
          } else {
            // Compare the same settled document so random effects, focus and rasterization stay fixed.
            await call('Runtime.evaluate', { expression: `document.querySelector('style').textContent=document.querySelector('style').textContent.replace(${JSON.stringify(baseline)},${JSON.stringify(css)})` });
          }
          await call('Runtime.evaluate', { expression: probe });
          await call('Runtime.evaluate', { expression: `document.fonts.ready.then(()=>new Promise(resolve=>setTimeout(()=>{
            document.querySelector('.gr-show-ok').focus({preventScroll:true}); requestAnimationFrame(()=>requestAnimationFrame(resolve));
          },50)))`, awaitPromise: true });
          const dom = (await call<{ result: { value: string } }>('Runtime.evaluate', { expression: 'document.documentElement.outerHTML', returnByValue: true })).result.value;
          screenshots.push((await call<{ data: string }>('Page.captureScreenshot', { format: 'png' })).data);
          if (label === 'fixed') {
            expect(dom.match(/<body[^>]*>/)?.[0], size).toContain('data-x="true"');
            expect(dom, size).toContain('data-blocked="true"');
            await call('Runtime.evaluate', { expression: `document.querySelector('#closeBtn').onclick=()=>document.body.dataset.clicked='true'` });
            const point = (await call<{ result: { value: { x: number; y: number } } }>('Runtime.evaluate', {
              expression: `(()=>{const r=document.querySelector('#closeBtn').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`, returnByValue: true,
            })).result.value;
            await call('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
            await call('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
            expect((await call<{ result: { value: string } }>('Runtime.evaluate', {
              expression: 'document.body.dataset.clicked', returnByValue: true,
            })).result.value).toBe('true');
          } else if (width === 390) {
            expect(dom.match(/<body[^>]*>/)?.[0], 'original portrait particle obstruction').toContain('data-top="gr-jet"');
          }
          expect(dom, size).toContain('data-below="true"');
          expect(dom, size).toContain('data-ok="true"');
          expect(dom, size).toContain('data-viewport="' + size + '"');
        }
        if (process.env.G257_EVIDENCE_DIR) screenshots.forEach((png, i) => writeFileSync(
          join(process.env.G257_EVIDENCE_DIR!, `${size}-${mobile}-${i}.png`), Buffer.from(png, 'base64')));
        expect(screenshots[1] === screenshots[0], size + ' painting unchanged').toBe(true);
      }
    } finally {
      socket?.close();
      if (chrome.exitCode === null) { chrome.kill(); await once(chrome, 'exit'); }
      // Async removal lets Windows release the browser profile handles between retries.
      await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 45000);
});
