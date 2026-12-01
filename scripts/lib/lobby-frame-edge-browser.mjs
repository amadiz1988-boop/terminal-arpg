// Thin browser glue over the established real-page fixture. Never invokes ensureFilm.
import fs from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';
import {createFixture} from '../world-tree-browser-fixture.mjs';
import {scanImage, json, sha} from './lobby-frame-edge-scan.mjs';

const mime = {'.mp4': 'video/mp4', '.webm': 'video/webm', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json'};
export async function capture(entries, {repo, assetRoot, out, phase, base, fingerprint, detectorHash, sourceHashes}) {
  const read = file => fs.readFile(path.join(repo, file), 'utf8');
  const fixture = createFixture({realPage: {index: await read('ops/ro-stack/dashboard/index.html'), registry: await read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')}, services: []});
  await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({args: ['--autoplay-policy=no-user-gesture-required']});
  const runDir = path.join(out, phase); await fs.mkdir(runDir, {recursive: true});
  try {
    for (const entry of entries) {
      const safeModes = entry.id === 'change:v1' ? [true, false] : [true];
      for (const safe of safeModes) {
        const name = entry.id.replaceAll(':', '-') + (safe ? '' : '-no-safe');
        const checkpoint = path.join(runDir, name + '.json');
        const previous = await fs.readFile(checkpoint, 'utf8').then(JSON.parse, () => null);
        if (previous?.fingerprint === fingerprint && previous?.status === 'measured') { console.log('REUSE ' + name); continue; }
        const context = await browser.newContext({viewport: {width: 390, height: 844}, deviceScaleFactor: 1, isMobile: true, hasTouch: true});
        const errors = [], missing = [];
        try {
          await context.route('**/api/auction/assets/**', async route => {
            const relative = decodeURIComponent(new URL(route.request().url()).pathname.slice('/api/auction/assets/'.length));
            // Legacy films are still supported by real pick(), but hidden by the replacement culture.
            // Exercise the shipped fallback menu by withholding ONLY this optional manifest for legacy entries.
            if (entry.group === 'sins' && relative === 'npcs/lobby-batch2-manifest.json') return route.fulfill({status: 404, body: ''});
            const file = path.resolve(assetRoot, relative);
            if (!file.startsWith(assetRoot + path.sep)) throw Error('ASSET_PATH_ESCAPE');
            const bytes = await fs.readFile(file).catch(() => null);
            if (!bytes) { missing.push(relative); return route.fulfill({status: 404, body: ''}); }
            const headers = {'content-type': mime[path.extname(file)] ?? 'application/octet-stream', 'accept-ranges': 'bytes'};
            const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? '');
            if (!range) return route.fulfill({status: 200, headers, body: bytes});
            const start = Number(range[1]), end = range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
            if (start > end) return route.fulfill({status: 416, headers: {'content-range': `bytes */${bytes.length}`}, body: ''});
            return route.fulfill({status: 206, headers: {...headers, 'content-range': `bytes ${start}-${end}/${bytes.length}`}, body: bytes.subarray(start, end + 1)});
          });
          await context.addInitScript(id => localStorage.setItem('ghost-island.lobby-showcase.v1', JSON.stringify({sin: id})), entry.id);
          const page = await context.newPage(); page.setDefaultTimeout(20000);
          page.on('pageerror', error => errors.push(error.message));
          const cdp = await context.newCDPSession(page);
          await cdp.send('Emulation.setSafeAreaInsetsOverride', {insets: {top: safe ? 59 : 0, bottom: safe ? 34 : 0, left: 0, right: 0}});
          await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`);
          await page.locator('#selectEnter').click(); await page.locator('#game:not(.hidden)').waitFor();
          await page.waitForFunction(id => { const v = document.querySelector('.lobby-stage > video'); return v?.dataset.film === id && v.readyState >= 2; }, entry.id);
          await page.waitForFunction(() => { const f = document.querySelector('.lobby-cutout'); return f?.complete && f.naturalWidth > 0; });
          const target = (entry.timeline.shockHit + entry.timeline.returnAt) / 2;
          const presented = await page.evaluate(({target, hit, end}) => new Promise((resolve, reject) => {
            const v = document.querySelector('.lobby-stage > video');
            const timer = setTimeout(() => reject(Error('PRESENTED_FRAME_TIMEOUT')), 20000);
            const frame = (_now, meta) => {
              if (meta.mediaTime >= target && meta.mediaTime < end) {
                v.pause(); clearTimeout(timer);
                requestAnimationFrame(() => requestAnimationFrame(() => resolve({mediaTime: meta.mediaTime, presentedFrames: meta.presentedFrames, hit, target, end, paused: v.paused})));
              } else v.requestVideoFrameCallback(frame);
            };
            v.requestVideoFrameCallback(frame);
            document.querySelector('.lobby-stage').dispatchEvent(new MouseEvent('click', {bubbles: true, clientX: 0, clientY: 0}));
          }), {target, hit: entry.timeline.shockHit, end: entry.timeline.returnAt});
          const geometry = await page.evaluate(() => {
            const v = document.querySelector('.lobby-stage > video'), front = document.querySelector('.lobby-cutout'), stage = v.parentElement;
            const box = node => { const r = node.getBoundingClientRect(); return {x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom}; };
            const vs = getComputedStyle(v), cs = getComputedStyle(front);
            const probe = document.createElement('div'); probe.style.cssText = 'padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)'; document.body.append(probe);
            const ps = getComputedStyle(probe), safeArea = {top: ps.paddingTop, bottom: ps.paddingBottom}; probe.remove();
            return {video: box(v), stage: box(stage), front: box(front), videoSize: [v.videoWidth, v.videoHeight], cutoutSize: [front.naturalWidth, front.naturalHeight], src: v.getAttribute('src'), cutoutSrc: front.getAttribute('src'), objectPosition: vs.objectPosition, scale: vs.scale, filter: vs.filter, breakoutK: vs.getPropertyValue('--breakout-k'), cutoutHidden: front.hidden, cutoutVisibility: cs.visibility, cutoutOpacity: cs.opacity, bodyClass: document.body.className, safeArea};
          });
          if (geometry.cutoutHidden || geometry.cutoutOpacity === '0' || !presented.paused || geometry.src !== '/api/auction/assets/' + entry.video) throw Error('CAPTURE_NOT_REAL_ACTIVE_CUTOUT');
          const standardFile = path.join(runDir, name + '-standard.png'), filmFile = path.join(runDir, name + '-film.png');
          await page.evaluate(label => { const node = document.createElement('div'); node.textContent = label; node.style.cssText = 'position:fixed;bottom:1px;left:1px;z-index:2147483647;font:8px monospace;color:white;background:#0009;pointer-events:none'; document.body.append(node); }, `head ${entry.head.slice(0, 7)} / base ${base.slice(0, 7)}`);
          await page.screenshot({path: standardFile});
          // Measurement channel only: preserve ALL film and cutout styles and body classes.
          // Visibility hides only chrome paint, without changing geometry or the recede effect.
          await page.addStyleTag({content: 'body * { visibility:hidden !important; } .lobby-stage, .lobby-stage *, .lobby-cutout { visibility:visible !important; }'});
          const cutoutVisible = await page.locator('.lobby-cutout').evaluate(node => getComputedStyle(node).visibility === 'visible' && !node.hidden);
          if (!cutoutVisible) throw Error('FILM_CHANNEL_HID_CUTOUT');
          await page.screenshot({path: filmFile});
          const strip = async file => { const {alpha: _alpha, alphaEdges: _alphaEdges, ...value} = await scanImage(file); return value; };
          const standard = await strip(standardFile), film = await strip(filmFile);
          for (const edge of film.edges) {
            const bounds = edge.axis === 'horizontal' ? [geometry.video.y, geometry.video.bottom] : [geometry.video.x, geometry.video.right];
            edge.classification = bounds.some(p => p >= edge.bandStart - 2 && p <= edge.bandEnd + 2) ? 'video-perimeter-candidate' : 'unattributed-artwork-or-cutout';
          }
          for (const edge of standard.edges) edge.classification = film.edges.some(e => e.axis === edge.axis && Math.abs(e.coordinate - edge.coordinate) <= 4) ? 'also-in-film-channel' : 'UI-only-or-compositing';
          const record = {status: 'measured', fingerprint, detectorHash, sourceHashes, phase, id: entry.id, group: entry.group, safe, head: entry.head, base, presented, geometry, cutoutVisible, standard, film, pageErrors: errors, missingAssets: missing,
            assets: {video: entry.video, videoSha256: sha(await fs.readFile(path.join(assetRoot, entry.video))), cutout: entry.cutout, cutoutSha256: sha(await fs.readFile(entry.absoluteCutout))},
            legacyFallback: entry.group === 'sins', note: 'All detected lines retained. Standard lines may be UI; film channel includes natural artwork lines and cutout alpha. No automatic natural-line exemption.'};
          await json(checkpoint, record);
          console.log(JSON.stringify({capture: name, presented: presented.mediaTime, standardEdges: standard.edges.length, filmEdges: film.edges.length, pageErrors: errors, missingAssets: missing}));
        } catch (error) {
          await json(checkpoint, {status: 'error', fingerprint, phase, id: entry.id, safe, error: String(error), pageErrors: errors, missingAssets: missing});
          console.error(entry.id + ' ' + String(error));
        } finally { await context.close(); }
      }
    }
  } finally {
    await browser.close(); fixture.server.closeAllConnections(); await new Promise(resolve => fixture.server.close(resolve));
  }
}
