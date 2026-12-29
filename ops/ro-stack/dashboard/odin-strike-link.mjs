// G8L-211 諸神黃昏斷界：頁面這一端。app.js 在 Native 推了神力欄位（f.strike 不是 null）而且眼睛要開時才載；總開關關著（null）＝整支不載、不建任何東西。
// 做四件事：神力 → 負片小跳與心跳；手勢 → 出招指令；結果（推送）→ 演出；怪的死亡封包先扣住，等牠自己的第 10 段再給 Legacy。演什麼在 odin-strike.mjs，Legacy 的物件在 odin-strike-stage.mjs。
// 伺服器介面：docs/g211/notify-wire-protocol.md「諸神黃昏斷界」。指令與結果和 odin-sight-link.mjs、odin-explore.mjs 同一套（送出只等受理，結果用推的，commandId 對上）。
// 原廠對照：死亡照走 Legacy 自己的 onEntityVanish（Engine/MapEngine/Entity.js:293-），只是晚一點餵給它；原版客戶端沒有「先演完再倒」的招式。
import { commandOutcome } from './command-outcome.mjs';
import { commandAdmissionRefused, commandPath, requestCommandJson } from './command-post.mjs';
import { noteDiary } from './odin-hunt-diary.mjs';
import { stateFetch } from './state-write.mjs';
import { bindSlash } from './odin-strike.mjs';
import { STRIKE_ART } from './odin-strike-nebulae.mjs';
import { strikeReceipt } from './odin-strike-numbers.mjs';
import { installStageStrike } from './odin-strike-stage.mjs';
import { splatAfterStrike } from './odin-glass-splat-stage.mjs';

// 等出招的省的做法（odin-strike.mjs outline）預設開：12/25 使用者 iPhone 實測（phone-lab ?ab=strike）整格 3.7 → 3.3 毫秒、主程式 2.2 → 1.8。網址加 ?strike=old 關、?strike=new 開回來，記在這支裝置上。回 true＝用省的
export function leanChoice(search = globalThis.location?.search ?? '', store = null) {
  let q = null; try { q = new URLSearchParams(search).get('strike'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === 'old' || q === 'new') store.setItem('g8l-strike', q); else q = store.getItem('g8l-strike'); } catch { /* 存不了：只照網址 */ }
  return q !== 'old';
}
// 連點打成功演「神王天威指滅」（odin-finger-strike.mjs）：預設關。網址加 ?finger=on 開、?finger=off 關，記在這支裝置上；關著時影片不下載
export function fingerChoice(search = globalThis.location?.search ?? '', store = null) {
  let q = null; try { q = new URLSearchParams(search).get('finger'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === 'on' || q === 'off') store.setItem('g8l-finger', q); else q = store.getItem('g8l-finger'); } catch { /* 存不了：只照網址 */ }
  return q === 'on';
}
const DEAD = 1; // 視野 out.why＝rAthena clr_type：1 是死亡（docs/g211/sight-contract.md）
const defaultPost = (charId, body) => requestCommandJson(stateFetch, commandPath(charId), { method: 'POST', charId, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// 死亡封包：先到先扣，那隻的第 10 段落下才放。letGo＝全部立刻放，而且這一刀不再扣（換圖、斷線、關眼、切背景、主角倒地、這一刀收掉）→ 不會留下打不死的怪。
// holding(id)：這隻的第 10 段還沒落下；feed(event)：餵給 Legacy
export function createDeathHold({ holding, feed }) {
  const held = new Map(); let open = true;
  const release = id => { const event = held.get(id); if (event) { held.delete(id); feed(event); } };
  return {
    arm() { open = false; }, // 新的一刀
    take(event) { if (open || event.e !== 'out' || event.why !== DEAD || !holding(event.id)) return false; held.set(event.id, event); return true; },
    release, has: id => held.has(id),
    sweep() { for (const id of held.keys()) if (!holding(id)) release(id); }, // 數字排好之後：不在畫面上的沒有第 10 段可等
    letGo() { open = true; for (const id of held.keys()) release(id); },
    size: () => held.size,
  };
}
// 怪太多、伺服器來不及逐筆送時會整批重送同一張圖的視野（base why REBASE）：Legacy 把它當同圖瞬移、整個場景重進，演到一半的斷界就被吃掉（正式機 12/24：重送後 0.4 秒動畫不見）。
// 正在演、手指正在比：先收著，演完照順序補；再來一次就只留最新的；換圖、瞬移、斷線不等。busy()：正在演或在比；pass(event, frame)：照平常那條路走
export function createRebaseHold({ busy, pass }) {
  const kept = [];
  const flush = () => { if (kept.length && !busy()) for (const [event, frame] of kept.splice(0)) pass(event, frame); };
  return {
    take(event, frame) {
      if (event === undefined) { kept.length = 0; if (frame?.why !== 'REBASE' || !busy()) return false; } else { flush(); if (!kept.length) return false; }
      kept.push([event, frame]); return true;
    },
    flush, drop() { kept.length = 0; }, size: () => kept.length,
  };
}
// 這隻怪算誰的（Native persistent_agent_farm.cpp farm_monster_owned_by_other）：正在打我的＝我的；否則第一個打到牠的人。別人的不算進「打得到幾隻」。self()：主角的編號
export function createOwners(self) {
  const first = new Map(), people = new Set(), gone = new Set(); // gone：剛死掉、是別人打的（怪倒下那一刻還會問；最多 64 隻）
  return {
    note(event) {
      if (event.e === 'in') { gone.delete(event.id); if (event.kd === 'pc') people.add(event.id); } else if (event.e === 'out') { if (!this.mine(event.id)) { gone.add(event.id); if (gone.size > 64) gone.delete(gone.values().next().value); } people.delete(event.id); first.delete(event.id); }
      else if ((event.e === 'act' || event.e === 'skl') && event.dmg > 0) { if (event.t === self()) first.set(event.s, event.t); else if ((event.s === self() || people.has(event.s)) && !first.has(event.t)) first.set(event.t, event.s); }
    },
    mine: id => { const who = first.get(id); return who === undefined || who === self(); },
    theirs: id => gone.has(id), // 剛死掉的這隻是別人打的（死亡封包一到 first 就清了，怪倒下那一刻要問這個）
    clear() { first.clear(); people.clear(); gone.clear(); },
  };
}

// win：眼睛的視窗（odin-eye.js mount）；selfId()：主角在視野裡的編號；stage：Legacy 舞台；busy()：補給中；exploring()：城鎮搖桿；bgm()：大廳音樂元件；quality()：'std'｜'eco'；notify(code)：把伺服器的拒絕原因換成白話給玩家看
export function createStrikeLink({ doc = globalThis.document, win, stage, charId, selfId, viewerToken, commands, notify = () => {}, busy = () => false, exploring = () => false, quality = () => 'std', audioContext, bgm = () => null, post = defaultPost }) {
  const view = doc.defaultView, html = doc.documentElement, log = win.querySelector('#log');
  let power = null, inner = null, cast = null, awake = false; // cast：這一刀的 commandId；awake：上次看的時候畫面是開著的
  let quiet = 1, music = null, played = '', taps = []; // 音樂剩幾成；大廳音樂原本的音量；這一刀演哪一版、上一刀之後按了哪幾下（日記用）
  let blow = null, skip = null, landed = false; const felled = new Set(); // blow：收得下「提前落下」的這一刀（收據 land:1；舊伺服器沒有這一格＝不送）；skip：按了跳過（''＝還沒送，之後是那個指令的編號）；landed：伺服器說落下了；felled：跟著總傷害先倒、死亡通知還沒到的
  const owners = createOwners(selfId), hold = createDeathHold({ holding: id => strike.holding(id), feed: event => inner?.feed(event) }), late = createRebaseHold({ busy: () => strike.busy() || strike.gesture.engaged(), pass });

  // ---- 什麼時候可以用 ----
  const watching = () => win.classList.contains('odin-eye-full') && win.dataset.odinEye === 'open' && !doc.hidden && stage.active() && stage.ready();
  const covered = () => { // 背包、設定、照片…蓋在畫面上
    const b = stage.canvas.getBoundingClientRect();
    return [0.35, 0.65].some(y => { const el = doc.elementFromPoint(b.left + b.width / 2, b.top + b.height * y); return !el || !win.contains(el); });
  };
  const hidden = () => !watching() || busy() || exploring() || stage.drone() !== null || covered();
  const hud = () => [...win.querySelectorAll('.odin-minimap, .odin-fs-bar, .entity-overlay, .log-titlebar'), doc.getElementById('chatDockToggle')].filter(el => el?.getClientRects().length); // 疊在畫面上的東西一起被切（視窗時標題列疊在畫面頂端）

  let splat = null; const strike = stage.strike(parts => installStageStrike(parts, {
    ...(splat = splatAfterStrike(parts, { win, quality, audioContext, mine: entity => !owners.theirs(entity.GID) })), // 演完：倒下的怪噴到擋風玻璃上（只聽 onSound 說的每一拍）；沉浸狩獵的近景擊殺也是它
    ...STRIKE_ART, lean: leanChoice(), finger: fingerChoice(), hud, hidden, floor: () => { const r = doc.getElementById('chatDockToggle')?.getBoundingClientRect(); return r?.height ? r.bottom : Infinity; }, /* 跳過鈕和左下的聊天鈕同一條底線：它已經閃開底部選單與手機橫條 */ quality, audioContext, prey: entity => owners.mine(entity.GID),
    onReady: grip, asleep() { if (!awake && power && watching()) sync(); }, // 地圖剛畫出來（舞台沒有通知）：神力與怪可能在載入時就先到了
    onCast: send, fallen: () => hold.size(), onSkip: soon, onEarly: soon, /* onEarly：指滅提早收掉（倒地、影片壞、定格不了） */ onPlay(fell = []) { const rest = late.size() ? fell : landed ? fell.filter(id => !hold.has(id)) : []; hold.sweep(); for (const id of rest) { if (!late.size()) felled.add(id); inner?.feed({ e: 'out', id, why: DEAD }); } }, /* fallen：死亡通知到了幾隻；fell：按了跳過，這幾隻和總傷害一起倒。超過 30 隻伺服器分兩批、差 1 秒（視野一秒送不完）：不等第二批 */ onNumber(q) { if (q.last && q.dead) { hold.release(q.id); if (late.size()) inner?.feed({ e: 'out', id: q.id, why: DEAD }); } /* 牠的死亡在收著的那一批裡：照樣在第 10 段倒 */ }, onEnd() { hold.letGo(); cast = null; forget(); if (late.size()) queueMicrotask(late.flush); /* 這時還在畫這一格：畫完再換場景 */ }, onTap({ grade, dt, gesture, kind, pace, set, look }) { taps.push(`${grade}${Number.isFinite(dt) ? Math.round(dt) : ''}`); taps.style = [gesture, kind, pace, set, look].filter(Boolean).join('-'); if (taps.length > 16) taps.shift(); },
    onHeard(snd) { noteDiary('strike', { snd: `${played} ${snd}`.slice(0, 400), tap: `${taps.style ?? ''}:${taps.join(' ')}` }); taps = []; }, // 真機日記一筆：演哪一版、有沒有演名稱（play:std-word｜std-bare），每一聲有沒有響、沒響的原因。400：那一欄的上限
    duck(k) { // Legacy 的音樂每幀照設定重設（odin-rbl-stage.mjs syncVolume）→ 乘 hush()；大廳音樂直接調。留千分之一：歸零會被當成關掉音樂、之後從頭播
      quiet = Math.max(0.001, 1 - k); const a = bgm(); if (!a) return;
      if (k <= 0) { if (music !== null) a.volume = music; music = null; } else { music ??= a.volume; a.volume = music * quiet; }
    },
  }));
  // 可以斬的時候手指是出招：不捲頁面（全螢幕本來就不捲）；滑鼠不選字——選到戰況的字之後，下一次按下去瀏覽器會當成「拖走那段字」，這一刀就被取消
  function grip(on) { log.style.touchAction = on ? 'none' : ''; log.style.userSelect = on ? 'none' : ''; const picked = view.getSelection(); if (on && !picked.isCollapsed && log.contains(picked.anchorNode)) picked.removeAllRanges(); } // 只清戰況裡選到的字：聊天框正在打字的游標不能動
  const sync = () => { const was = awake; awake = watching(); strike.charge(power && awake ? power.n / power.full : 0, awake && !was); }; // 畫面剛回來：神力是原本就有的，過關也不跳
  const stop = () => { strike.cancel(); hold.letGo(); cast = null; forget(); }; // 立刻收掉：介面還回去、扣住的死亡全放

  const forget = () => { blow = skip = null; landed = false; };

  // ---- 出招 ----
  function send({ tempo, word }) {
    played = `play:${tempo}-${word ? 'word' : 'bare'}`; const id = globalThis.crypto.randomUUID(), cid = charId(), token = viewerToken(); hold.arm(); cast = id; forget();
    if (!(cid > 0) || !token) { refused(id, null); return; }
    post(cid, { action: 'odin_strike', commandId: id, viewerToken: token, tempo }).catch(error => { if (commandAdmissionRefused(error)) refused(id, error?.code); }); // 沒有明確被拒（網路斷一下）：可能已經受理，等推送
  }
  // 玩家按跳過：請伺服器把這一刀現在就落下（Native process_odin_strike_land：同一刀只算一次、核對編號、已經落下＝沒事）。收據還沒到就等收據；沒送到、被拒都不用理，照原本的時刻落下
  function land() {
    const cid = charId(), token = viewerToken(); if (skip !== '' || !blow || !(cid > 0) || !token) return; skip = globalThis.crypto.randomUUID();
    post(cid, { action: 'odin_strike_land', commandId: skip, viewerToken: token, strikeId: blow }).catch(() => {});
  }
  function soon() { skip = ''; land(); }
  function refused(id, code) { if (id !== cast) return; cast = null; strike.refuse(); if (code) notify(code); }
  const heard = command => {
    if (command?.action === 'odin_strike_land' && command.commandId === skip && commandOutcome(command) === 'CONFIRMED' && command.receipt?.strike?.landed) { landed = true; strike.landed(); }
    if (command?.action !== 'odin_strike' || command.commandId !== cast) return; const outcome = commandOutcome(command);
    if (outcome === 'CONFIRMED') { cast = null; stage.strikeHit?.(command.receipt?.strike?.ids ?? []); strike.result(strikeReceipt(command.receipt?.strike)); blow = command.receipt?.strike?.land ? command.commandId : null; land(); } else if (outcome !== 'PENDING' && outcome !== 'UNCERTAIN') refused(command.commandId, command.reasonCode);
  };

  // ---- 接線：神力欄位在的時候才掛 ----
  const typing = target => target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? '');
  const onKey = event => { if (event.code === 'KeyF' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey && !typing(event.target)) strike.auto(); };
  const onHide = () => { if (doc.hidden) stop(); sync(); };
  function pass(event, frame) {
    if (event === undefined) { stop(); owners.clear(); felled.clear(); const entered = inner.feed(event, frame); sync(); return entered; } // 新的 base：換圖、瞬移、重新進場
    owners.note(event);
    if (event.e === 'in') { hold.release(event.id); felled.delete(event.id); } // 同一個編號又出生了：舊的先倒
    if (event.e === 'out' && felled.delete(event.id)) return true; // 已經跟著總傷害倒了，通知這時才到
    if (event.e === 'out' && event.id === selfId() && event.why === DEAD) hold.letGo(); else if (hold.take(event)) return true;
    return inner.feed(event, frame);
  }
  let off = null;
  function on() {
    if (off) return;
    const slash = bindSlash({ view, armed: strike.armed, press: strike.press, lift: strike.lift, pardon: strike.pardon, gesture: strike.gesture, takes: event => event.target?.closest?.('.console')?.parentElement === win, start: strike.begin, draw: strike.draw, end: strike.end,
      look: (x, y) => { if (x === null || html.classList.contains('odin-fs')) stage.cameraLook(x, y); }, zoom: px => { if (html.classList.contains('odin-fs')) stage.cameraZoom(px); } }); // 轉鏡頭與縮放本來就只在全螢幕
    const observer = new view.MutationObserver(sync), unsubscribe = commands?.subscribe?.(heard);
    observer.observe(win, { attributes: true, attributeFilter: ['class', 'data-odin-eye'] });
    doc.addEventListener('visibilitychange', onHide); view.addEventListener('keydown', onKey);
    off = () => { slash.destroy(); observer.disconnect(); unsubscribe?.(); doc.removeEventListener('visibilitychange', onHide); view.removeEventListener('keydown', onKey); off = null; };
  }
  return {
    // Native 的神力欄位：{ n, full }；null＝總開關關掉＝全部拆掉
    state(field) { power = field && field.full > 0 ? field : null; if (power) { on(); sync(); } else { stop(); off?.(); strike.destroy(); splat?.destroy?.(); grip(false); } },
    // 這一段視野的事件先過這裡再進舞台（app.js odinStrikeFeed）
    feed(target, event, frame) { inner = target; return late.take(event, frame) ? event !== undefined : pass(event, frame); },
    closed() { late.drop(); stop(); owners.clear(); inner = null; strike.charge(0); awake = false; }, // 關眼、斷線：這一段視野結束（呼叫的人接著關 feed）
    hush: () => quiet,
    diagnostics: () => ({ power, awake, cast, held: hold.size(), bound: off !== null, hidden: hidden(), ...strike.diagnostics() }),
  };
}
