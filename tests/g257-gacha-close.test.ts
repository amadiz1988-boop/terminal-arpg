import { describe, expect, it } from 'vitest';
import { readFileSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

const read = (file: string) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const app = read('ops/ro-stack/dashboard/poc/gacha-v1/app.js');
const dashboard = read('ops/ro-stack/dashboard/app.js');
const hub = read('ops/ro-stack/dashboard/world-tree-return.mjs');

describe('G8L-257 gacha result X', () => {
  it('uses the normal return URL during results and keeps pending transactions guarded', () => {
    const handler = app.match(/^\$\('#closeBtn'\)\.onclick = .*$/m)![0];
    for (const resultVisible of [false, true]) {
      const button: { onclick?: () => void } = {};
      const destinations: string[] = [];
      let pauses = 0;
      runInNewContext(handler, {
        $: (selector: string) => selector === '#closeBtn' ? button : resultVisible ? {} : null,
        busy: true, LIVE: true, bgm: { pause: () => pauses++ },
        location: { assign: (url: string) => destinations.push(url) },
      });
      button.onclick!();
      expect(destinations).toEqual(resultVisible ? ['/?return=world-tree'] : []);
      expect(pauses).toBe(resultVisible ? 1 : 0);
    }
  });

  it('opens the World Tree tab without claiming a teleport lock or showing a mask', async () => {
    const returnPage = dashboard.match(/^async function returnToWorldTreePage\(\) \{[^]*?^}/m)![0];
    const press = hub.match(/  const press = async \(event\) => \{[^]*?^  };/m)![0];
    let opens = 0, trips = 0;
    const context = {
      gameEntryBootstrap: true,
      $: () => ({ classList: { contains: () => false } }),
      enterGame: async () => {},
      CustomEvent: class { detail: unknown; constructor(_type: string, init: { detail: unknown }) { this.detail = init.detail; } },
      document: { querySelector: () => ({ dispatchEvent: async (event: unknown) => { opens++; await pressFn(event); } }) },
      button: null, worldTreeReturn: { run: async () => { trips++; } },
      currentCharId: () => 150111, sync: () => {},
    };
    const pressFn = runInNewContext(press + '\npress', context);
    await runInNewContext(returnPage + '\nreturnToWorldTreePage()', context);
    expect(opens).toBe(1);
    expect(trips).toBe(0);
    await pressFn({});
    expect(trips).toBe(1); // Ordinary World Tree presses retain their travel behavior.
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
      const css = read('ops/ro-stack/dashboard/poc/gacha-v1/styles.css');
      const baseline = css.replace(/\/\* Preserve the result painting order;[^]*?(?=\.gr-show-stage)/, '');
      const markup = read('ops/ro-stack/dashboard/poc/gacha-v1/index.html')
        .replace(/<link[^>]+>/g, '').replace(/<script[^]*?<\/script>/g, '')
        .replace('<div id="page"></div>', '<div id="page"><button class="pull">抽 1 次</button></div>')
        .replace('<div class="stage-host" id="stageHost"></div>',
          '<div class="stage-host" id="stageHost"><div class="gr-stage"><div class="gr-show"><div class="gr-show-stage"><div class="gr-show-card">賞</div></div><div class="gr-show-name">測試獎品</div><button class="gr-show-ok">確定</button></div></div></div>');
      const probe = `<script>document.body.dataset.viewport=innerWidth+','+innerHeight;
        const x=document.querySelector('#closeBtn'), r=x.getBoundingClientRect();
        document.body.dataset.x=String(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===x);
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
        </script>`;
      for (const size of ['1280,800', '390,844']) {
        const [width, height] = size.split(',').map(Number);
        await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 500 });
        const screenshots: string[] = [];
        for (const [label, styles] of [['baseline', baseline], ['fixed', css]]) {
          const html = markup.replace('</head>', '<style>' + styles + '\n* { animation: none !important; }</style></head>') + probe;
          await call('Page.navigate', { url: 'about:blank' });
          const tree = await call<{ frameTree: { frame: { id: string } } }>('Page.getFrameTree');
          await call('Page.setDocumentContent', { frameId: tree.frameTree.frame.id, html });
          const dom = (await call<{ result: { value: string } }>('Runtime.evaluate', { expression: 'document.documentElement.outerHTML', returnByValue: true })).result.value;
          screenshots.push((await call<{ data: string }>('Page.captureScreenshot', { format: 'png' })).data);
          if (label === 'fixed') {
            expect(dom, size).toContain('data-x="true"');
            expect(dom, size).toContain('data-blocked="true"');
          }
          expect(dom, size).toContain('data-below="true"');
          expect(dom, size).toContain('data-ok="true"');
          expect(dom, size).toContain('data-viewport="' + size + '"');
        }
        expect(screenshots[1], size).toBe(screenshots[0]);
      }
    } finally {
      socket?.close();
      if (chrome.exitCode === null) { chrome.kill(); await once(chrome, 'exit'); }
      // Async removal lets Windows release the browser profile handles between retries.
      await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 45000);
});
