// G8L-211 金色波利：頁面這一端。app.js 在 Native 推了 gold 欄位（不是 null）而且眼睛要開時才載；總開關關著（null）＝整支不載、不建任何東西。
// 做三件事：gold 欄位說來了一隻 → 牠出現（odin-gold-stage.mjs）；玩家打中第一下 → 送一次 odin_gold；結果（推送）→ 幾枚代幣，一枚一枚飛到上方。
// 伺服器介面：docs/g211/notify-wire-protocol.md「金色波利」。指令與結果和 odin-strike-link.mjs 同一套（送出只等受理，結果用推的，commandId 對上；沒送到由 command-post.mjs 用同一個 commandId 重送）。
// 數字只聽伺服器的：頁面送的只有「哪一隻」，幾枚、餘額都是回條與推送說的；沒回應、被拒絕就不演代幣，說一句白話。
import { commandOutcome } from './command-outcome.mjs';
import { commandAdmissionRefused, commandPath, requestCommandJson } from './command-post.mjs';
import { createPurse } from './odin-gold-play.mjs';
import { installStageGold } from './odin-gold-stage.mjs';
import { stateFetch } from './state-write.mjs';

const defaultPost = (charId, body) => requestCommandJson(stateFetch, commandPath(charId), { method: 'POST', charId, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const SILENT = '連線慢了一點，牠先溜走了\n代幣有入帳的話，上面的數字會自己更新';
const whole = (n, low, high) => Number.isInteger(n) && n >= low && n <= high;
// 回條 { id, tokens, before, wallet }：對得上這一隻、帳加得起來才算數，否則 null（不拿來演）
export function goldReceipt(gold, id) { return gold && gold.id === id && whole(gold.tokens, 1, 100) && whole(gold.before, 0, 0xffffffff) && gold.wallet === gold.before + gold.tokens ? gold : null; }

// win：眼睛的視窗（odin-eye.js mount）；stage：Legacy 舞台；striking()：斷界正在演；busy()：補給中；exploring()：城鎮搖桿；wallet()：伺服器最後推來的餘額（null＝還不知道）；
// repaint()：重畫上方列（它會來問 purse）；reason(code)：伺服器的拒絕原因換成白話；notify(text)：頁面的提示列；set：哪一組音效
export function createGoldLink({ doc = globalThis.document, win, stage, charId, commands, wallet = () => null, repaint = () => {}, reason = () => null, notify = () => {}, striking = () => false, busy = () => false, exploring = () => false, quality = () => 'std', audioContext, set, post = defaultPost }) {
  const view = doc.defaultView, purse = createPurse(); let field = null, map = null, met = null, cast = null, off = null; // field：Native 最後說的；met：這一隻已經出現過（同一個欄位重推不再出現）；cast：{ id, command } 送出去的那一下
  // ---- 什麼時候先收起來（倒數跟著停）：眼睛沒全開、切到背景、地圖載入中、補給、探索、空拍、分格與離場空拍、主角倒下、有東西蓋在畫面上 ----
  const watching = () => win.classList.contains('odin-eye-full') && win.dataset.odinEye === 'open' && !doc.hidden && stage.active() && stage.ready();
  const covered = () => { const b = stage.canvas.getBoundingClientRect(); return [0.35, 0.65].some(y => { const el = doc.elementFromPoint(b.left + b.width / 2, b.top + b.height * y); return !el || !win.contains(el); }); }; // 同 odin-strike-link.mjs covered
  const legacy = {}, blocked = () => !watching() || busy() || exploring() || stage.drone() !== null || legacy.reel?.away() === true || down() || covered();
  const down = () => { const e = legacy.Session?.Entity; return !e?.position || e.action === e.ACTION?.DIE; };
  const gold = stage.gold(parts => { Object.assign(legacy, { reel: parts.reel, Session: parts.Session }); return installStageGold(parts, {
    win, blocked, striking, quality, audioContext, set, calm: () => view.matchMedia('(prefers-reduced-motion: reduce)').matches,
    serverNow: () => (globalThis.roServerTime ? globalThis.roServerTime.serverMs + performance.now() - globalThis.roServerTime.localMs : Date.now()), // 同 odin-gfx-sky.mjs serverNow
    balance() { purse.server(wallet()); purse.begin(); return purse.shown(); }, first: send,
    land(n) { purse.land(n); paint(); }, ended(how) { if (how === 'silent') { cast = null; gold.say(SILENT); } if (how === 'done') { purse.end(); paint(); } },
  }); });
  const paint = () => { gold.write(purse.shown()); repaint(); };

  // ---- 第一下 ----
  function send(id) {
    const command = globalThis.crypto.randomUUID(), cid = charId(); cast = { id, command }; repaint(); // 上方列從現在起一枚一枚寫完整的數字（平常上千寫 1.2K，加一枚看不出來）
    if (!(cid > 0)) { refused(command, null); return; }
    post(cid, { action: 'odin_gold', commandId: command, id, expectedRevision: 0 }).catch(error => { if (commandAdmissionRefused(error)) refused(command, error?.code); }); // 沒有明確被拒（網路斷一下）：可能已經受理，等推送
  }
  function refused(command, code) { if (command !== cast?.command) return; cast = null; const text = reason(code) ?? '這次沒有打到，牠溜走了'; notify(text); gold.leave(text); }
  function heard(command) {
    if (command?.action !== 'odin_gold' || command.commandId !== cast?.command) return; const outcome = commandOutcome(command);
    if (outcome === 'CONFIRMED') { const { id } = cast, got = goldReceipt(command.receipt?.gold, id); if (!got) { refused(command.commandId, null); return; } cast = null; purse.credit(got.tokens, got.before, got.wallet); gold.answer(got.tokens); }
    else if (outcome !== 'PENDING' && outcome !== 'UNCERTAIN') refused(command.commandId, command.reasonCode);
  }

  function come() { // 欄位說有一隻、還沒見過：請牠出來
    if (!field?.id || field.id === met) return; met = field.id; gold.appear({ id: field.id, until: field.until });
  }
  return {
    // Native 的 gold 欄位：{ id, until } 來了一隻、{} 沒有、null 總開關關掉（全部拆掉）
    state(value) {
      field = value;
      if (value === null) { gold.drop(); purse.end(); off?.(); off = null; return; }
      if (!off) { off = commands?.subscribe?.(heard) ?? (() => {}); gold.prepare(); }
      if (value.id > 0) come(); else if (gold.phase() === 'find' || gold.phase() === 'next') gold.drop(); // 還沒打就說沒有了（換了地圖）；已經在打的不收：代幣入帳之後伺服器也會說沒有了
    },
    wallet(n) { purse.server(n); if (purse.counting()) paint(); }, // 伺服器推來的餘額
    entered(name) { if (map !== null && name !== map && gold.phase()) { gold.drop(); purse.end(); } map = name; if (gold.phase() === null) come(); }, // 新的 base：換了圖牠就不在了；同一張圖（瞬移、重連）留著
    // 關眼、斷線：這一段視野結束。打過的代幣早就在帳上，不補演；還沒打的下次開眼再出來（到 until 為止）
    closed() { const waiting = gold.phase() === 'find' || gold.phase() === 'next'; gold.drop(); purse.end(); cast = null; if (waiting) met = null; repaint(); },
    takes: event => gold.takes(event), // 這根手指是牠的：斷界先問這裡（odin-strike-link.mjs yields）
    purse: () => (purse.counting() ? purse.shown() : undefined), // 演出中上方列要寫的數字；平常 undefined＝照伺服器的
    diagnostics: () => ({ field, cast, purse: purse.shown(), counting: purse.counting(), blocked: blocked(), ...gold.diagnostics() }),
  };
}
