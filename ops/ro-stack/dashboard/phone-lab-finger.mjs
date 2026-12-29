// G8L-294 免登入測試頁 ?ab=finger：大招「神王天威指滅」的影片在手機上播得順不順。和別項不同，這裡照真的時間播，量的是「畫面有沒有準時換」：影片蓋在畫布上時，成本在瀏覽器自己合成畫面，連畫的量法看不到。
// 三種輪流：game 平常打怪（30 隻）、tex 整段把影片當貼圖畫、mix 14.8 秒前蓋在畫布上（遊戲停畫）、之後換成貼圖。順序頭尾對稱，手機慢慢變熱時三種分到的一樣。
import { createFilm } from './odin-finger-film.mjs';
export const CUT = 14.8, FROM = 22 / 30, END = 21.4, ORDER = Object.freeze(['game', 'tex', 'mix', 'mix', 'tex', 'game']);
const round = (v, k = 10) => Math.round(v * k) / k, mean = list => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
// 一段：每格隔多久、主程式忙多久 → 一秒幾格、多少比例的格子慢了（超過 25 毫秒＝至少漏一格）、最久那格、主程式平均
export const sum = rows => ({ fps: round(1000 / mean(rows.map(r => r.gap))), late: round(100 * rows.filter(r => r.gap > 25).length / Math.max(1, rows.length)), worst: Math.round(Math.max(0, ...rows.map(r => r.gap))), main: round(mean(rows.map(r => r.main))) });
export const NAMES = Object.freeze({ game: '平常打怪', tex: '影片當貼圖', over: '影片蓋上去', after: '換成貼圖以後' });
export function say(r) {
  const cut = r.cut, worst = Math.max(...cut.map(c => c.gap)), lag = Math.max(...cut.map(c => Math.abs(c.lag)));
  return `影片當貼圖：一秒 ${r.rows.tex.fps} 格、慢掉 ${r.rows.tex.late}%；影片蓋上去：${r.rows.over.fps} 格、慢掉 ${r.rows.over.late}%；平常打怪：${r.rows.game.fps} 格、慢掉 ${r.rows.game.late}%。切換那一下最久 ${worst} 毫秒、差 ${lag} 格${!r.crack ? '' : r.crack.off ? `。玻璃裂痕：一格多 ${(r.crack.on - r.crack.off).toFixed(2)} 毫秒` : '。玻璃裂痕這次沒量到'}`;
}
export const line = (r, version, px) => [`F1`, version, px, ...Object.entries(r.rows).map(([k, x]) => `${k}:${x.fps}/${x.late}/${x.worst}/${x.main}`), `cut:${r.cut.map(c => `${c.gap}/${c.lag}`).join(';')}`, `burst:${r.burst.map(x => round(x)).join('/')}`, `drop:${r.drop.join('/')}`, `off:${r.off}`, `load:${r.load}`, ...(r.crack ? [`crack:${r.crack.off}/${r.crack.on}/${r.crack.plan}`] : [])].join('|');

// 擋風玻璃裂痕（odin-glass-crack.mjs）：晴天打怪、裂滿維持著，開／關各四次一口氣連畫，頭尾對稱。每次從同一串亂數開始（even）。圖沒上架＝off 是 0，別的數字照樣算數
export const CRACKS = Object.freeze([false, true, true, false, false, true, true, false]);
const middle = list => { const s = list.toSorted((a, b) => a - b), n = s.length >> 1; return s.length % 2 ? s[n] : (s[n - 1] + s[n]) / 2; };
export async function runCrack({ glass, even, burst, steps, tell }) {
  const got = [[], []], missed = { off: 0, on: 0, plan: 'none' }, { crack } = glass; let plan = null;
  try {
    for (const [i, on] of CRACKS.entries()) {
      tell(`再量玻璃裂痕 ${i + 1}／${CRACKS.length}，手先不要碰`); crack.stop();
      if (on) { crack.start('tall', 0); for (let n = 0; n < 240 && !crack.diagnostics().ready && crack.diagnostics().set; n++) await steps(5); if (!crack.diagnostics().ready) return missed; crack.shock(); crack.shock(); }
      await even(); got[+on].push(...await burst()); if (crack.diagnostics().live !== on) return missed; if (!on) plan ??= glass.diagnostics().plan ?? 'old';
    }
    return { off: round(middle(got[0]), 100), on: round(middle(got[1]), 100), plan };
  } finally { crack.stop(); }
}

// kit：phone-lab.mjs 給的 { L 原廠物件, gl, step, beat, now, burst, tell(字), hide(收起面板), quiet(怪停手) }
export async function runFinger(kit) {
  const { L, gl, step, beat, now, tell } = kit, { Renderer, MapRenderer, PostProcess } = L, film = createFilm({ gl, canvas: Renderer.canvas }), from = now();
  const at = Renderer.renderCallbacks.indexOf(MapRenderer.onRender), scene = Renderer.renderCallbacks[at]; let paint = null, live = false, again = false; if (at < 0) throw Error('換不掉遊戲的畫面');
  const own = (_, g) => { if (!live) return; PostProcess.prepare(g); film.upload(again); film.draw(); PostProcess.render(g); };
  const swap = on => { const i = Renderer.renderCallbacks.indexOf(on ? scene : own); if (i >= 0) Renderer.renderCallbacks[i] = on ? own : scene; paint = on; };
  try {
    tell('下載影片（約 9 MB）'); film.warm(); film.load(); while (!film.ready) { const d = film.diagnostics(); if (d.state === 'failed') throw Error(`手機不肯播影片（${d.why}）：請先關掉低耗電模式`); if (now() - from > 90000) throw Error('影片一分半還沒載完'); await beat(); }
    const load = Math.round(now() - from), got = { game: [], tex: [], over: [], after: [] }, cut = [], off = []; let last;
    const frame = async (rows, ctl) => { await beat(); if (document.hidden) throw Error('中途切走了，請再按一次'); const a = now(); ctl?.(); step(); const row = { gap: a - last, main: now() - a }; last = a; rows?.push(row); return row; };
    async function play(mode, a = FROM, b = END, keep = true) {
      swap(true); film.rest(); const seen = film.diagnostics().frames.reduce((x, y) => x + y, 0); live = mode === 'tex'; const t0 = now() - a * 1000, q = () => (now() - t0) / 1000; let phase = mode === 'tex' ? 'tex' : 'over', turn = null; last = now();
      while (q() < b) {
        const row = await frame(null, () => { const s = q(); film.sync(s); if (phase === 'over') film.over(true); if (phase === 'over' && s >= CUT) { phase = 'both'; live = true; turn = { rows: 0, gap: 0, dom: film.at, lag: 0 }; } });
        if (q() > a + 1) { if (keep) got[phase === 'tex' ? 'tex' : phase === 'over' ? 'over' : 'after'].push(row); if (film.at !== null) off.push(Math.abs(q() - film.at)); } // 開頭一秒不算：影片剛起步
        if (turn && turn.rows < 12) { turn.rows++; turn.gap = Math.max(turn.gap, row.gap); if (turn.rows === 3) { turn.lag = Math.round((film.at - turn.dom) * 30 - 3 / 2); film.over(false); phase = 'after'; } if (turn.rows === 12 && keep) cut.push({ gap: Math.round(turn.gap), lag: turn.lag }); } // 畫布先畫好兩格、再把上面那片收掉：不會露出空的一格
      }
      const moved = film.diagnostics().frames.reduce((x, y) => x + y, 0) - seen; film.rest(); swap(false); live = false; if (moved < (q() - a) * 15) throw Error('影片沒有在走，這次不算'); // 一秒應該有 30 格
    }
    for (const [i, mode] of ORDER.entries()) {
      tell(`量測中 ${i + 1}／${ORDER.length}，手先不要碰`); if (mode === 'game') { kit.quiet(false); last = now(); const end = now() + 8000; for (let n = 0; now() < end; n++) await frame(n > 60 ? got.game : null); continue; }
      kit.quiet(true); await beat(); kit.hide(true); try { await play(mode); } finally { kit.hide(false); }
    }
    tell('再量一下一口氣連畫'); kit.quiet(false); const plain = Math.min(...await kit.burst()); kit.quiet(true); swap(true); live = true; film.sync(10); for (let i = 0; i < 90; i++) { await beat(); film.sync(10 + i / 60); step(); } film.pause(); let n = 0; const every = () => { again = n++ % 2 === 0; }; const heavy = Math.min(...await kit.burst(every)); again = live = false; film.rest(); swap(false);
    const d = film.diagnostics();
    return { rows: Object.fromEntries(Object.entries(got).map(([k, v]) => [k, sum(v)])), cut, burst: [plain, heavy], drop: d.dropped, off: round(off.toSorted((a, b) => a - b)[Math.floor(off.length * 0.95)] ?? 0, 100), load, replay: async () => { kit.quiet(true); kit.hide(true); try { for (let i = 0; i < 3; i++) await play('mix', CUT - 1.5, CUT + 1.2, false); } finally { kit.hide(false); kit.quiet(false); } } };
  } catch (error) { film.stop(); throw error; } finally { if (paint) swap(false); kit.quiet(false); }
}

// ?ab=fingershow：不登入，單獨看一遍遊戲版的指滅（真的舞台、真的斷界接線，只有傷害是假的）。kit：{ stage, sound 已解鎖的 AudioContext, ids 場上的怪, local 餵事件, beat, now, tell, hide }
export async function runShow({ stage, sound, ids, local, beat, now, tell, hide }) {
  const [{ installStageStrike }, { STRIKE_ART }] = await Promise.all([import('./odin-strike-stage.mjs'), import('./odin-strike-nebulae.mjs')]);
  const strike = stage.strike(parts => installStageStrike(parts, { ...STRIKE_ART, finger: true, audioContext: () => sound, style: () => ({ gesture: 'tap' }), onNumber(q) { if (q.last && q.dead) local({ e: 'out', id: q.id, why: 1 }); }, onPlay(fell = []) { for (const id of fell) local({ e: 'out', id, why: 1 }); },
    onHit() { const mobs = ids().map((id, m) => ({ id, dead: true, hits: Array.from({ length: 10 }, (_, i) => ({ dmg: 6000 + (m * 791 + i * 313) % 3000, crit: (m * 13 + i * 7) % 10 < 3 })) })); return { mobs, total: mobs.reduce((s, m) => s + m.hits.reduce((a, h) => a + h.dmg, 0), 0) }; } }));
  tell('準備大招（影片約 9 MB）'); strike.charge(1); const from = now(), d = () => strike.diagnostics();
  while (!d().armed || d().finger.film?.state !== 'ready' || !d().finger.sound) { if (d().finger.film?.state === 'failed') throw Error(`手機不肯播影片（${d().finger.film.why}）：請先關掉低耗電模式`); if (now() - from > 90000) throw Error('一分半還沒備好'); await beat(); }
  const b = stage.canvas.getBoundingClientRect(), spots = [[0.3, 0.38], [0.5, 0.6], [0.72, 0.45]].map(([x, y]) => [x * b.width, y * b.height]); hide(true);
  try { strike.land({ grade: 'perfect', dt: 0, cuts: [spots.map(([x, y], i) => ({ x: b.left + x, y: b.top + y, t: i * 100 }))], lay: { kind: 'tap', spots, reach: 40 } }); if (!d().finger.on) throw Error('沒有演成指滅（手機要直的拿）'); while (d().mode === 'run') await beat(); } finally { strike.charge(0); hide(false); }
}
