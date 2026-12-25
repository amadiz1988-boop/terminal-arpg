// G8L-211 誰現在在哪座城、從哪來、下一站、幾點走（NPC 聊天用；伺服器和手機都能載入，不碰畫面）。
// 資料是 public/ro/data/town-life/travel.json（scripts/gen-town-life.mjs 產，來源 scripts/town-life/travel.json）。只由伺服器時間算出，和畫面上的人照同一張表。
//   const travel = createTravel(JSON.parse(檔案內容)); travel.at(19009, Date.now())
import { GAME_EPOCH } from './odin-gfx-sky.mjs';

const MIN = 60000;
export function createTravel({ cycle, people, homes }) {
  const rows = new Map(people.map(r => [r.id, r])), ids = [...rows.keys(), ...Object.keys(homes).map(Number)];
  // 這一刻在第幾段：[這一段, 下一段, 上一段]，每段 { city, from, to }（毫秒）
  function around(r, ms) {
    const C = (r.cycle ?? cycle) * MIN, n = Math.floor((ms - GAME_EPOCH) / C), all = [n - 1, n, n + 1].flatMap(m => r.stays.map(([city, a, b]) => { const from = GAME_EPOCH + m * C + a * MIN; return { city, from, to: from + ((b - a) * MIN + C) % C }; })).toSorted((x, y) => x.from - y.from);
    const k = all.findLastIndex(s => s.from <= ms); return [all[k], all[k + 1], all[k - 1]];
  }
  const cityOf = (id, ms) => { const r = rows.get(id); if (!r) return homes[id] ?? null; const [s] = around(r, ms); return ms < s.to ? s.city : null; };
  return {
    // 不認得的編號回 null。city：在哪座城（null＝在路上）；from：上一站；since：什麼時候到的；next：下一站；leaves：幾點離開；arrives：幾點到下一站；company：同城的人（編號）。
    // 住在這裡不旅行的人：from、since、next、leaves、arrives 都是 null。時間都是毫秒；到了 leaves，他走到城門口才真的離開，最久晚 12 分鐘
    at(id, ms) {
      const r = rows.get(id); if (!r) return homes[id] ? { city: homes[id], from: null, since: null, next: null, leaves: null, arrives: null, company: this.inCity(homes[id], ms).filter(v => v !== id) } : null;
      const [s, next, last] = around(r, ms), here = ms < s.to;
      return { city: here ? s.city : null, from: here ? last.city : s.city, since: here ? s.from : null, next: next.city, leaves: s.to, arrives: next.from, company: here ? this.inCity(s.city, ms).filter(v => v !== id) : [] };
    },
    inCity: (city, ms) => ids.filter(id => cityOf(id, ms) === city),
  };
}
