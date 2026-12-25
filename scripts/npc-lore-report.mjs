// G8L-211 看今日見聞的紀錄（最近 14 天）：node scripts/npc-lore-report.mjs [日期，預設最新] [npc-chat 資料夾]
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)), dir = join(process.argv[3] ?? join(process.env.RO_RUNTIME_ROOT ?? join(root, '.local', 'ro-stack'), 'npc-chat'), 'lore');
let days = []; try { days = readdirSync(dir).filter(n => /^\d{4}-\d\d-\d\d\.json$/.test(n)).map(n => n.slice(0, 10)).toSorted(); } catch { /* 還沒做過 */ }
const day = process.argv[2] ?? days.at(-1); if (!days.includes(day)) console.log(`沒有這天的紀錄。有的日子：${days.join('、') || '（還沒有）'}`);
else {
  const v = JSON.parse(readFileSync(join(dir, `${day}.json`), 'utf8')), at = ms => new Date(ms + 8 * 3600e3).toISOString().slice(11, 16);
  console.log(`${day} 的見聞（有紀錄的日子：${days.join('、')}）\n時事：${v.news.join('／') || '沒有'}`);
  for (const p of Object.values(v.people)) console.log(`\n【${p.name}】招呼：${p.hi ?? '（用固定的）'}　沒理他：${p.bye ?? '（用固定的）'}\n${p.re ? `  表情反應：${p.re.map(s => s ?? '（固定）').join('／')}\n` : ''}${p.days.map(d => `  ${at(d.at)} 起會說${d.ai ? d.news ? '〔時事〕' : '' : '〔手寫底稿〕'}：${d.text}`).join('\n')}`);
}
