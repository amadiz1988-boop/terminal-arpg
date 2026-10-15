// Anonymous GET only. No credentials, response bodies or unfiltered headers in output.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

export const resources = Object.freeze([
  '/', '/game-background.js?v=glass-v1', '/mobile-nav.js?v=g108-v4',
  '/ro/client/ui/login-background-lofi-07-wide-poring-2-patch.png',
  '/ro/client/ui/login-background-lofi-07-wide-poring-2.png',
  '/ro/client/ui/login-background-lofi-07-wide-poring-1-patch.png',
]);
const allowedHeaders = new Set(['cache-control', 'etag', 'content-encoding',
  'content-length', 'cf-cache-status', 'server-timing']);
const format = '\nG259 %{http_code} %{http_version} %{time_namelookup} %{time_connect} %{time_appconnect} %{time_starttransfer} %{time_total} %{size_download} %{num_connects}\n';

export function parseTiming(output) {
  const match = /^G259 (\d{3}) (\S+) ([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) (\d+)$/m.exec(output);
  if (!match) throw Error('TIMING_MISSING');
  const headers = {};
  for (const line of output.split(/\r?\n/)) {
    if (/^HTTP\//.test(line)) { for (const key of Object.keys(headers)) delete headers[key]; }
    const h = /^([^:]+):\s*(.*)$/.exec(line);
    if (h && allowedHeaders.has(h[1].toLowerCase())) headers[h[1].toLowerCase()] = h[2];
  }
  return { status: Number(match[1]), http: match[2], dns: +match[3], connect: +match[4],
    tls: +match[5], ttfb: +match[6], total: +match[7], bytes: +match[8], connections: +match[9], headers };
}

export async function measure(origin, concurrency = 1, rounds = 1, run = promisify(execFile)) {
  const url = new URL(origin);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash ||
      !['play.g8land.com', '127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw Error('ORIGIN_REJECTED');
  if (![1, 3].includes(concurrency) || ![1, 3].includes(rounds)) throw Error('BOUNDS_REJECTED');
  const pending = Array.from({ length: rounds }, (_, round) => resources.map(path => ({ round: round + 1, path }))).flat();
  const samples = [];
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (pending.length) {
      const item = pending.shift();
      try {
        const { stdout } = await run(process.platform === 'win32' ? 'curl.exe' : 'curl', [
          '-q', '-sS', '--request', 'GET', '--max-time', '15', '--max-filesize', '2097152',
          '-H', 'Accept-Encoding: gzip', '-o', process.platform === 'win32' ? 'NUL' : '/dev/null',
          '-D', '-', '-w', format, new URL(item.path, url).href,
        ], { windowsHide: true, timeout: 17000, maxBuffer: 32768 });
        samples.push({ ...item, ...parseTiming(stdout) });
      } catch { samples.push({ ...item, error: 'GET_FAILED' }); }
    }
  }));
  const failed = samples.some(s => s.error || s.status !== 200);
  return { result: failed ? 'BLOCKED' : 'PASS', firstFailedLayer: failed ? 'API' : null,
    measuredAt: new Date().toISOString(), concurrency, rounds, samples };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await measure(process.argv[2] ?? 'https://play.g8land.com',
      Number(process.argv[3] ?? 1), Number(process.argv[4] ?? 1));
    console.log(JSON.stringify(result, null, 2));
    if (result.result !== 'PASS') process.exitCode = 1;
  } catch { console.log(JSON.stringify({ result: 'BLOCKED', firstFailedLayer: 'API', error: 'ARGUMENT_REJECTED' })); process.exitCode = 1; }
}
