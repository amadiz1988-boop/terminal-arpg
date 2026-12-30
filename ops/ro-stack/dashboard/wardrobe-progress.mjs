// Legacy UI/Components/Achievement/Achievement.js:293-334：同一份清單按分類及全體累計。
import {CATEGORIES, categoryOf} from './wardrobe-list.mjs';

// catalog 是完整道具編號清單；owned、available 是編號 Set。空分類不算完成。
export function wardrobeProgress({catalog, owned, available}) {
  const keys = ['all', ...CATEGORIES.map(({id}) => id)];
  const result = Object.fromEntries(keys.map(key => [key, {have: 0, total: 0}]));
  for (const id of new Set([...catalog, ...owned])) {
    const category = categoryOf(id), have = owned.has(id);
    if (!category || (!have && !available.has(id))) continue;
    for (const row of [result.all, result[category]]) {
      row.total++;
      if (have) row.have++;
    }
  }
  for (const row of Object.values(result)) {
    const {have, total} = row;
    row.left = total - have;
    row.percent = total ? Math.floor(100 * have / total) : 0;
    row.label = have && !row.percent ? '不到 1%' : `${row.percent}%`;
    row.done = total > 0 && !row.left;
  }
  return result;
}
