// G8L-211 NPC 要識相（使用者 12/26）：誰今天被拒絕過、多久內別再有人來、今天誰已經纏過。居民（odin-town-greet.mjs）和路過的天翼角色（odin-hero-field.mjs）看同一份。
// 記在這支手機（重新整理也算），台灣換日歸零。纏人的名單與台詞由伺服器的能力清單帶來（私有檔 clingy.json），沒有就沒有人纏。
export const MANNERS = Object.freeze({ apart: 10 * 60000, clings: 2, sour: 7200000 }); // 被拒絕或沒理之後，多久內誰都不來；一天最多纏幾次（同一位一次）；心裡有疙瘩多久會自己淡掉（遊戲一天）
const dayOf = ms => Math.floor((ms + 8 * 3600e3) / 864e5);

export function createManners({ charId, store = null, clock = Date.now, lines = () => null, roll = Math.random, rules = MANNERS }) {
  const memo = new Map(), key = () => `g8l-npc-manners-${charId()}`;
  function read() { // { d 哪天, no 今天拒絕過的, cling 今天纏過的, until 幾點前別來, cold 對玩家有疙瘩的 { 編號: [幾分, 幾時] } }
    const k = key(); let v = memo.get(k); if (!v) { try { v = JSON.parse(store?.getItem(k)); } catch { /* 讀不到就當沒有 */ } if (!Array.isArray(v?.no) || !Array.isArray(v.cling)) v = { d: 0, no: [], cling: [], until: 0 }; v.cold ??= {}; memo.set(k, v); }
    const d = dayOf(clock()); if (v.d !== d) { v.d = d; v.no = []; v.cling = []; } return v;
  }
  const save = v => { try { store?.setItem(key(), JSON.stringify(v)); } catch { /* 不能存就只記在這一頁 */ } };
  const hush = v => { v.until = clock() + rules.apart; save(v); };
  const mood = id => { const [n, at] = read().cold[id] ?? [0, 0], age = clock() - at; return age >= 0 && age < rules.sour ? Math.ceil(n * (1 - age / rules.sour)) : 0; }; // 慢慢淡掉
  return {
    mood, // 0 沒事、1 沒理過他、2 叫他走、3 罵過他
    cool(id, n) { const v = read(), who = String(id); for (const k of Object.keys(v.cold)) if (!mood(k)) delete v.cold[k]; v.cold[who] = [Math.max(n, mood(who)), clock()]; save(v); },
    thaw(id, n = 3) { const v = read(), who = String(id), left = mood(who) - n; if (!v.cold[who]) return; if (left > 0) v.cold[who] = [left, clock()]; else { delete v.cold[who]; v.no = v.no.filter(k => k !== who); } save(v); }, // 好好聊完、回個好表情：和好
    refused(id) { const v = read(), who = String(id); if (!v.no.includes(who)) v.no.push(who); hush(v); }, // 說了不要、按叉叉
    ignored() { hush(read()); }, // 只是沒回應
    may: id => !read().no.includes(String(id)),
    calm: () => { const left = read().until - clock(); return left <= 0 || left > rules.apart; }, // 手機時鐘往回調過：不當一回事
    cling(id) { // 這位愛纏人、今天還能纏：回他這次要說的幾句（最後一句是台階），並記下來
      const v = read(), who = String(id), all = lines(id); if (!all?.length || v.cling.length >= rules.clings || v.cling.includes(who)) return null;
      v.cling.push(who); save(v); return all[Math.min(all.length - 1, Math.floor(roll() * all.length))];
    },
  };
}
