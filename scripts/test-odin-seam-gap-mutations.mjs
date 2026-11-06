// G8L-211：把修正逐行還原，真瀏覽器像素判定要紅。變異只在記憶體內，不寫進產品檔。
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, assertNoGap, launch, logGlassDarkened, productSource, sweep } from './lib/odin-seam-gap-browser.mjs';

const MUTANTS = [
  { name: 'wall-cap-removed', metric: 'sliver', from: '    capWall(field, out, makeCanvas);', to: '' },
  { name: 'contour-zone-removed', metric: 'sliver', from: '    g.drawImage(zone, 0, 0, W, H);', to: '' },
  { name: 'edge-rim-removed', metric: 'edge', from: '    trace(shards.filter((s) => !s.rev)); g.stroke();', to: '' },
  { name: 'cap-self-stack-removed', metric: 'sliver', from: "    g.drawImage(full, 0, 0); // 三角形交點的光柵覆蓋率不滿，自疊一次補實", to: '' },
  { name: 'wall-outer-ring-removed', metric: 'strip', from: 'for (let i = 0; i < gw * gh; i++)\n      if (SIDE[i]) { wa[i * 4] = 21;', to: 'for (let i = 0; i < gw * gh; i++)\n      if (SIDE[i] && i >= gw && i < gw * (gh - 1) && i % gw && (i + 1) % gw) { wa[i * 4] = 21;' },
  { name: 'map-front-ahead-of-log', metric: 'glass', from: 'return ((shardTime(t) - st.t0 - 80) / 1000) * f.speed + 1;', to: 'return ((shardTime(t) - st.t0) / 1000) * f.speed;' },
];

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const source = productSource().replaceAll('\r\n', '\n');
const viewport = VIEWPORTS.find(v => v.name === 'iphone-user-shot');

test('unmutated product passes the same check', { timeout: 60000 }, async () => {
  assertNoGap(await sweep(browser, viewport, { code: source }));
});

for (const mutant of MUTANTS) {
  test(`${mutant.name} is killed by ${mutant.metric}`, { timeout: 60000 }, async () => {
    assert.equal(source.split(mutant.from).length - 1, 1, 'mutation anchor drift: ' + mutant.name);
    const rows = await sweep(browser, viewport, { code: source.replace(mutant.from, () => mutant.to) });
    assert.throws(() => assertNoGap(rows), err => err.code === 'ERR_ASSERTION' && err.message.includes(`${mutant.metric} `), `${mutant.name} survived`);
    console.log(`KILLED ${mutant.name}`);
  });
}

test('cap-triangle-clip-removed is killed by the LOG glass check', { timeout: 60000 }, async () => {
  const from = "    trace(revShards); g.fill();";
  assert.equal(source.split(from).length - 1, 1, 'mutation anchor drift: cap-triangle-clip-removed');
  assert.equal((await logGlassDarkened(browser, viewport, { code: source })).darkened, 0, 'unmutated glass must stay clean');
  const stats = await logGlassDarkened(browser, viewport, { code: source.replace(from, () => '') });
  assert.ok(stats.darkened > 1000, 'cap-triangle-clip-removed survived: ' + JSON.stringify(stats));
  console.log('KILLED cap-triangle-clip-removed');
});
