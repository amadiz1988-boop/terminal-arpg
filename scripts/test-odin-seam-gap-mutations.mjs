// G8L-211：把修正逐行還原，真瀏覽器像素判定要紅。變異只在記憶體內，不寫進產品檔。
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, assertNoGap, capWallWithoutCanvas, eyeScripts, frameCounts, glowSource, indexSource, launch, logGlassDarkened, productSource, seamSource, sweep } from './lib/odin-seam-gap-browser.mjs';

const ZONE_LOOP = '    for (let i = 0; i < gw * gh; i++)\n';
const ZONE_IF = "      if (DF[i] > -2 * q) { img.data[i * 4] = 21;";
const RIM = '    trace(shards.filter((s) => !s.rev)); g.stroke();';

// file 省略＝odin-eye.js；on 省略＝iphone-user-shot；metric 省略＝任何判定紅都算殺（壞到開不了眼時紅的是樣本檢查）。
const MUTANTS = [
  { name: 'wall-cap-call-removed', metric: 'sliver', from: '    root.roOdinEyeSeam?.capWall(field, out, makeCanvas); // 牆面封邊在 odin-eye-seam.js', to: '' },
  { name: 'contour-zone-removed', file: 'seam', metric: 'sliver', from: '    g.drawImage(zone, 0, 0, W, H);', to: '' },
  { name: 'edge-rim-removed', file: 'seam', on: 'iphone-390', metric: 'edge', from: RIM, to: '' },
  { name: 'cap-self-stack-removed', file: 'seam', metric: 'sliver', from: '    g.drawImage(full, 0, 0); // 三角形交點的光柵覆蓋率不滿，自疊一次補實', to: '' },
  { name: 'wall-outer-ring-removed', on: 'desktop-1280', metric: 'strip', from: 'for (let i = 0; i < gw * gh; i++) if (SIDE[i]) { wa[i * 4] = 21;', to: 'for (let i = 0; i < gw * gh; i++) if (SIDE[i] && i >= gw && i < gw * (gh - 1) && i % gw && (i + 1) % gw) { wa[i * 4] = 21;' },
  { name: 'map-not-behind-the-front', metric: 'the wall', from: '      if (st.rbl && st.damage) takeMask(st.rbl);', to: '' },
  { name: 'map-first-frame-unmasked', metric: 'glass', from: ' takeMask(c); // 第一次露出、藏過再露出', to: '' },
  // capWall 的每個判斷／比較：刪行＋改條件
  // 不列 DF[i] > 0（拿掉 2q 重疊）：實測地圖成分只升 ≤4/255，低於 MAP_SHARE，判定抓不到；REPORT 列為存活。
  { name: 'zone-loop-line-removed', file: 'seam', throws: /ReferenceError: i is not defined/, from: ZONE_LOOP, to: '' }, // 12/02 起閒置時先算好（warm）：壞掉的程式直接丟錯
  { name: 'zone-loop-stops-at-first-row', file: 'seam', metric: 'sliver', from: ZONE_LOOP, to: '    for (let i = 0; i < gw; i++)\n' },
  { name: 'zone-if-line-removed', file: 'seam', metric: 'the wall', from: ZONE_IF, to: '      { img.data[i * 4] = 21;' },
  { name: 'zone-if-inverted', file: 'seam', from: ZONE_IF, to: '      if (DF[i] < -2 * q) { img.data[i * 4] = 21;' },
  { name: 'zone-if-threshold-sign', file: 'seam', metric: 'sliver', from: ZONE_IF, to: '      if (DF[i] > 2 * q) { img.data[i * 4] = 21;' },
  { name: 'rim-filter-removed', file: 'seam', metric: 'islands', from: RIM, to: '    trace(shards); g.stroke();' },
  { name: 'rim-filter-inverted', file: 'seam', metric: 'islands', from: RIM, to: '    trace(shards.filter((s) => s.rev)); g.stroke();' },
];

// 沒畫布的防呆，紅點在 capWallWithoutCanvas（不需瀏覽器）。
const GUARD = '    if (!zg || !g) return;\n';
const GUARD_MUTANTS = [
  { name: 'canvas-guard-line-removed', to: '' },
  { name: 'canvas-guard-only-zone', to: '    if (!zg) return;\n' },
  { name: 'canvas-guard-only-full', to: '    if (!g) return;\n' },
  { name: 'canvas-guard-and', to: '    if (!zg && !g) return;\n' },
];

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const source = productSource().replaceAll('\r\n', '\n');
const seam = seamSource().replaceAll('\r\n', '\n');
const viewport = VIEWPORTS.find(v => v.name === 'iphone-user-shot');

test('unmutated product passes the same check', { timeout: 60000 }, async () => {
  assertNoGap(await sweep(browser, viewport, { code: source, seam }));
});

// 每幀成本（test-odin-seam-gap.mjs「per-frame…」）：發光小圖不沿用、整張每幀重做，都要紅。
test('rune sprites made without the per-frame budget are seen by the frame counts', { timeout: 60000 }, async () => {
  const glow = glowSource().replaceAll('\r\n', '\n'), from = '          if (budget <= 0) return false;\n', keep = '        if (s === undefined && budget <= 0 && ';
  for (const anchor of [from, keep]) assert.equal(glow.split(anchor).length, 2, 'mutation anchor drift: ' + anchor);
  const good = await frameCounts(browser, viewport), bad = await frameCounts(browser, viewport, { glow: glow.replace(from, '').replace(keep, '        if (false && ') });
  assert.ok(good.runeSpriteMax <= good.runeBudget && bad.runeSpriteMax > bad.runeBudget, JSON.stringify({ good: good.runeSpriteMax, bad: bad.runeSpriteMax }));
});

for (const mutant of MUTANTS) {
  const killedBy = mutant.metric ?? 'any check';
  test(`${mutant.name} is killed by ${killedBy}`, { timeout: 60000 }, async () => {
    const text = mutant.file === 'seam' ? seam : source;
    assert.equal(text.split(mutant.from).length - 1, 1, 'mutation anchor drift: ' + mutant.name);
    const mutated = text.replace(mutant.from, () => mutant.to);
    const run = () => sweep(browser, VIEWPORTS.find(v => v.name === (mutant.on ?? viewport.name)), mutant.file === 'seam' ? { code: source, seam: mutated } : { code: mutated, seam });
    if (mutant.throws) { await assert.rejects(run, mutant.throws); console.log(`KILLED ${mutant.name}`); return; }
    const rows = await run();
    assert.throws(() => assertNoGap(rows), err => err.code === 'ERR_ASSERTION' && (!mutant.metric || err.message.includes(`${mutant.metric} `)), `${mutant.name} survived`);
    console.log(`KILLED ${mutant.name}`);
  });
}

test('cap-triangle-clip-removed is killed by the LOG glass check', { timeout: 60000 }, async () => {
  const from = '    trace(revShards); g.fill();';
  assert.equal(seam.split(from).length - 1, 1, 'mutation anchor drift: cap-triangle-clip-removed');
  assert.equal((await logGlassDarkened(browser, viewport, { code: source, seam })).darkened, 0, 'unmutated glass must stay clean');
  const stats = await logGlassDarkened(browser, viewport, { code: source, seam: seam.replace(from, () => '') });
  assert.ok(stats.darkened > 1000, 'cap-triangle-clip-removed survived: ' + JSON.stringify(stats));
  console.log('KILLED cap-triangle-clip-removed');
});

for (const mutant of GUARD_MUTANTS) {
  test(`${mutant.name} is killed by the no-canvas check`, () => {
    assert.equal(seam.split(GUARD).length - 1, 1, 'mutation anchor drift: ' + mutant.name);
    assert.ok(capWallWithoutCanvas(seam).every(row => row.wallTex === 'original' && !row.error), 'unmutated guard must pass');
    const rows = capWallWithoutCanvas(seam.replace(GUARD, () => mutant.to));
    assert.ok(rows.some(row => row.wallTex !== 'original' || row.error), `${mutant.name} survived`);
    console.log(`KILLED ${mutant.name}`);
  });
}

test('seam-script-tag-removed: index.html without the tag ships no wall cap', { timeout: 60000 }, async () => {
  const tag = '<script src="/odin-eye-seam.js" defer></script>';
  const index = indexSource();
  assert.equal(index.split(tag).length - 1, 1, 'mutation anchor drift: seam-script-tag-removed');
  assert.ok(eyeScripts(index).includes('odin-eye-seam.js'), 'index.html must load the seam file');
  const rows = await sweep(browser, viewport, { code: source, seam, scripts: eyeScripts(index.replace(tag, '')) });
  assert.throws(() => assertNoGap(rows), err => err.code === 'ERR_ASSERTION' && err.message.includes('sliver '), 'seam-script-tag-removed survived');
  console.log('KILLED seam-script-tag-removed');
});
