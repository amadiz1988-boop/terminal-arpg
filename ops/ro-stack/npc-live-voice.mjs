// G8L-291 NPC 現場想的話也出聲：把定稿的那一句送去產生語音，一句一句回來。只用付費模型；錄固定台詞用免費模型，在 scripts/，這裡碰不到。
// 只有這裡碰得到金鑰（程序環境變數 FISH_API_KEY）。只送 NPC 要說的話；玩家的角色名換成「你」。不記內容；一字不差的話先從記憶體、再從硬碟（npc-voice-store.mjs）拿，都沒有才付錢。
import { validCaptionStarts } from './dashboard/npc-caption-timing.mjs';
import { voiceKey } from './npc-voice-store.mjs';

const URL = 'https://api.fish.audio/v1/tts/stream/with-timestamp', MODEL = 's3-pro', USD_PER_BYTE = 15 / 1e6; // 每百萬位元組 15 美元（官方定價，2026-12）
export const voiceCost = (text, twd) => Buffer.byteLength(text) * USD_PER_BYTE * twd;
// prosody：各聲音原本大小聲差到 20 dB。請 Fish 拉平、再加 2 dB，落在預錄的 -18 LUFS 附近（level-npc-voice.mjs；2026-12-29 六個聲音實測）
const FORM = Object.freeze({ format: 'opus', opus_bitrate: 32000, language: 'zh-TW', prosody: { normalize_loudness: true, volume: 2 } }); // 改了這裡，存在硬碟的舊聲音自然不再用
const KEEP = 200, KEEP_MS = 30 * 60e3, SHORT = 4, HEAD = 8, LONG = 16; // 最多留幾句、留多久；少於幾個字就跟旁邊的併成一段；第一句超過 LONG 個字就在逗號切開，先送至少 HEAD 個字

const speakable = c => /[\p{L}\p{N}]/u.test(c);
export function parseFishTimestampReply(body, text) {
  const audio = [], alignments = new Map();
  for (const event of body.split(/\r?\n\r?\n/)) {
    const data = event.split(/\r?\n/).filter(line => line.startsWith('data: '))
      .map(line => line.slice(6)).join('\n');
    if (!data || data === '[DONE]') continue;
    const row = JSON.parse(data);
    if (/^event:\s*error\b/m.test(event) || row.error) throw Error('Fish Audio stream error');
    if (row.audio_base64) audio.push(Buffer.from(row.audio_base64, 'base64'));
    if (row.alignment?.segments?.length) {
      if (!Number.isInteger(row.chunk_seq) || !Number.isFinite(row.chunk_audio_offset_sec))
        throw Error('Invalid Fish Audio alignment offset');
      alignments.set(row.chunk_seq, row);
    }
  }
  const bytes = Buffer.concat(audio);
  if (bytes.toString('ascii', 0, 4) !== 'OggS' || !bytes.subarray(0, 64).includes('OpusHead'))
    throw Error('Fish Audio did not return Ogg Opus');
  const chars = [...text], starts = [], fail = why => Object.assign(Error(why), { bytes }); // 聲音是好的、只有時間軸不對：附上聲音，讓呼叫的人決定要不要用估的
  let i = 0, previous = 0, previousEnd = 0;
  for (const [, row] of [...alignments].sort(([a], [b]) => a - b)) {
    for (const { text: part, start, end } of row.alignment.segments) {
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start)
        throw fail('Invalid Fish Audio segment');
      const spoken = [...part].filter(speakable);
      for (const [n, char] of spoken.entries()) {
        const width = (end - start) / spoken.length;
        const at = row.chunk_audio_offset_sec + start + width * n;
        while (i < chars.length && !speakable(chars[i])) starts[i++] = Math.min(at, previousEnd);
        if (chars[i] !== char) throw fail('Fish Audio transcript does not match the input');
        if (at < previous) throw fail('Non-monotonic Fish Audio alignment');
        starts[i++] = previous = at;
        previousEnd = at + width;
      }
    }
  }
  while (i < chars.length && !speakable(chars[i])) starts[i++] = previousEnd;
  if (i !== chars.length || !alignments.size) throw fail('Incomplete Fish Audio alignment');
  return { bytes, starts };
}

// 以句子為單位：第一句先出聲。太短的併到下一句，最後剩的併回上一句。第一句太長：在逗號切開，先送前面那段（字數一樣，錢也一樣；使用者 12/30：39 個字的一句要等約 2 秒才有聲音）
export function sentences(text) {
  const out = []; let hold = '';
  for (const part of text.match(/[^。！？!?…]*[。！？!?…]+[」』）)"]*|[^。！？!?…]+$/gu) ?? []) { hold += part; if ([...hold].filter(speakable).length >= SHORT) { out.push(hold); hold = ''; } }
  if (hold) { if (out.length) out[out.length - 1] += hold; else out.push(hold); }
  const count = s => [...s].filter(speakable).length;
  if (out.length && count(out[0]) > LONG) for (const { index } of out[0].matchAll(/[，、；,;]/gu)) { const head = out[0].slice(0, index + 1), rest = out[0].slice(index + 1); if (count(head) >= HEAD && count(rest) >= SHORT) { out.splice(0, 1, head, rest); break; } }
  return out;
}
// 角色名換成「你」：回要送出去的字，和「原本第幾個字 → 送出去的第幾個字」
export function anonymous(text, name) {
  const chars = [...text], who = [...(name ?? '')], sent = [], map = [];
  for (let i = 0; i < chars.length;) { if (who.length && who.every((c, k) => chars[i + k] === c)) { for (const _ of who) map.push(sent.length); sent.push('你'); i += who.length; } else { map.push(sent.length); sent.push(chars[i++]); } }
  return { sent: sent.join(''), map };
}

// settings()：{ ms, atOnce }；spend(帳號, 字)：先扣錢，扣得起就回退款用的函式，扣不起回 null；count(名稱)：記次數；store：存硬碟；reused(字)：沒付錢就有聲音
export function createLiveVoice({ key = process.env.FISH_API_KEY, fetch = globalThis.fetch, now = Date.now, settings, spend, count, store = null, reused = () => {}, warn = console.warn }) {
  const kept = new Map(), jobs = new Map(); let busy = 0, restUntil = 0;
  const ready = () => Boolean(key);
  const prune = () => { for (const [k, v] of kept) if (now() - v.at > KEEP_MS || kept.size > KEEP) kept.delete(k); };
  async function make(who, voice, text, signal, own) { // own：這句裡有他的角色名（換成了「你」），不存硬碟
    const id = `${voice}\n${text}`; prune(); const old = kept.get(id); if (old) { reused(text); return old.clip; }
    const file = voiceKey([voice, MODEL, FORM, text]), saved = await store?.get(file); if (saved && (saved.starts === null || validCaptionStarts(text, saved.starts))) { kept.set(id, { at: now(), clip: saved }); reused(text); return saved; }
    if (now() < restUntil) return null;
    if (busy >= settings().atOnce) { count('busy'); return null; }
    busy++;
    try {
      const refund = await spend(who, text); if (!refund) return null;
      if (signal.aborted) { refund(); return null; }
      let r; try { r = await fetch(URL, { method: 'POST', redirect: 'error', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', model: MODEL }, body: JSON.stringify({ text, reference_id: voice, ...FORM }), signal: AbortSignal.any([signal, AbortSignal.timeout(settings().ms)]) });
        if (!r.ok) { refund(); if (r.status === 402) { count('noMoney'); restUntil = now() + 600e3; } else if (r.status === 429) { count('busy'); restUntil = now() + 5e3; } throw new Error(`HTTP ${r.status}`); } // 沒產生就不算錢；餘額用完先停十分鐘
        let bytes, starts; try { ({ bytes, starts } = parseFishTimestampReply(await r.text(), text)); } catch (error) { if (!error.bytes) throw error; ({ bytes } = error); starts = null; count('untimed'); } // 時間軸缺漏：聲音照播，字幕由手機照長度估
        const clip = { audio: bytes.toString('base64'), starts };
        kept.set(id, { at: now(), clip }); if (!own) void store?.put(file, clip); count('made'); return clip;
      } catch (error) { // 送出去又中斷的可能已經計費：不退，寧可少說
        if (signal.aborted) count('left'); else { count('fails'); warn('npc live voice failed', error?.name === 'TimeoutError' ? 'timeout' : /^HTTP \d+$/.test(error?.message) ? error.message : 'format'); }
        return null;
      }
    } finally { busy--; }
  }
  const stop = who => { jobs.get(who)?.abort(); jobs.delete(who); };
  return {
    ready, stop,
    // 一段一段送：{ part, of, from, n 個字, audio, starts }；某一段不行就到此為止，送 { part: -1 }，手機把剩下的字顯示出來
    async say(who, { voice, text, name }, push) {
      stop(who); const life = new AbortController(), list = sentences(text); jobs.set(who, life); let from = 0;
      try {
        for (const [part, line] of list.entries()) {
          const { sent, map } = anonymous(line, name), clip = /[\p{L}\p{N}]/u.test(sent) ? await make(who, voice, sent, life.signal, sent !== line) : null; if (life.signal.aborted) return;
          if (!clip) { push({ part: -1 }); return; } const n = [...line].length, starts = clip.starts && map.map(i => clip.starts[i]);
          push({ part, of: list.length, from, n, audio: clip.audio, ...(starts && validCaptionStarts(line, starts) && { starts }) }); from += n;
        }
      } finally { if (jobs.get(who) === life) jobs.delete(who); }
    },
  };
}
