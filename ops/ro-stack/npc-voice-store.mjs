// G8L-291 付過錢的聲音存硬碟：一字不差的話不再付第二次錢，重開機後照樣用（使用者 12/29）。
// 一句一個檔 <runtime>/npc-chat/voice-keep/<雜湊>.voice：第一行是時間軸和聲音的檢查碼，後面是聲音。檔名是「聲音＋模型＋格式＋字」的雜湊；檔裡沒有字、帳號、角色名。
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, stat, statfs, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const GB = 2 ** 30, NAME = /^[0-9a-f]{64}\.voice$/, sha = data => createHash('sha256').update(data).digest('hex');
export const voiceKey = parts => sha(JSON.stringify(parts));

export function createVoiceStore({ dir, max = 2 * GB, spare = 10 * GB, now = Date.now, free = async () => { const s = await statfs(dir); return s.bavail * s.bsize; }, warn = console.warn }) {
  let book = null, line = Promise.resolve(), total = 0; const file = key => join(dir, `${key}.voice`); // book：雜湊 → { size, at }，第一次用到才讀目錄
  const open = () => book ??= (async () => {
    await mkdir(dir, { recursive: true }); const map = new Map();
    for (const name of await readdir(dir)) if (NAME.test(name)) { const s = await stat(join(dir, name)); map.set(name.slice(0, 64), { size: s.size, at: s.mtimeMs }); total += s.size; } else if (name.endsWith('.tmp')) await unlink(join(dir, name)).catch(() => {}); // 上次寫到一半的
    return map;
  })().catch(error => { book = null; total = 0; throw error; });
  const drop = async (map, key) => { const e = map.get(key); if (!e) return; map.delete(key); total -= e.size; await unlink(file(key)).catch(() => {}); };
  return {
    async get(key) { // { audio: base64, starts } 或 null；壞檔刪掉當作沒有
      try {
        const map = await open(), e = map.get(key); if (!e) return null; let clip = null;
        try { const raw = await readFile(file(key)), cut = raw.indexOf(10), head = JSON.parse(raw.toString('utf8', 0, cut)), audio = raw.subarray(cut + 1); if (head.v === 1 && audio.length && sha(audio) === head.sum && (head.starts === null || Array.isArray(head.starts))) clip = { audio: audio.toString('base64'), starts: head.starts }; } catch { /* 下面當壞檔 */ }
        if (!clip) { await drop(map, key); return null; }
        e.at = now(); void utimes(file(key), e.at / 1000, e.at / 1000).catch(() => {}); return clip; // 記下最近用過，滿了先刪最久沒用的
      } catch (error) { warn('npc voice store not read', error?.code); return null; }
    },
    put(key, clip) { // 排隊一次寫一個；空間不夠或寫不進去就算了，聲音照播
      return line = line.then(async () => {
        const map = await open(); if (map.has(key) || await free() < spare) return;
        const audio = Buffer.from(clip.audio, 'base64'), data = Buffer.concat([Buffer.from(JSON.stringify({ v: 1, sum: sha(audio), starts: clip.starts ?? null }) + '\n'), audio]); if (data.length > max) return;
        if (total + data.length > max) for (const [old] of [...map].sort((a, b) => a[1].at - b[1].at)) { if (total + data.length <= max * 0.9) break; await drop(map, old); } // 一次清到九成，不用每句都清
        await writeFile(file(key) + '.tmp', data); await rename(file(key) + '.tmp', file(key)); map.set(key, { size: data.length, at: now() }); total += data.length;
      }).catch(error => warn('npc voice store not written', error?.code));
    },
    idle: () => Promise.all([line, book]).catch(() => {}), // 關機、測試：等目錄讀完、寫完
  };
}
