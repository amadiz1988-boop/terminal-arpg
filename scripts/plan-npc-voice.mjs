// 換一份清單就能換聲音（G8L-291）。資料夾（私有，不進 repo）：lines.json [[NPC ID, 台詞], …]、npc-voices.json { NPC ID: 模型代號 }、clips/<sha256(模型＋台詞)>.ogg。
// node scripts/plan-npc-voice.mjs <資料夾> [清單.tsv|csv] → 併入清單、重寫 索引.json，列出還沒錄的到 補錄.tsv。錄好後 record-npc-voice.mjs、pack-npc-fixed-voice.mjs。
// 清單兩欄：NPC ID、模型代號；第一列是標題。模型代號寫 - ＝這位只出字。清單沒寫到的人不變。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const clipKey = (model, text) => createHash('sha256').update(`${model}\n${text}`).digest('hex');
const SPOKEN = /[^\p{P}\s]/u;

export function readVoiceList(source) { // tab 或逗號分隔；ID 裡有逗號時 csv 要加引號
  const rows = source.replace(/^\uFEFF/, '').split(/\r?\n/).filter(row => row.trim()).slice(1), list = new Map();
  for (const [n, row] of rows.entries()) {
    const [id, model] = (row.includes('\t') ? row.split('\t') : [...row.matchAll(/(?:^|,)(?:"([^"]*)"|([^,]*))/g)].map(m => m[1] ?? m[2])).map(v => v.trim());
    if (!id || !/^([a-f0-9]{32}|-)$/.test(model ?? '')) throw new Error(`清單第 ${n + 2} 列格式不對`);
    if (list.has(id) && list.get(id) !== model) throw new Error(`清單第 ${n + 2} 列：同一位給了兩個模型`);
    list.set(id, model);
  }
  return list;
}

export function planVoices(lines, voices, list = new Map()) {
  const known = new Set(lines.map(([id]) => String(id))), next = { ...voices }, unknown = [];
  for (const [id, model] of list) { if (!known.has(id)) unknown.push(id); else if (model === '-') delete next[id]; else next[id] = model; }
  const seen = new Set(), jobs = [];
  for (const [id, text] of lines) {
    const model = next[id], line = JSON.stringify([String(id), text]);
    if (!model || !SPOKEN.test(text) || seen.has(line)) continue;
    seen.add(line); jobs.push({ npc_id: String(id), text, reference_id: model, file: `clips/${clipKey(model, text)}.ogg` });
  }
  return { voices: next, jobs, unknown };
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase()) {
  const [dir, file] = process.argv.slice(2); if (!dir) throw new Error('Usage: node scripts/plan-npc-voice.mjs <資料夾> [清單.tsv]');
  const json = name => JSON.parse(readFileSync(join(dir, name), 'utf8')), save = (name, text) => { writeFileSync(join(dir, name + '.tmp'), text); renameSync(join(dir, name + '.tmp'), join(dir, name)); };
  const { voices, jobs, unknown } = planVoices(json('lines.json'), json('npc-voices.json'), file ? readVoiceList(readFileSync(file, 'utf8')) : undefined);
  const todo = [...new Map(jobs.filter(job => !existsSync(join(dir, job.file))).map(job => [job.file, job])).values()]; // 同一個聲音說同一句只錄一次
  save('npc-voices.json', JSON.stringify(voices, null, 1) + '\n'); save('索引.json', JSON.stringify({ jobs }) + '\n');
  save('補錄.tsv', ['NPC ID\t模型代號\t台詞\t檔案', ...todo.map(job => [job.npc_id, job.reference_id, job.text, job.file].join('\t'))].join('\n') + '\n');
  console.log(JSON.stringify({ people: Object.keys(voices).length, lines: jobs.length, record: todo.length, chars: todo.reduce((n, job) => n + [...job.text].length, 0), bytes: todo.reduce((n, job) => n + Buffer.byteLength(job.text), 0), unknown }));
}
