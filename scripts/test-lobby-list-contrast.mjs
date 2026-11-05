// Independent oracle: G8L-211 lobby-list-fixed prompt (2026-11-04), white text with eight zero-blur black edges.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {withFolderLobby, openFolders} from './lib/lobby-folder-check.mjs';

const glyphs = '.lobby-item,.lobby-back,.lobby-item span,.lobby-back span';
const shadows = [[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]].map(([x,y]) => ['rgb(0, 0, 0)',x,y,0]);

async function checkFixedList({moduleSource, cssSource} = {}) {
  await withFolderLobby(async page => {
    await openFolders(page);
    // Observe real rows, including writes that are later removed. A retired writer must not survive behind fixed CSS.
    await page.evaluate(() => {
      const list = document.querySelector('.lobby-list');
      window.listInkWrites = [];
      const record = value => { if (/--lobby-list-(ink|halo)\s*:/.test(value ?? '')) window.listInkWrites.push(value); };
      list.querySelectorAll('.lobby-item,.lobby-back').forEach(row => record(row.getAttribute('style')));
      new MutationObserver(records => {
        for (const mutation of records) {
          record(mutation.oldValue);
          if (mutation.type === 'attributes') record(mutation.target.getAttribute('style'));
          for (const node of mutation.addedNodes) {
            if (node.nodeType !== Node.ELEMENT_NODE) continue;
            record(node.getAttribute('style'));
            node.querySelectorAll('[style]').forEach(row => record(row.getAttribute('style')));
          }
        }
      }).observe(list, {subtree: true, childList: true, attributes: true, attributeFilter: ['style'], attributeOldValue: true});
    });
    // Only the video input is controlled: the real stage, glass, CSS, row rendering and playback policy run unchanged.
    await page.evaluate(async () => {
      const video = document.querySelector('.lobby-stage video:not(.lobby-film-reaction)');
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
      const context = canvas.getContext('2d'); context.fillStyle = '#000'; context.fillRect(0, 0, 128, 128);
      const stream = canvas.captureStream(0), track = stream.getVideoTracks()[0];
      const ready = new Promise(resolve => video.addEventListener('loadeddata', resolve, {once: true}));
      video.srcObject = stream; track.requestFrame(); await video.play(); await ready;
      window.listFrame = {video, canvas, context, stream, track};
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
    const measure = () => page.locator(glyphs).evaluateAll(nodes => nodes.map(node => {
      const style = getComputedStyle(node);
      return {label: node.textContent, colour: style.color,
        shadows: [...style.textShadow.matchAll(/(rgba?\([^)]+\)) (-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px/g)].map(m => [m[1], +m[2], +m[3], +m[4]]),
        ink: style.getPropertyValue('--lobby-list-ink'), halo: style.getPropertyValue('--lobby-list-halo')};
    }));
    const verify = async () => {
      const values = await measure();
      assert.ok(values.length > 0, 'real list glyphs exist');
      for (const value of values) {
        assert.equal(value.colour, 'rgb(255, 255, 255)', 'fixed foreground: ' + value.label);
        assert.deepEqual(value.shadows, shadows, 'eight opaque zero-blur black edges: ' + value.label);
        assert.equal(value.ink, '', 'retired ink property absent');
        assert.equal(value.halo, '', 'retired halo property absent');
      }
      assert.deepEqual(await page.evaluate(() => window.listInkWrites), [], 'no per-row ink/halo writes during playback');
      return values;
    };
    for (const enter of [null, '[data-group="guardians"]', '[data-group="culture:east"]']) {
      if (enter) await page.locator(enter).click();
      assert.ok(await page.locator('.lobby-item[aria-current="true"]').count(), 'selected row is covered');
      const list = page.locator('.lobby-list'), box = await list.boundingBox(), labels = await list.allTextContents();
      let baseline;
      for (const colour of ['#000000', '#ffffff']) {
        for (let frame = 0; frame < 3; frame++) {
          const playback = await page.evaluate(async colour => {
            const {video, context, track} = window.listFrame;
            const before = video.currentTime;
            const presented = new Promise(resolve => video.requestVideoFrameCallback((_now, metadata) => resolve(metadata.mediaTime)));
            context.fillStyle = colour; context.fillRect(0, 0, 128, 128); track.requestFrame();
            const mediaTime = await presented;
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            return {paused: video.paused, before, after: video.currentTime, mediaTime};
          }, colour);
          assert.equal(playback.paused, false, 'the film keeps playing with the list open');
          assert.ok(playback.after > playback.before, 'video clock advances between presented frames');
          const actual = await verify();
          baseline ??= actual;
          assert.deepEqual(actual, baseline, 'bright/dark frames cannot change any list glyph');
        }
        // Force the browser's real :hover state, including offscreen rows, without touch-scroll actionability waits.
        const {root} = await cdp.send('DOM.getDocument');
        const {nodeIds} = await cdp.send('DOM.querySelectorAll', {nodeId: root.nodeId, selector: '.lobby-item,.lobby-back'});
        for (const nodeId of nodeIds) {
          await cdp.send('CSS.forcePseudoState', {nodeId, forcedPseudoClasses: ['hover']});
          assert.deepEqual(await verify(), baseline, 'hover keeps every row white with black edges');
          await cdp.send('CSS.forcePseudoState', {nodeId, forcedPseudoClasses: []});
        }
        assert.deepEqual(await list.boundingBox(), box, 'no list geometry changes');
        assert.deepEqual(await list.allTextContents(), labels, 'no label changes');
      }
    }
    await page.locator('[data-lobby-back]').click(); await verify();
    await page.setViewportSize({width: 412, height: 915}); await verify();
    await page.evaluate(() => window.listFrame.stream.getTracks().forEach(track => track.stop()));
  }, {
    saved: {sin: 'amaterasu:v1'},
    transform(pathname, text) { return pathname === '/lobby-stage.mjs' && moduleSource ? moduleSource : text; },
    async configure(context) {
      if (cssSource) await context.route(/\/lobby-stage\.css(\?.*)?$/, async route => {
        const response = await route.fetch(); await route.fulfill({response, body: cssSource});
      });
    },
  });
}

test('lobby list stays white with black edges on bright/dark playing film, every layer and hover', {timeout: 120000}, async () => {
  await checkFixedList();
});

for (const [name, file, from, to, failure] of [
  ['inherit-colour', 'lobby-stage.css', 'color: #fff;', 'color: inherit;', /fixed foreground/],
  ['per-row-ink-writer', 'lobby-stage.mjs', 'ui.list.replaceChildren(...rows); ui.list.scrollTop = scroll;',
    "ui.list.replaceChildren(...rows); ui.list.scrollTop = scroll; for (const row of ui.list.querySelectorAll('.lobby-item,.lobby-back')) row.style.setProperty('--lobby-list-ink', '#123456');", /retired ink property|per-row ink\/halo writes/],
]) {
  test('mutation killed: ' + name, {timeout: 120000}, async () => {
    const product = new URL('../ops/ro-stack/dashboard/' + file, import.meta.url);
    const target = new URL('?fixed-list-mutant=' + name, product).href;
    let loaded = 0;
    const hooks = registerHooks({load(url, context, nextLoad) {
      if (url !== target) return nextLoad(url, context);
      const source = readFileSync(product, 'utf8');
      assert.ok(source.includes(from), 'mutation anchor exists'); loaded++;
      // Export mutated browser bytes from the hook; never write a mutant into the product tree.
      return {format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(source.replace(from, to))};
    }});
    let source;
    try { source = (await import(target)).default; } finally { hooks.deregister(); }
    await assert.rejects(checkFixedList(file.endsWith('.css') ? {cssSource: source} : {moduleSource: source}),
      error => error instanceof assert.AssertionError && failure.test(error.message));
    assert.equal(loaded, 1, 'one in-memory mutation via registerHooks');
  });
}
