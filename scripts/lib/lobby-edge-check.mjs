// G8L-211 P1-G assertions over lobby-edge-measure.mjs (shared by test-lobby-edge-browser.mjs and the mutation test).
// Sources, independent of the implementation: DESIGN 6.1/6.3/6.4 (E:/codex-task-data/g211-lobby-design/DESIGN.md) and
// DECISIONS 2026-10-29 16:57 ("上下列都可以很貼邊緣"): page edge 2px, card gap 4px, card radius 8px, last card sits right above the bar.
import assert from 'node:assert/strict';
import {measureEdges, VIEWPORTS} from './lobby-edge-measure.mjs';

// Desktop baseline measured on origin/feat/G8L-211-lobby-p1-c (34b5f23ed) with the same fixture: nothing may move on a desktop.
const DESKTOP_BEFORE = {left: [240], right: [240], hunt: [240]};
// 12/24 (user-approved glass-equip.png / bag-page.png): 裝備 and 道具 are one floating plate, 8px from the phone's edge, radius 28, at most 480px wide.
const PLATE = new Set(['equipment', 'inventory']);
const radiusOf = id => ({hunt: 18, quests: 28, equipment: 28, inventory: 28, mapInfo: 28, rankings: 28, mail: 28})[id];
const channels = css => css.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);

// `only` narrows the run to named viewports (the mutation test needs just the viewport its mutant lives in).
export async function runEdgeChecks({transform, shotDir = null, only = null} = {}) {
  const results = await measureEdges({transform, shotDir, viewports: only ? VIEWPORTS.filter(v => only.includes(v.name)) : VIEWPORTS});
  for (const {vp, html, rows, pets} of results) {
    const label = id => `${vp.name} ${id}: `;
    // html background is what iOS 26 Safari samples for the status bar: dark, and not the old green.
    const [r, g, b] = channels(html);
    assert.ok(Math.max(r, g, b) <= 64, `${vp.name}: html background is dark (${html})`);
    assert.ok(!(g > r && g > b), `${vp.name}: html background is not green (${html})`);
    assert.ok(Object.keys(rows).length >= 7, `${vp.name}: all seven function pages were measured`);
    for (const [id, m] of Object.entries(rows)) {
      if (vp.mobile) {
        if (PLATE.has(id)) assert.ok(m.left === m.right && (m.left === 8 || vp.width - m.left * 2 === 480), label(id) + `plate is 8px from the edge or 480px wide and centred (left ${m.left}, right ${m.right})`);
        else assert.ok(m.left <= 2.5 && m.right <= 2.5, label(id) + `page edge is 2px (left ${m.left}, right ${m.right})`);
        assert.ok(m.gaps.every(gap => gap <= 4.5), label(id) + `card gap is 4px (${m.gaps})`);
        assert.ok(m.radii.every(rad => radiusOf(id) ? rad === radiusOf(id) : rad <= 8), label(id) + `card radius is 8px, 18px on the hunt page, 28px on the world-tree home, the two gear plates and the three glass pages (${m.radii})`); // 12/24: the hunt windows take the sign-in glass, radius 18; the R112 home cards are 28
        assert.ok(m.tailHit, label(id) + `the last card is not covered by the bottom bar (hit ${m.hitBy} at ${m.probe}, card bottom ${m.lastBottom}, bar top ${m.barTop})`);
        // Pages that scroll end with the last card just above the bar: bar border + card gap (R5: reserve 60+5+8 vs a 67px bar = 6px, +0.5 sub-pixel), not the old 96px reserve.
        if (PLATE.has(id)) { const gap = m.bottomGap - m.chatLane; assert.ok(gap >= 5.5 && gap <= 6.5, label(id) + `the plate ends right above the bar and the chat key (gap ${gap})`); }
        { const gap = m.pagePad - (m.innerHeight - m.barTop) - m.chatLane; assert.ok(gap >= 5.5 && gap <= 6.5, label(id) + `the page leaves the bar and the row of the chat key, no more (gap ${gap})`); }
        if (m.scrollable) { const gap = m.bottomGap - m.chatLane; assert.ok(gap >= 5.5 && gap <= 6.5, label(id) + `last card ends right above the row of the chat key and the wallet strip (gap ${gap})`); }
      } else {
        const want = id === 'hunt' ? DESKTOP_BEFORE.hunt : DESKTOP_BEFORE.left;
        assert.ok(PLATE.has(id) ? m.left === m.right && vp.width - m.left * 2 === 480 : want.includes(m.left) && want.includes(m.right), label(id) + `desktop side margins unchanged (${m.left}/${m.right})`);
        assert.ok(m.gaps.every(gap => gap === 8), label(id) + `desktop card gap stays 8px (${m.gaps})`);
        assert.ok(m.radii.every(rad => radiusOf(id) ? rad === radiusOf(id) : rad === 10 || rad === 12), label(id) + `desktop card radius unchanged (${m.radii})`);
      }
    }
    // The pet rules are <=650px (styles.css); there the pet floor and bubble are lifted by the bottom bar height plus the 4px card gap.
    if (vp.mobile && vp.width <= 650) {
      for (const [what, reserve] of [['floor', pets.layerReserve], ['bubble', pets.bubbleReserve]]) {
        assert.ok(reserve - pets.barH >= 0 && reserve - pets.barH <= 6, `${vp.name}: pet ${what} is lifted by the bar height (${reserve} vs bar ${pets.barH})`);
      }
    }
  }
}
