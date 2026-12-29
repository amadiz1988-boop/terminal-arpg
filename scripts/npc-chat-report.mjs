// G8L-211 每天的 NPC 聊天花費，白話印出來：node scripts/npc-chat-report.mjs [最近幾天，預設 7] [npc-chat 資料夾]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { restore, summary, taiwanDay } from '../ops/ro-stack/npc-chat.mjs';

const twd = v => `NT$${v.toFixed(v < 1 ? 3 : 2)}`, WHY = { balance: '餘額用完', timeout: '太慢', network: '連不上', http: '對方出錯', answer: '回話不能用', limit: '到了每日金額上限' }, COIN = { USD: '美元', CNY: '人民幣' };
export function line(r, names) {
  const head = `${r.day}　`, tail = r.balance?.length ? `；DeepSeek 餘額 ${r.balance.map(([c, n]) => `${n.toFixed(2)} ${COIN[c] ?? c}`).join('、')}` : '', bad = `${r.outOfBalance ? `；餘額用完 ${r.outOfBalance} 次` : ''}${r.fails ? `；沒接通 ${r.fails} 次` : ''}${Object.keys(r.backup ?? {}).length ? `；備用對話 ${Object.entries(r.backup).map(([k, n]) => `${WHY[k] ?? k} ${n} 句`).join('、')}` : ''}`;
  if (!r.people) return `${head}沒有人聊${r.twd ? `，其他花費 ${twd(r.twd)}` : ''}${bad}${tail}`;
  const kept = `${r.saved?.n ? `；固定句子省下 ${r.saved.n} 次、約 ${twd(r.saved.twd)}` : ''}${r.voiceOut?.reused ? `；聲音重用 ${r.voiceOut.reused} 句、省下約 ${twd(r.voiceOut.savedTwd ?? 0)}` : ''}${r.cacheHit ? `；折扣價比例 ${r.cacheHit}%` : ''}`;
  const a = r.ask, own = a ? `\n　　其中玩家主動搭話：${a.people} 人、${a.chats} 次、${a.lines} 句，共 ${twd(a.twd)}；最多一人 ${a.most} 次、最高 ${twd(a.maxTwd)}；聊 1／2～5／6～10／11～20／21 次以上：${a.spread.join('／')} 人` : '';
  return `${head}${r.people} 人聊了 ${r.chats} 次、${r.lines} 句（語音 ${r.voices} 次），共 ${twd(r.twd)}\n　　每人平均 ${twd(r.avgTwd)}、中位 ${twd(r.midTwd)}、最高 ${twd(r.maxTwd)}，平均 ${r.avgLines} 句；最常被找：${r.top.map(([id, n]) => `${names.get(id) ?? id} ${n} 次`).join('、')}${own}${kept}${bad}${tail}`;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const days = Math.max(1, Number(process.argv[2]) || 7), root = fileURLToPath(new URL('..', import.meta.url)), dir = process.argv[3] ?? join(process.env.RO_RUNTIME_ROOT ?? join(root, '.local', 'ro-stack'), 'npc-chat');
  const names = new Map(JSON.parse(readFileSync(new URL('../ops/ro-stack/npc-chat-people.json', import.meta.url), 'utf8')).map(p => [p.id, p.name])), read = f => { try { return readFileSync(join(dir, f), 'utf8'); } catch { return ''; } };
  const rows = read('daily.jsonl').split('\n').flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } }).slice(-days); let now = null; try { now = restore(JSON.parse(read('usage.json'))); } catch { /* 還沒有人用過 */ }
  for (const r of rows) console.log(line(r, names)); if (now) console.log(`${now.day === taiwanDay(Date.now()) ? '今天到現在' : '還沒結算'}：${line(summary(now), names)}`); if (!rows.length && !now) console.log(`還沒有紀錄（${dir}）`);
}
