// 測試用：把先關著的天氣（odin-weather-spots.mjs KINDS 的 unseen）當成開著，畫面規則照樣守住，之後打開才不會壞。
// 要放在排程（odin-weather-events.mjs）前面匯入；玩家實際看到哪幾種由 test-g211-weather-on.mjs 守。
import { KINDS } from '../../ops/ro-stack/dashboard/odin-weather-spots.mjs';
const SHELVED = ['typhoon', 'waterspout', 'tornado', 'sandstorm', 'thunder', 'blizzard', 'noctiluca', 'dustdevil', 'bloodmoon', 'petals', 'leaves', 'eclipse'];
for (const kind of SHELVED) delete KINDS[kind].unseen;
export const allOn = source => SHELVED.reduce((s, k) => s.replace(new RegExp(`^(  ${k}: \\{.*), unseen: '[^']*'( \\},)`, 'm'), '$1$2'), source); // 複製出去的、瀏覽器載的那一份
