// rAthena pc.cpp:12328,12432-12437；Legacy EquipmentCommon.js:60-79。只預覽，不替玩家換裝。
import {wearCells} from './wardrobe-model.mjs';
import {WARDROBE_WORN} from './wardrobe-contract.mjs';

const key = ids => [...ids].sort((a, b) => a - b).join(',');
const fits = (worn, slots) => slots.every(slot => worn[slot - 1] === 0);
const matches = (hero, other) => hero.colors.some(c => other?.colors.includes(c)) || hero.tags.some(t => other?.tags.includes(t));

// recent 由舊到新，每套和回傳值一樣是道具編號陣列，主角在最前。roll() ∈ [0, 1)。
export function pickOutfit({owned, canWear, slotsOf, look, recent = [], roll}) {
  const pool = [...new Set(owned)].filter(id => canWear(id) && slotsOf(id).length);
  if (pool.length < 3) return null;
  const seen = new Set(recent.slice(-10).map(key));
  const pick = rows => rows[Math.floor(roll() * rows.length)];
  const wear = (worn, id) => wearCells(worn, slotsOf(id)[0], id, slotsOf);
  const empty = Array(WARDROBE_WORN).fill(0);
  const hero = pick(pool), style = roll() < 0.7 && look?.(hero);
  const outfit = [hero];
  let worn = wear(empty, hero);
  while (worn.includes(0)) {
    const free = pool.filter(id => fits(worn, slotsOf(id)));
    if (!free.length) break;
    const similar = style && free.filter(id => matches(style, look(id)));
    const id = pick(similar?.length ? similar : free);
    outfit.push(id);
    worn = wear(worn, id);
  }
  // 兩成留一格、一成留兩格；不拆套裝，也不拿掉主角。
  const gap = roll();
  let spare = gap < 0.1 ? 2 : gap < 0.3 ? 1 : 0;
  for (let i = outfit.length - 1; i > 0 && spare; i--) {
    const size = slotsOf(outfit[i]).length;
    if (size > spare) continue;
    spare -= size;
    outfit.splice(i, 1);
  }
  if (!seen.has(key(outfit))) return outfit;

  // 撞款才找替代。按固定順序組合，每個前綴只會遇一次；最多走過十套舊款就找到新款或窮盡。
  const order = [...new Set([...outfit, ...pool])];
  function alternative(start, cells, ids) {
    for (let i = start; i < order.length; i++) {
      const id = order[i];
      if (!fits(cells, slotsOf(id))) continue;
      const next = [...ids, id];
      const longer = alternative(i + 1, wear(cells, id), next);
      if (longer) return longer;
      if (!seen.has(key(next))) return next;
    }
    return null;
  }
  return alternative(0, empty, []) ?? outfit;
}
