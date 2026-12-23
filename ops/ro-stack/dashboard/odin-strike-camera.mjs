// G8L-211 諸神黃昏斷界：出招時狩獵沉浸的鏡頭怎麼停、演完怎麼接回（只有邏輯，node 可測；odin-hunt-stage.mjs 用它把導演包一層）。
// 導演（odin-hunt-director.mjs）的每個判斷與滑軌都吃同一個時鐘（tick），所以不改導演、只改「它看到的時間」：
//   手指按下：它的鐘在 stopMs 內慢到停＝鏡頭照自己的滑軌減速停住，不換鏡；
//   停著：角度與距離不變，只跟著主角平移（同 Legacy 自己的鏡頭，Renderer/Camera.js:504 每毫秒追 0.6%），所以劃再久主角也不會走出畫面；
//   整招演完：鐘在 goMs 內走回正常＝從同一鏡、同一個地方繼續滑，停著時跟主角走的那一段慢慢還給滑軌。
// 借鏡：Legacy 的鏡頭也只吃 tick（Camera.js:503 update(tick)）。沒出招時 tick 原樣傳過去，和沒包一樣。
export const REEL = Object.freeze({ stopMs: 450, goMs: 1400, follow: 0.006 });
const smooth = x => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
const moved = (view, off) => ({ ...view, eye: view.eye.map((v, i) => v + off[i]), aim: view.aim.map((v, i) => v + off[i]) });

// hero()：主角的世界座標（Legacy Entity.position）或 null
export function createReel({ hero = () => null, now = () => performance.now() } = {}) {
  let director = null, ready = false, skip = false;
  let still = false, since = -Infinity; // 正在停（或停著）；從什麼時候開始變速
  let behind = 0, last = null; // 導演的鐘比真的慢了幾毫秒；上一幀的 tick
  let held = null, base = null, off = [0, 0, 0], keep = off; // 停住那一幀的節目與主角位置；畫面現在平移了多少；上次變速那一刻平移了多少
  const pace = () => { const k = smooth((now() - since) / (still ? REEL.stopMs : REEL.goMs)); return still ? 1 - k : k; };
  const at = tick => tick - behind;
  const drop = () => { held = null; off = keep = [0, 0, 0]; }; // 世界自己的切（換圖、手指轉鏡頭、開關沉浸）：從新的地方算
  function frame(tick) {
    const dt = last === null ? 0 : tick - last, k = pace();
    last = tick; behind += dt * (1 - k);
    if (ready) director.fold(at(tick)); // 正在分格：合回一格（odin-hunt-comic.mjs end 只認第一次）
    const h = still ? hero() : null;
    if (still && k === 0 && held) {
      if (h) { base ??= [h[0], h[1], h[2]]; off = off.map((v, i) => v + (h[i] - base[i] + keep[i] - v) * Math.min(1, dt * REEL.follow)); } // base ??=：減速那 0.45 秒剛好卡掉、一格都沒畫到
      return { ...held, main: moved(held.main, off), pip: null, comic: null, cut: false };
    }
    held = director.frame(at(tick));
    if (still) { keep = off; base = h && [h[0], h[1], h[2]]; } else if (off.some(Boolean)) off = keep.map(v => v * (1 - k));
    return held && off.some(Boolean) ? { ...held, main: moved(held.main, off) } : held;
  }
  let closing = () => false; // 斷界的圈正在縮（到判定窗結束）
  return {
    closes(fn) { closing = fn; }, steady: () => (still ? 'held' : closing()), // 導演在這段時間不換鏡（odin-hunt-director.mjs calm）。'held'＝手指已經按下（鏡頭正在停）或正按著玩：連看不到主角也不換
    // 同一組方法，時間換成導演自己的
    wrap(inner) {
      director = inner;
      return { ...inner, frame,
        set(on, tick) { drop(); inner.set(on, at(tick)); },
        map(tick, teleport) { drop(); inner.map(at(tick), teleport); },
        hold(tick) { drop(); inner.hold(at(tick)); },
        fold: tick => inner.fold(at(tick)),
        event: (event, tick) => inner.event(event, at(tick)),
        diagnostics: tick => inner.diagnostics(tick === undefined ? undefined : at(tick)) };
    },
    ready(on) { ready = Boolean(on); }, // 可以斬了：不離場、不分格
    stop() { if (!still) { still = true; since = now(); base = null; keep = off; } }, // 手指按下
    go() { if (still) { still = false; since = now(); keep = off; } }, // 可以走了
    froze() { skip = true; }, // 定格過：回來的第一幀間隔有好幾秒，不是卡頓
    skipped() { const was = skip; skip = false; return was; },
    busy: () => ready || still, directing: () => director?.on() === true,
    away() { const d = director?.on() ? director.diagnostics() : null; return Boolean(d && (d.departing || d.comic !== null || d.shot === 'N6')); }, // 主畫面現在不是主角那一幕：離場空拍、漫畫分格、怪物的視角（最長 2.4 秒、時間到一定切：圈先收起來，才不會縮到一半被切掉）
    state: () => ({ pace: pace(), still, ready, behind }),
  };
}
