import { createHash } from 'node:crypto';
import { writeFile, rename, mkdir, link, unlink } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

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
  const chars = [...text], starts = [];
  let i = 0, previous = 0, previousEnd = 0;
  for (const [, row] of [...alignments].sort(([a], [b]) => a - b)) {
    for (const { text: part, start, end } of row.alignment.segments) {
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start)
        throw Error('Invalid Fish Audio segment');
      const spoken = [...part].filter(speakable);
      for (const [n, char] of spoken.entries()) {
        const width = (end - start) / spoken.length;
        const at = row.chunk_audio_offset_sec + start + width * n;
        while (i < chars.length && !speakable(chars[i])) starts[i++] = Math.min(at, previousEnd);
        if (chars[i] !== char) throw Error('Fish Audio transcript does not match the input');
        if (at < previous) throw Error('Non-monotonic Fish Audio alignment');
        starts[i++] = previous = at;
        previousEnd = at + width;
      }
    }
  }
  while (i < chars.length && !speakable(chars[i])) starts[i++] = previousEnd;
  if (i !== chars.length || !alignments.size) throw Error('Incomplete Fish Audio alignment');
  return { bytes, starts };
}

// 錄一句：音檔與逐字時間成對寫好才算數，已經有的不覆蓋
export async function recordLine({ key, text, reference_id, file, model = 's3-pro-free' }) {
  const response = await fetch('https://api.fish.audio/v1/tts/stream/with-timestamp', {
    method:'POST', headers:{ authorization:'Bearer '+key, 'content-type':'application/json', model },
    body:JSON.stringify({ text, reference_id, format:'opus', opus_bitrate:32000, language:'zh-TW' }),
    redirect:'error', signal:AbortSignal.timeout(90000),
  });
  if (!response.ok) throw Object.assign(Error('Fish Audio HTTP '+response.status), { status: response.status });
  const { bytes, starts } = parseFishTimestampReply(await response.text(), text);
  await mkdir(dirname(resolve(file)), { recursive:true });
  const temp = file + '.' + process.pid + '.partial', timing = file + '.timing.json';
  const timingTemp = temp + '.json';
  const sidecar = JSON.stringify({ text, reference_id, sha256:createHash('sha256').update(bytes).digest('hex'), starts });
  await writeFile(temp, bytes, {flag:'wx'});
  try {
    await writeFile(timingTemp, sidecar, {flag:'wx'});
    await link(temp, file);
    try { await rename(timingTemp, timing); }
    catch (error) { await unlink(file); throw error; }
  } finally {
    await unlink(temp);
    await unlink(timingTemp).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
  return { file, chars:starts.length, bytes:bytes.length };
}

async function main() {
  const [text, reference_id, file, model] = process.argv.slice(2);
  if (!text || !/^[a-f0-9]{32}$/.test(reference_id ?? '') || !file?.endsWith('.ogg'))
    throw Error('Usage: node scripts/generate-npc-fixed-voice.mjs <line> <reference-id> <output.ogg> [model]');
  const key = process.env.FISH_API_KEY || readFileSync(0, 'utf8').trim();
  if (!key) throw Error('Fish Audio key required on stdin or FISH_API_KEY');
  console.log(JSON.stringify(await recordLine({ key, text, reference_id, file, model })));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await main();
