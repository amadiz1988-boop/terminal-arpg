// 在伺服器本機點播天氣：把點播單寫進伺服器設定檔（state-sse-rollout.json 的 weatherOrders），再打既有的本機重新讀設定，
// 經既有的推送送給正在玩的玩家，不用重新整理。只能在伺服器那台電腦上跑，沒有對外開放的網址。
// 用法：
//   node scripts/weather-order.mjs 流星雨 斐揚 10:50 [--強度 0.8] [--多久 12] [--測試帳號] [--硬排]
//   node scripts/weather-order.mjs 流星雨 斐揚 馬上
//   node scripts/weather-order.mjs 清單
//   node scripts/weather-order.mjs 取消 編號
// 時間一律台灣時間，寫的是「最強開始」的時刻；預報在 30 分鐘前發布、15 分鐘前開始形成，之後減弱 8 分鐘。
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cycleAt, cycleEvents } from '../ops/ro-stack/dashboard/odin-weather-events.mjs';
import { formatTaipei, normalizeOrders, orderClashes, orderEvent, orderableKinds, taipeiIso, validateOrder } from '../ops/ro-stack/dashboard/odin-weather-orders.mjs';
import { KINDS, placeName } from '../ops/ro-stack/dashboard/odin-weather-spots.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 設定檔位置和 dashboard.mjs 同一條規則：RO_RUNTIME_ROOT 有給就用它，沒有就用 repo 旁邊的 .local/ro-stack
export const settingsPathOf = env => join(env.RO_RUNTIME_ROOT ? resolve(env.RO_RUNTIME_ROOT) : join(ROOT, '.local', 'ro-stack'), 'dashboard', 'state-sse-rollout.json');

const USAGE = `用法（在伺服器那台電腦上執行，時間一律台灣時間，寫的是最強開始的時刻）：
  node scripts/weather-order.mjs 流星雨 斐揚 10:50
  node scripts/weather-order.mjs 流星雨 斐揚 馬上
  node scripts/weather-order.mjs 流星雨 斐揚 明天 01:00
可以加：
  --強度 0.8    0.1～1，不填就是 1（最強）
  --多久 12     最強持續幾分鐘，不填就是 15
  --測試帳號    只有測試帳號看得到，一般玩家不會收到
  --硬排        那個時段、那個地方已經有別的天氣時，還是排上去，蓋掉原本的
另外兩個用法：
  node scripts/weather-order.mjs 清單
  node scripts/weather-order.mjs 取消 編號
現在可以點播的天氣：${orderableKinds().map(k => k.name).join('、')}`;

async function readSettings(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error(`設定檔讀不了（${path}）：${error.message}。先把設定檔修好再排，免得把原本的設定蓋掉。`);
  }
}
async function writeSettings(path, settings) { // 先寫旁邊的暫存檔再換名，寫到一半斷電也不會留下半份設定
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  await writeFile(tmp, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  await rename(tmp, path);
}
// 既有的重新讀設定流程（只准本機打，dashboard.mjs 那邊也只認本機）：改完立刻推給開著的頁面
async function reloadServer(env) {
  const port = Number(env.RO_DASHBOARD_PORT) || 8788;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/internal/config-reload`, { method: 'POST', signal: AbortSignal.timeout(5000) });
    return response.ok ? { ok: true } : { ok: false, status: response.status };
  } catch (error) { return { ok: false, down: error?.cause?.code === 'ECONNREFUSED' || error?.name === 'TimeoutError', message: error.message }; }
}
const describe = order => `編號 ${order.id}：${placeName(order.place)}的${KINDS[order.kind].name}，台灣時間 ${formatTaipei(order.peakAt)} 最強（預報 ${formatTaipei(orderEvent(order).phases.announce)} 開始，約 ${formatTaipei(orderEvent(order).phases.clear)} 結束），強度 ${order.strength}，最強約 ${order.durationMin} 分鐘${order.testOnly ? '，只有測試帳號看得到' : ''}${order.hard ? '，硬排' : ''}`;
const stateOf = (order, now) => { const p = orderEvent(order).phases; return now < p.announce ? '還沒開始' : now < p.warn ? '預報中' : now < p.peak ? '形成中' : now < p.fade ? '最強中' : '減弱中'; };

function parseAdd(args) {
  const positional = [], options = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i], [name, inline] = arg.startsWith('--') ? arg.split(/=(.*)/s).slice(0, 2) : [arg, undefined];
    if (name === '--測試帳號' || name === '--硬排') { if (inline !== undefined) throw new Error(`${name} 後面不用加值。\n${USAGE}`); options[name] = true; }
    else if (name === '--強度' || name === '--多久' || name === '--設定檔') { const value = inline ?? args[++i]; if (value === undefined) throw new Error(`${name} 後面要填一個值（例如 ${name} ${name === '--強度' ? '0.8' : name === '--多久' ? '12' : '路徑'}）。`); options[name] = value; }
    else if (arg.startsWith('--')) throw new Error(`不認得的選項「${arg}」。\n${USAGE}`);
    else positional.push(arg);
  }
  if (positional[2]?.startsWith('明天') && positional[2] !== '明天') positional.splice(2, 1, '明天', positional[2].slice(2)); // 明天01:00 也收
  if (positional[2] === '明天' && positional[3]) positional.splice(2, 2, `明天 ${positional[3]}`);
  if (positional.length !== 3) throw new Error(`要填三樣：天氣、地點、時間（例如：流星雨 斐揚 10:50）。你填的是：${positional.join(' ') || '（什麼都沒填）'}。\n${USAGE}`);
  return { kindName: positional[0], placeName: positional[1], timeText: positional[2], strengthText: options['--強度'], durationText: options['--多久'], testOnly: options['--測試帳號'] === true, hard: options['--硬排'] === true, settingsPath: options['--設定檔'] };
}

// 那個時段、那個地方已經有什麼天氣（自動排程的＋已經排好的點播單）
function clashesOf(candidate, existing) {
  const event = orderEvent({ ...candidate, id: 0 }), auto = [];
  for (let c = cycleAt(event.phases.announce); c <= cycleAt(event.phases.clear); c++) auto.push(...cycleEvents(c));
  return [...auto.filter(e => !e.held && orderClashes(e, event)).map(e => `自動排程的「${e.name}」在${e.placeName}（台灣時間 ${formatTaipei(e.phases.announce)}～${formatTaipei(e.phases.clear)}）`),
    ...existing.map(orderEvent).filter(e => orderClashes(e, event)).map(e => `已經排好的編號 ${e.orderId}「${e.name}」在${e.placeName}（台灣時間 ${formatTaipei(e.phases.announce)}～${formatTaipei(e.phases.clear)}）`)];
}

export async function run(argv, { env = process.env, now = Date.now(), log = console.log, reload = () => reloadServer(env) } = {}) {
  const [command, ...rest] = argv;
  if (!command || command === '--help' || command === '-h' || command === '說明') { log(USAGE); return command ? 0 : 1; }
  const settingsFlag = argv.indexOf('--設定檔'), path = settingsFlag >= 0 && argv[settingsFlag + 1] ? resolve(argv[settingsFlag + 1]) : settingsPathOf(env);
  const settings = await readSettings(path), existing = normalizeOrders(settings.weatherOrders, { now }); // 過期的順手清掉
  const save = async orders => { settings.weatherOrders = orders.map(o => ({ id: o.id, kind: o.kind, place: o.place, peakAt: taipeiIso(o.peakAt), durationMin: o.durationMin, strength: o.strength, ...(o.testOnly ? { testOnly: true } : {}), ...(o.hard ? { hard: true } : {}) })); await writeSettings(path, settings); };
  const tell = async () => {
    const result = await reload();
    if (result.ok) { log('已經請伺服器重新讀設定，正在玩的玩家不用重新整理就會看到。'); return 0; }
    if (result.down) { log('提醒：連不到伺服器重新讀設定（伺服器可能沒開）。點播單已經存好，伺服器啟動或下次重新讀設定時就會生效。'); return 0; }
    log(`警告：點播單已經存好，但伺服器重新讀設定失敗（${result.status ? `HTTP ${result.status}` : result.message}），玩家要等下次重新讀設定才會看到。`);
    return 1;
  };
  if (command === '清單') {
    if (existing.length !== (settings.weatherOrders?.length ?? 0)) await save(existing); // 過期的清掉，不用打擾伺服器（它讀的時候本來就會清）
    if (!existing.length) { log('目前沒有點播單。'); return 0; }
    for (const order of existing) log(`${describe(order)}（${stateOf(order, now)}）`);
    return 0;
  }
  if (command === '取消') {
    const id = Number(rest[0]);
    if (!Number.isSafeInteger(id) || id <= 0 || rest.length !== 1) throw new Error(`取消要填編號（例如：取消 3）。先跑「清單」看有哪些編號。`);
    const order = existing.find(o => o.id === id);
    if (!order) throw new Error(`沒有編號 ${id} 的點播單。${existing.length ? `現在有的編號：${existing.map(o => o.id).join('、')}。` : '目前一張點播單都沒有。'}`);
    await save(existing.filter(o => o.id !== id));
    log(`已取消${describe(order)}。`);
    return tell();
  }
  const input = parseAdd(argv), candidate = validateOrder(input, now), clash = clashesOf(candidate, existing);
  if (clash.length && !candidate.hard) throw new Error(`那個時段、那個地方已經有天氣了，沒有排下去：\n${clash.map(c => `  ${c}`).join('\n')}\n換個時間或地點，或加上 --硬排 蓋掉原本的。`);
  const id = Math.max(Number(settings.weatherOrderNextId) || 1, ...existing.map(o => o.id + 1), 1);
  settings.weatherOrderNextId = id + 1; // 編號不重用：玩家手機記得播過哪一張，重用會讓新的一張播報被當成播過
  const order = { ...candidate, id };
  await save([...existing, order]);
  log(`已排好${describe(order)}。`);
  if (clash.length) log(`硬排蓋掉的是：${clash.join('；')}。`);
  if (settings.weatherArt !== true) log('提醒：設定檔裡的 weatherArt 還沒開，玩家現在看不到任何天氣事件；開了之後這張單照樣生效。');
  return tell();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => { console.error(error.message); process.exitCode = 1; });
}
