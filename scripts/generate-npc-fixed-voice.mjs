import { createHash } from 'node:crypto';
import { writeFile, rename, mkdir, link, unlink } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseFishTimestampReply } from '../ops/ro-stack/npc-live-voice.mjs';

export { parseFishTimestampReply };

async function main() {
  const [text, reference_id, file] = process.argv.slice(2);
  if (!text || !/^[a-f0-9]{32}$/.test(reference_id ?? '') || !file?.endsWith('.ogg'))
    throw Error('Usage: node scripts/generate-npc-fixed-voice.mjs <line> <reference-id> <output.ogg>');
  const key = process.env.FISH_API_KEY || readFileSync(0, 'utf8').trim();
  if (!key) throw Error('Fish Audio key required on stdin or FISH_API_KEY');
  const response = await fetch('https://api.fish.audio/v1/tts/stream/with-timestamp', {
    method:'POST', headers:{ authorization:'Bearer '+key, 'content-type':'application/json', model:'s3-pro-free' },
    body:JSON.stringify({ text, reference_id, format:'opus', opus_bitrate:32000, language:'zh-TW' }),
    redirect:'error', signal:AbortSignal.timeout(90000),
  });
  if (!response.ok) throw Error('Fish Audio HTTP '+response.status);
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
  console.log(JSON.stringify({ file, chars:starts.length, bytes:bytes.length }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await main();
