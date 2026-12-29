import { spawn } from 'node:child_process';

// Estimate speech regions from decoded mono PCM. Keep only interior pauses and
// pair punctuation with the nearest ordered pauses on the speech timeline.
export function estimateCaptionStarts(text, pcm, sampleRate = 8000) {
  const chars = [...text], frame = Math.round(sampleRate / 100), n = Math.floor(pcm.length / 2 / frame);
  if (!n || !chars.length) return undefined;
  const peaks = Array.from({length:n}, (_, i) => {
    let energy = 0;
    for (let j = 0; j < frame; j++) energy += pcm.readInt16LE((i * frame + j) * 2) ** 2;
    return Math.sqrt(energy / frame);
  });
  const threshold = Math.max(45, Math.max(...peaks) * 0.025);
  const first = peaks.findIndex(v => v >= threshold), last = peaks.findLastIndex(v => v >= threshold);
  if (first < 0 || last <= first) return undefined;
  const seconds = at => at * frame / sampleRate;
  const gaps = [];
  for (let i = first + 1; i < last;) {
    if (peaks[i] >= threshold) { i++; continue; }
    const a = i;
    while (i < last && peaks[i] < threshold) i++;
    if (i - a >= 9) gaps.push([seconds(a), seconds(i)]);
  }
  const breaks = chars.flatMap((c,i) => /[，、；：。！？…,.!?;:]/u.test(c) &&
    i > 0 && i < chars.length - 1 && !/[\p{P}\s]/u.test(chars[i + 1]) ? [i + 1] : []);
  const starts = new Array(chars.length);
  let left = 0, t = seconds(first), previousGap = -1;
  for (const right of [...breaks, chars.length]) {
    const ideal = seconds(first + (last - first) * right / chars.length);
    const gap = right === chars.length ? -1 : gaps.reduce((best, item, i) =>
      i > previousGap && Math.abs(item[0] - ideal) <= 0.45 &&
      (best < 0 || Math.abs(item[0] - ideal) < Math.abs(gaps[best][0] - ideal)) ? i : best, -1);
    const end = Math.max(t, gap < 0 ? ideal : gaps[gap][0]);
    const count = right - left;
    for (let i = 0; i < count; i++) starts[left + i] = t + (end - t) * i / Math.max(1, count - 1);
    left = right;
    t = gap < 0 ? end : gaps[gap][1];
    if (gap >= 0) previousGap = gap;
  }
  return starts.map(at => Number(at.toFixed(3)));
}

export async function decodeCaptionPcm(ffmpeg, bytes) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ['-nostdin','-hide_banner','-loglevel','error','-i','pipe:0',
      '-vn','-ac','1','-ar','8000','-f','s16le','pipe:1'], { windowsHide:true, stdio:['pipe','pipe','ignore'] });
    const data = [];
    child.stdout.on('data', chunk => data.push(chunk));
    child.stdin.on('error', reject);
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve(Buffer.concat(data)) : reject(Error('Opus decode failed')));
    child.stdin.end(bytes);
  });
}
