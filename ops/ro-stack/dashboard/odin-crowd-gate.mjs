// G8L-211 畫面人數天花板（g211-fps-actors；使用者 12/24：「要設計畫面的承受上限，超過了就從邊緣去刪減」「轉鏡頭需要的範圍要留」「最簡單有效的一版，不要無限擴張」）。
// 擋在事件進場這一關，寫法同天翼 NPC 的排隊（odin-tw-chatter.mjs createTwGate）：伺服器送來的每個人、怪都記在名單上，放進 Legacy 的有硬上限，離主角近的先、一格只放幾個。
//   還沒放進來的：不載圖、不佔貼圖、不花每格時間；位置、外觀、狀態照樣跟著事件更新，輪到時照最新的樣子進來。主角打他、他打主角，當下就放進來。
//   以主角為中心往四面八方算，不看鏡頭朝哪：轉鏡頭看到的本來就在裡面，不用補載。太遠的讓位時走原廠「離開視野」那條路（Entity.js remove OUTOFSIGHT），只是淡得快一點（fadeMs）。
//   人數沒超過上限時，每個事件當下原封不動交出去，和沒有這一層一模一樣；有人在等的時候，外圈的先收掉影子與等級光環（先簡化，再不畫）。
// 傷害、神力、斷界都以伺服器為準，這裡只管畫面。
// 原廠對照：官方客戶端沒有人數上限（只有城裡 Ctrl＋End 把別人變半透明，方便點 NPC）；Legacy 的省電模式照離主角幾格整隻跳過（EntityManager.js:352 getCulling、:407 cull），圖照載；rAthena 只有視野格數（conf/battle/client.conf area_size）。
//   做法參考 Guild Wars 2（2013「The End of Culling」）：伺服器照樣通知每一個人，由客戶端決定幾個畫完整、幾個畫簡化、其餘不畫。
// 上限怎麼來的（從手機毫秒倒推）：本機 WebKit 量，一個玩家每格 0.045～0.052 毫秒、一隻怪或 NPC 0.009（bench/count.mjs，12/24，人物疊圖不碰畫布之後）；手機約是本機的 2.8 倍（g211-fps-main 12/24 同一場景兩邊都量），
//   所以手機上一個玩家約 0.13、一隻怪約 0.03。一格 16.7 毫秒，主程式最多用一半＝8.3；沒有人時 1.9，地圖擺的 28 個 NPC 0.7，剩 5.7 ÷ 0.13 ＝ 43 → 玩家 40。加滿到 100 個（再 32 隻怪）約 8.8，剛好在一半附近。
//   平衡器降級＝手機已經撐不住，玩家跟著降到 30、20、15。
export const CROWD = Object.freeze({
  most: Object.freeze([100, 100, 100, 80, 60]), // 放進來的總數（人、怪、寵物、NPC 合計）；欄＝畫質平衡器第 0～4 級。鏡頭裡通常只看得到其中五到六成，等於最多畫 60 個上下
  people: Object.freeze([40, 40, 30, 20, 15]), // 其中玩家最多幾個，見上面那段
  full: 0.6, // 有人在等的時候，近的這幾成照舊，外圈的收掉影子與光環
  each: 1, // 排隊的一格放幾個：建一個玩家、要他身上十來個圖檔，本機手機引擎平均 4.6 毫秒，兩個擠在同一格就看得出頓
  everyMs: 100, swaps: 4, gap: 4, // 每 0.1 秒比一次遠近，一次最多換 4 個；要近 4 格以上才換，站在邊上的不會來回跳
  fadeMs: 250, // 讓位的人幾毫秒淡掉。原廠是一秒，淡出每格透明度都在變、每格都要重疊一次：200 人的人潮裡一半以上的疊圖花在這裡
  kin: 7, // 同公會的當作近 7 格
  hotMs: 5000, calmMs: 5000, // hotMs：和主角交過手的幾秒內一定在；calmMs：沒人在等了幾秒後，外圈的影子才全部還原
  strikeMs: 12000, // 斷界打到的怪這麼久內一定在（出招到最後一批倒下最久 8.35＋1 秒，Native odin_strike.cpp）：不然打死了看不到牠倒下
});
const NONE = Object.freeze([]), DIR = [3, 4, 5, 2, null, 6, 1, 0, 7]; // 走的方向 → 面向（rAthena path.hpp：0 北、逆時針）

// self()：主角的編號；hero()：主角在哪 [x, y]；level()：平衡器第幾級；elite(職業編號)：是不是王；guild()：主角的公會；plain(編號, 開關)：外圈的收掉／還回影子與光環；now()：毫秒
export function createCrowdGate({ self, hero, level = () => 0, elite = () => false, guild = () => null, plain = () => {}, now = () => performance.now() }) {
  const known = new Map(), dim = new Set(), size = { all: 0, pc: 0 }; // known：編號 → { is：進場事件（跟著更新）, more：進場之後還要補的, shown, hot, since, d }；dim：影子收掉的；size：放進來幾個
  let queue = [], waiting = 0, crush = false, looked = -Infinity, calm = 0; // queue：等的人，近的在前；waiting：幾個在等；crush：正在補的這一批會超過上限（expect）
  const isPc = r => r.is.kd === 'pc';
  const cap = () => { const k = Math.min(CROWD.most.length - 1, level()); return { all: CROWD.most[k], pc: CROWD.people[k] }; };
  const fits = r => { const c = cap(); return size.all < c.all && (!isPc(r) || size.pc < c.pc); };
  const count = (r, n) => { size.all += n; if (isPc(r)) size.pc += n; };
  const must = (r, t) => r.is.kd === 'npc' || r.hot > t || (r.is.kd === 'mob' && elite(r.is.cls)); // 永遠畫：NPC（地圖擺的，有限）、交手中的、王。隊友、好友：進場事件裡沒有這兩欄，只認得出同公會，人可能很多，當作近幾格就好
  // 走到哪了（只用來比遠近；進場時走到一半的交給 Legacy 自己追）
  function settle(r, t) {
    const { x, y, w, spd } = r.is; if (!w) return; const dx = w.tx - x, dy = w.ty - y; if (t - r.since < Math.max(Math.abs(dx), Math.abs(dy)) * (spd || 150) * 1.5) return;
    r.is.x = w.tx; r.is.y = w.ty; r.is.dir = DIR[(Math.sign(dy) + 1) * 3 + Math.sign(dx) + 1] ?? r.is.dir; delete r.is.w;
  }
  const far = (r, at) => Math.max(0, Math.max(Math.abs((r.is.w?.tx ?? r.is.x) - at[0]), Math.abs((r.is.w?.ty ?? r.is.y) - at[1])) - (r.is.gu > 0 && r.is.gu === guild() ? CROWD.kin : 0));
  function enter(r, t) { settle(r, t); r.shown = true; count(r, 1); waiting--; return [{ ...r.is, src: 'sight' }, ...r.more.values()]; }
  function leave(r) { r.shown = false; count(r, -1); waiting++; dim.delete(r.is.id); return { e: 'out', id: r.is.id, why: 0, at: r.is.at, soon: true }; } // soon：快點淡掉（odin-rbl-stage.mjs yieldTo）
  function shade(r, on) { if (dim.has(r.is.id) === on) return; if (on) dim.add(r.is.id); else dim.delete(r.is.id); plain(r.is.id, on); }
  // 這個事件讓他變成什麼樣子
  function follow(r, event, t) {
    const q = r.is, more = r.more;
    if (event.e === 'mv') { Object.assign(q, { x: event.fx, y: event.fy, w: { tx: event.tx, ty: event.ty, t0: event.t0 } }); if (event.spd > 0) q.spd = event.spd; r.since = t; }
    else if (event.e === 'stop' || event.e === 'slide') { q.x = event.x; q.y = event.y; delete q.w; }
    else if (event.e === 'hp') { q.hp = event.hp; q.mhp = event.mhp; } else if (event.e === 'look') q.look = event.look;
    else if (event.e === 'opt') { q.opt = event.effect; more.set('opt', event); }
    else if (event.e === 'sc') { if (event.on) more.set(`sc${event.type}`, event); else more.delete(`sc${event.type}`); }
    else if (event.e === 'hat') for (const k of event.ids) { if (event.on) more.set(`hat${k}`, { ...event, ids: [k] }); else more.delete(`hat${k}`); }
    else if (event.e === 'petstate') more.set(`pet${event.ty}`, event);
  }
  // 遠近排一次：外圈的讓位、收影子；回傳要送的離場事件
  function rank(t) {
    const at = hero(); if (!at) return []; const inside = [], c = cap(), out = []; queue = [];
    for (const r of known.values()) { settle(r, t); r.d = must(r, t) ? -1 : far(r, at); (r.shown ? inside : queue).push(r); }
    queue.sort((a, b) => a.d - b.d); inside.sort((a, b) => a.d - b.d);
    const last = pc => { for (let i = inside.length - 1; i >= 0 && inside[i].d >= 0; i--) if (!pc || isPc(inside[i])) return i; return -1; }; // 最遠的那一個（永遠畫的不算）
    const drop = i => { out.push(leave(inside.splice(i, 1)[0])); };
    while (out.length < CROWD.swaps && (size.all > c.all || size.pc > c.pc)) { const i = last(size.all <= c.all); if (i < 0) break; drop(i); } // 平衡器降級、交手的硬放進來：超過的從最遠的收
    let { all, pc } = size, shut = false; // 等的人由近到遠：有空位就占一個，沒空位就看能不能換掉更遠的；shut：玩家的名額滿了、最遠的玩家也不比他遠，後面的玩家都不用看
    for (const q of queue) {
      if (shut && isPc(q)) continue; const tight = isPc(q) && pc >= c.pc;
      if (tight || all >= c.all) {
        if (out.length >= CROWD.swaps) break; const i = last(tight); if (i < 0 || (q.d >= 0 && inside[i].d - q.d < CROWD.gap)) { if (!tight) break; shut = true; continue; }
        if (isPc(inside[i])) pc--; all--; drop(i);
      }
      all++; if (isPc(q)) pc++;
    }
    const near = inside.length * CROWD.full; inside.forEach((r, i) => { if (i >= near + 5) shade(r, r.d >= 0); else if (i < near - 5 || r.d < 0) shade(r, false); });
    return out;
  }
  return {
    // 換圖載好時一次補上的那一批：加起來會超過上限的，一開始就照遠近排，不先塞滿（白載一堆圖）再換
    expect(events) { let all = known.size, pc = size.pc; for (const e of events) if (e.e === 'in' && !known.has(e.id)) { all++; if (e.kd === 'pc') pc++; } const c = cap(); crush = all > c.all || pc > c.pc; },
    // 伺服器來的事件 → 要交給 Legacy 的那幾個（通常就是它自己）
    pass(event) {
      const t = now(), { e, id } = event ?? {}, me = self();
      if (e === 'in' && id !== me) {
        const was = known.get(id); if (was) { was.is = { ...event }; was.more.clear(); was.since = t; return was.shown ? [event] : []; }
        const r = { is: { ...event }, more: new Map(), shown: false, hot: 0, since: t, d: 0 }; known.set(id, r); waiting++;
        if ((!crush && waiting === 1 && fits(r)) || must(r, t)) { enter(r, t); return [event]; } return [];
      }
      const other = event?.s === me ? event.t : event?.t === me ? event.s : null, foe = other === null ? null : known.get(other);
      if (e === 'act' && (event.ty === 2 || event.ty === 3)) { const r = known.get(event.s); if (r) r.is.st = event.ty === 2 ? 2 : 0; } // 坐下、站起
      if (foe && other !== me) { foe.hot = t + CROWD.hotMs; if (!foe.shown) return [...enter(foe, t), event]; }
      // 別人打到還沒進來的人：不留數字與特效（onEntityUseSkillToAttack 還會直接讀目標的位置，獵鷹那幾招會丟錯、整個舞台退出）；詠唱照演，只是沒有對象
      const aim = event?.t === undefined ? null : known.get(event.t); if (aim && !aim.shown) { if (e === 'skl' || e === 'act') return NONE; if (e === 'cast') return [{ ...event, t: 0 }]; }
      const r = known.get(id); if (!r) return [event];
      if (e === 'out') { known.delete(id); if (!r.shown) { waiting--; return []; } count(r, -1); dim.delete(id); return [event]; }
      follow(r, event, t); return r.shown ? [event] : [];
    },
    // 斷界打到的那幾隻（伺服器收據的名單）：還在排隊的補進來，讓位的是最外圍的。換畫的規則平常不變
    hit(ids) { const t = now(); for (const id of ids) { const r = known.get(id); if (r) r.hot = Math.max(r.hot, t + CROWD.strikeMs); } },
    // 每格一次：輪到的放進來、太遠的讓位
    admit() {
      crush = false; const t = now(), c = cap(); if (!waiting && size.all <= c.all && size.pc <= c.pc) { if (dim.size && t - calm > CROWD.calmMs) for (const id of dim) shade(known.get(id), false); return NONE; }
      calm = t; const out = []; if (t - looked >= CROWD.everyMs) { looked = t; out.push(...rank(t)); }
      for (let n = 0, i = 0; n < CROWD.each && i < queue.length; i++) { const r = queue[i]; if (known.get(r.is.id) !== r || r.shown || !fits(r)) continue; out.push(...enter(r, t)); n++; }
      return out;
    },
    // 還能再放幾個：自己要加人加怪的（會走動的路人、怪群、天氣互動、斷界）先問這個。上限減掉伺服器送來的全部（含還在等的），自己加的不算在裡面＝問的人現在最多可以有幾個，變少了就自己收，伺服器的人永遠優先。
    //   人形的（要十來個圖檔）另外受玩家的上限管；怪、小東西給 'mob'。同時有兩家要用時，兩家自己分
    room(kind = 'pc') { const c = cap(); let pc = 0; for (const r of known.values()) if (isPc(r)) pc++; const taken = known.size - pc + Math.min(pc, c.pc); return Math.max(0, Math.min(c.all - taken, kind === 'pc' ? c.pc - pc : Infinity)); },
    counts: () => ({ shown: size.all, people: size.pc, waiting, plain: dim.size, cap: cap() }),
  };
}
