import { describe, expect, it } from 'vitest';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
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

  it('hit-tests the actual result CSS at desktop and phone sizes', () => {
    const temp = mkdtempSync(join(tmpdir(), 'g257-gacha-x-'));
    try {
      const css = read('ops/ro-stack/dashboard/poc/gacha-v1/styles.css');
      const page = join(temp, 'test.html');
      writeFileSync(page, `<!doctype html><style>${css}</style>
        <section class="win"><header class="win-head"><button id="closeBtn">×</button></header></section>
        <div class="stage-host"><div class="gr-stage"><div class="gr-show"><button class="gr-show-ok">確定</button></div></div></div>
        <script>const x=document.querySelector('#closeBtn'), r=x.getBoundingClientRect();
        document.body.dataset.x=String(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===x);
        const ok=document.querySelector('.gr-show-ok'), p=ok.getBoundingClientRect();
        document.body.dataset.ok=String(document.elementFromPoint(p.x+p.width/2,p.y+p.height/2)===ok);</script>`);
      for (const size of ['1280,800', '390,844']) {
        const dom = execFileSync('C:/Program Files/Google/Chrome/Application/chrome.exe', [
          '--headless', '--no-sandbox', '--disable-gpu', '--no-first-run', '--disable-background-networking',
          '--user-data-dir=' + join(temp, size), '--window-size=' + size, '--dump-dom', pathToFileURL(page).href,
        ], { encoding: 'utf8', windowsHide: true, timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] });
        expect(dom).toContain('data-x="true"');
        expect(dom).toContain('data-ok="true"');
      }
    } finally { rmSync(temp, { recursive: true, force: true }); }
  }, 45000);
});
