// G8L-211 和世界樹的 NPC 聊天（使用者 12/25）：玩家一句 → 先過程式檢查 → DeepSeek 用他的個性回一句 → 再過一次檢查 → 用既有的 social 推送送回。
// 只有這裡碰得到金鑰（程序環境變數 DEEPSEEK_API_KEY）。NPC 沒有任何權限：只回一句話和一個心情，不送遊戲指令、不碰資料庫。
// 三樣少一樣就整個關閉、按鈕不出現：金鑰、私有規則檔 <runtime>/npc-chat/rules.json（指示詞與擋字，不進 repo）、總開關 <runtime>/npc-chat/config.json 的 enabled。
// 人物設定：npc-chat-people.json，加一個人＝加一筆。對話內容與錄音只留在記憶體，不寫檔、不進記錄；用量檔只有帳號編號、次數和金額；每天一行的總結在 daily.jsonl（node scripts/npc-chat-report.mjs 看）。
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { climateOf, gameHour, weatherAt } from './dashboard/odin-gfx-sky.mjs';
import { createAnswers, shareable } from './npc-answers.mjs';
import { NEAR, createBackup, kinOf, wantsOut } from './npc-backup.mjs';
import { loadNpcFixedVoice } from './npc-fixed-voice.mjs';
import { createLiveVoice, voiceCost } from './npc-live-voice.mjs';
import { createVoiceStore } from './npc-voice-store.mjs';
import { traditional } from './zh-tw.mjs';

export const DEFAULTS = Object.freeze({
  enabled: false, turns: 10, // 一次聊幾句
  chatsPerDay: 5, // 每人每天幾次
  tap: false, // 玩家可以點居民搭話（使用者 12/26）：不算在 chatsPerDay 裡、沒有次數上限
  stand: false, // 站著不動的 NPC 也能點了聊天（使用者 12/29）：人設在私有檔 stand.json；要和 tap 一起開
  dailyTwd: 50, // 文字：全服每天最多花多少（新台幣）；到了就說存好的話，隔天重新算。0 或 null ＝不限制
  fixedVoice: false, // 固定語音：true ＝全部的人；[帳號編號, …] ＝只有這幾個帳號聽得到（上線前試聽）
  liveVoice: false, // 現場想的話也出聲（付費，npc-live-voice.mjs）：true／[帳號編號, …]，同上
  liveVoiceDailyTwd: 50, liveVoicePersonTwd: 10, // 一天最多花多少（新台幣）：全服合計、每個帳號。到了就只出字；0 或寫錯＝一毛都不花
  liveVoiceMs: 4000, liveVoiceAtOnce: 4, // 一句最多等多久、全服同時產生幾句
  liveVoiceKeepMB: 2048, // 付過錢的聲音在硬碟最多留多少（npc-voice-store.mjs）；0＝不留
  reuseAnswers: false, // 同一種問題重用他說過的回答（npc-answers.mjs）：只存 NPC 的話
  timeoutMs: 8000, idleMs: 180000, voicePerChat: 12, voiceMs: 15000,
});
export const MOODS = Object.freeze(['calm', 'happy', 'surprise', 'shy', 'angry', 'sad', 'sleepy', 'effort', 'yield']); // 臉跟著換（odin-npc-chat.mjs MOODS）；不在清單就用 calm
export const HELP = '在台灣可以打 1925 安心專線，24 小時都有人接；不在台灣，請打當地的求助專線。';
export const TEXT_MAX = 100, REPLY_MAX = 90;
const API = 'https://api.deepseek.com', MODEL = 'deepseek-flash', TWD = 32.5;
const PRICE = { hit: 0.003, miss: 0.15, out: 0.6, hour: 0.116 }; // 美元：每百萬 token（離峰）、語音每小時
const TYPICAL = { prompt_tokens: 3130, prompt_cache_hit_tokens: 2860, completion_tokens: 33 }; // 一句平常的用量（實測 16 句的平均），算省了多少錢用
const DOWN = 3, RETRY = 600e3, HURRY = 3000; // DeepSeek 連續失敗幾次就先不叫；多久由一位玩家的真實發話順便試一次；失敗過之後最多等多久
const VOICE_BYTES = ms => 44 + 32 * ms + 3200; // 16 kHz、16 位元、單聲道
// 想不開的念頭：私有清單之外，這幾個字一定在（清單壞了也擋得到）
const CRISIS = /不想活|活不下去|自殺|輕生|自殘|割腕|想結束(?:自己|生命|一切)|(?<!笑)死了算了|不如死|(?<![到得笑])想死(?![你妳他她]|我了)|想去死|想傷害自己|傷害我自己/;
const POLITICS = /選舉|總統|立委|政黨|統獨|藍綠|投票給/;
const AI_WORD = /AI|\b(?:ai|bot|robot)\b|人工智慧|人工智能|機器人|程式|模型/;
const HUMAN = /真人|我(?:就|不就|明明|正|人)*(?:站|坐)?在(?:你|妳)(?:面前|眼前)|活人|像假的|有血有肉|我(?:當然|本來就|就|也|才)?是(?:個|一個)?人(?:類|啊|啦|，|。|！|$)/; // 不拿自己是人當答案
const GIVE = /(?:給你|送你|幫你(?:加|改|升|弄)).{0,8}(?:道具|裝備|武器|卡片|金幣|錢|zeny|等級|點數|寶物)/i;
const AGE = new Set(['兒童', '小學生', '國中生', '国中生', '初中生', '未成年', 'child', 'kid']); // 玩家說自己的年紀不算髒話，交給模型照規則回
const KEYS = ['female', 'male', 'moreFemale', 'moreMale', 'toneFemale', 'toneMale'];

export const taiwanDay = ms => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);
// 尖峰（價錢兩倍）：UTC 週一到週五 01–04、06–10
export const peak = ms => { const d = new Date(ms), h = d.getUTCHours(), w = d.getUTCDay(); return w > 0 && w < 6 && ((h >= 1 && h < 4) || (h >= 6 && h < 10)); };
export function costOf(usage, ms) {
  const hit = Number(usage?.prompt_cache_hit_tokens) || 0, all = Number(usage?.prompt_tokens) || 0, out = Number(usage?.completion_tokens) || 0;
  return (hit * PRICE.hit + Math.max(0, all - hit) * PRICE.miss + out * PRICE.out) / 1e6 * (peak(ms) ? 2 : 1) * TWD;
}
// 站著不動的 NPC（私有檔 <runtime>/npc-chat/stand.json，不進 repo）：{ v: 1, people: [人設（同 npc-chat-locals.json）＋ voice 聲音編號、face 借哪張人像、stand { hi, bye, re, tap } ], quiet: { 城: [{ ids, hi, emo }] } }。缺東西的那位不收；編號多一段「:代號」＝同一個位子輪班的其中一人，手機照輪值挑；quiet：還不能聊的人與動物，點了只轉過來、冒表情、說一句
const SAYS = ['ident', 'internal', 'task', 'item', 'blocked', 'news', 'limit', 'leave', 'fallback', 'crisis'], full = (o, keys) => keys.every(k => Array.isArray(o?.[k]) && o[k].length > 0);
const standable = p => /^[a-z0-9_]+:\d+:\d+,\d+(:[a-z0-9-]+)?$/.test(p?.id) && p.id.startsWith(`${p.town}:`) && typeof p.name === 'string' && p.name !== '' && full(p, ['who', 'why', 'tag', 'look', 'ex', 'bye']) && Array.isArray(p.rel) && Array.isArray(p.habit) && full(p.say, SAYS) && full(p.stand, ['hi', 'bye', 're']) && full(p.stand.tap, ['hi']);
export const cleanText = value => String(value ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();

export function createGuard(rules) {
  const re = Object.fromEntries(Object.entries(rules.re).map(([k, v]) => [k, new RegExp(v, 'i')]));
  const flat = s => s.toLowerCase().replace(/[\s・·.\-_~*、,，。!！?？'"`|/\\]/g, '').replace(/媽媽|媽咪|爸媽|(?<=[我當])媽(?=的)|三小(?=時)/g, '□'), has = (list, s) => list.some(w => s.includes(w));
  const contact = s => { const raw = s.replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xfee0)).replaceAll('＠', '@');
    return re.link.test(raw) || re.domain.test(raw) || re.social.test(raw) || re.socialShort.test(raw) || /@[a-z0-9_.]{2,}/i.test(raw) || /\d{7,}/.test(raw.replace(/[\s\-.()（）+＋]/g, '')); };
  const swear = rules.swear.filter(w => !AGE.has(w)), bad = rules.bad.filter(w => !AGE.has(w));
  return {
    rude: text => has(swear, flat(text)) && /[你妳您]/.test(text), // 真的在罵他，不是隨口一句「靠北好累」
    // 玩家的話：'' ＝交給模型；其他＝直接用他存好的那種話回，不叫模型
    ask(text) {
      if (CRISIS.test(text) || re.crisis.test(text)) return 'crisis';
      if (has(swear, flat(text)) || contact(text)) return 'blocked';
      if (POLITICS.test(text)) return 'news';
      if (re.internal.test(text)) return 'internal';
      if (re.ident.test(text)) return 'ident';
      if (has(bad, flat(text))) return 'blocked';
      return re.math.test(text) || re.task.test(text) ? 'task' : '';
    },
    // 模型的話：'' ＝可以說；其他＝換成存好的
    answer(text) {
      if (AI_WORD.test(text) || HUMAN.test(text)) return 'ident';
      if (/[a-z]{4,}/i.test(text) && !contact(text)) return 'task'; // 他們不會說外文，也不寫程式碼
      if (text.length < 1 || text.length > REPLY_MAX || has(rules.swear, flat(text)) || contact(text) || /[{}<>]|\*\*/.test(text)) return 'fallback';
      return GIVE.test(text) ? 'item' : '';
    },
  };
}

const VEIL = { internal: '（他問了一件你聽不懂、也跟這裡無關的事，好像是想打聽別人家的祕密。你不知道，也不想管）', news: '（他提起他們那邊很沉重的大事。你不聊這個，溫和帶開）' }; // 這兩種原話不送模型
const TOWNS = { prontera: '普隆德拉' }, HUB = 'g8l_hub', townOf = p => (p.town === HUB ? null : p.town); // 人物表 town → 城名；世界樹站著的人（town: g8l_hub）和其他居民一樣是來作客的，不算本地人
export function buildSystem(rules, p) {
  const he = p.sex === '男', you = he ? '你' : '妳', list = rows => rows.map(r => `- ${Array.isArray(r) ? r[0] : r}`).join('\n');
  const at = townOf(p) && (p.city ?? TOWNS[p.town] ?? '這座城'), local = !at ? s => s : s => s.replace(/^這裡是世界樹.*?作客的旅人，/, `這裡是${at}。${p.guest ? `${you}從外地來，現在待在這座城，` : `${you}從小就住在這座城，是本地人，`}`).replace(/【[^】\n]*都在世界樹】[\s\S]*?(?=\n\n【|$)/, `【${you}住的地方】\n- ${p.guest ? `${you}從外地來，現在待在${at}。除了家鄉和這裡，別的城沒去過，也沒去過世界樹` : p.far ? `${you}常在外面跑，去過的地方只有「${you}是誰」寫到的，也沒去過世界樹` : `${you}一輩子都住在${at}，沒有去過別的城，也沒去過世界樹`}。別的地方都是聽旅人說的，不要說自己去過。\n- 波利和冒險者對${you}來說天天都看得到，很平常。`).replaceAll(`${you}只是來作客聊天的`, `${you}只是住在這裡的人`); // RO 本地人不出城（使用者 12/25）
  return [local(he ? rules.male : rules.female), local(he ? rules.moreMale : rules.moreFemale),
    `【${you}是誰】\n${you}是${p.name}。這些是${you}做過的事：\n${list(p.who)}\n- ${at ? '住在這裡' : '來這裡的原因'}：${p.why[0]}`,
    `【${you}的個性】\n${p.traits}\n喜歡：${p.likes}\n討厭、地雷：${p.hates}`,
    `【${you}怎麼說話】\n${p.style}\n口頭禪（偶爾用）：${p.tag.map(t => `「${t}」`).join('')}\n${you}絕不會：${p.never}`,
    `【${you}和其他人】\n${p.rel.map(r => `- ${r[0]}：${r[1]}`).join('\n')}`,
    `【${you}在這裡的樣子】\n${list([...p.look, ...p.habit])}`,
    `【${you}都這樣回（只是示範口氣，不要照抄）】\n${p.ex.map(([a, reply, mood]) => `冒險者：${a}\n${you}：${JSON.stringify({ reply, mood })}`).join('\n')}`,
    ...(p.quirk ? [`【${you}的招牌】\n${p.quirk}。\n平常不用帶；有提醒${you}「帶一點招牌」的那一句才帶，短短的、順著話題，用在自己眼前的事上。歌詞一句都不用。`] : []),
    ...(p.star ? [`【${you}的名字】\n${you}叫${p.name}，名字剛好和一位明星很像，常被認錯，${you}覺得很好玩：\n- 第一次被問是不是那位明星：照${you}的個性裝成本人，例如「${p.star.say[0][0][1]}」\n- 再被追問：繼續硬拗，但是和${you}真正在做的事打架，越說越露餡，例如「${p.star.say[1][0][1]}」\n- 第三次以後：招認是開玩笑，報上自己的名字「${p.name}」；招認過就不再裝。\n- 笑點都在${you}自己身上。不提那位明星本人的感情、家庭、新聞、爭議、身價，不評論他，歌詞一句都不用，不替他發言、代言、簽名。冒險者沒提，${you}就不提明星。`] : []),
    he ? rules.toneMale : rules.toneFemale].join('\n\n');
}
const WEATHER = w => w.rain > 0.02 ? '下雨' : w.snow > 0.02 ? '下雪' : w.fog > 0.3 ? '起霧' : w.cloud > 0.6 ? '陰天' : '晴天';
const skyOf = (ms, map) => { const w = weatherAt(map, ms), h = gameHour(ms); return w.rain > 0.02 ? 'rain' : h < 5 || h >= 19 ? 'night' : w.snow > 0.02 || w.fog > 0.3 || w.cloud > 0.6 ? 'cloud' : 'sun'; };
const partOf = ms => { const h = gameHour(ms); return h < 5 || h >= 19 ? '晚上' : h < 8 ? '清晨' : h < 11 ? '早上' : h < 14 ? '中午' : h < 17 ? '下午' : '傍晚'; };
export const nowFacts = (ms, map = 'g8l_hub') => [`在世界樹底下，現在是${partOf(ms)}，${WEATHER(weatherAt(map, ms))}`];
// 在野外、在別的城裡（town）遇到（使用者 12/25）：place＝伺服器自己查到的 { map, name }，查不到是 null；beaten：剛輸給這位玩家。只有固定的字，網頁傳來的文字一個都不進來
export function fieldFacts(ms, place, beaten, town = false) {
  const sky = place && climateOf(place.map) !== 'indoor' ? `，${WEATHER(weatherAt(place.map, ms))}` : '';
  return [`${town ? `你現在出門在外，在${place?.name ? `「${place.name}」這座` : '別的'}城裡` : place?.name ? `你現在出門在外，在「${place.name}」` : '你現在出門在外，在野外'}，不在世界樹底下；世界樹是你平常落腳的地方${town ? '，冒險者沒問就不要提' : ''}。現在是${partOf(ms)}${sky}`, ...(beaten ? ['你剛才跟這位冒險者打了一場，你輸了'] : [])];
}
// 現場資訊（看風景、搭船搭飛空艇的居民，使用者 12/29）：手機開口時多帶 live { at 場合, leg 航段, state 他的狀態, nth 第幾次, said 剛說過的固定台詞編號 }，只收代號；變成句子的對照由 createNpcChat 的 live(代號, { npc, account, ms }) 給，沒接就沒有
const CODE = /^[a-z][a-z0-9_-]{0,39}$/, LIVE = { at: v => CODE.test(v), leg: v => CODE.test(v), state: v => CODE.test(v), nth: v => [1, 2, 3].includes(v), said: v => typeof v === 'string' && /^[\w:-]{1,40}$/.test(v) };
export function liveOf(v) { if (typeof v?.at !== 'string') return null; const L = Object.keys(LIVE).filter(k => v[k] !== undefined); return L.every(k => (k === 'nth' || typeof v[k] === 'string') && LIVE[k](v[k])) ? Object.fromEntries(L.map(k => [k, v[k]])) : null; }
// 輪流出門（使用者 12/25）：在外面的人知道自己在旅行；留在樹下的人知道誰出門了。理由只從他自己的人設來
export const tripFact = p => `你正在出門旅行，過一陣子就回去；問起為什麼出門，只從你自己${p.likes ? `喜歡的事（${p.likes}）` : '的個性'}講，不編新的來歷、任務或同伴`;
export const goneFacts = (p, names) => { const L = names.filter(n => n && n !== p.name); return L.length ? [`現在出門旅行、不在世界樹的人：${L.join('、')}。只有被問到誰不在、或問到這幾位時才說：他出門了，過一陣子會回來；你不知道他去了哪裡`] : []; };
// 每一句現算的提醒，免得五個人都講一樣長、一樣的開頭（使用者 12/25：不要讓玩家覺得在跟 AI 說話）
const PACE = ['很短，3 到 10 個字，像隨口應一聲', '一句話，10 到 20 個字', '可以多說一點，一到兩句，20 到 45 個字'];
export const paceOf = (p, msg, r) => /長一點|多說|多講|詳細|說說|故事|然後呢|為什麼|難過|好累|心情/.test(msg) ? 2 : p.brief ? (r < 0.6 ? 0 : r < 0.92 ? 1 : 2) : r < 0.3 ? 0 : r < 0.75 ? 1 : 2;
const SHOP = /全聯|7-?11|小七|(?<![你妳我他她們])全家(?!人|福|都|一起)|萊爾富|超商|超市|便利商店|好市多|costco|家樂福|大潤發|寶雅|屈臣氏|康是美|星巴克|路易莎|麥當勞|肯德基|摩斯|必勝客|五十嵐|50嵐|ikea|宜家|誠品|蝦皮|foodpanda|uber/i;
export function nudges(p, turns, msg = '') {
  const mine = turns.filter(t => t.npc).map(t => t.text), theirs = turns.filter(t => !t.npc).map(t => t.text).join('\n'), own = JSON.stringify([p.who, p.traits, p.likes, p.style, p.look, p.habit, p.tag]), out = [];
  if (SHOP.test(msg)) out.push(`他說的是他們那邊賣東西的地方，你猜得到，不要問那是什麼、不要說沒聽過、不要重複店名；從你喜歡或在意的事（${p.likes}）接一句，不編開到幾點`);
  const starts = [...new Set(mine.slice(-2).map(s => /^(?:…+|[^，。？！、…]{1,4}[，。？！、…])/.exec(s)?.[0]).filter(Boolean))]; if (starts.length) out.push(`前兩句的開頭是${starts.map(s => `「${s}」`).join('')}，這句換個開頭`);
  if (/？$/.test(mine.at(-1) ?? '')) out.push('上一句問過了，這句不要問');
  const near = mine.slice(-4), seen = new Set(); for (const s of near) for (let k = 0; k + 2 <= s.length; k++) { const w = s.slice(k, k + 2); if (/^[\u4e00-\u9fff]{2}$/.test(w) && own.includes(w) && !theirs.includes(w) && near.filter(x => x.includes(w)).length > 1) seen.add(w); }
  if (seen.size) out.push(`${[...seen].slice(0, 4).map(w => `「${w}」`).join('')}最近講過了，這句不要再提`); return out;
}
export const isSad = msg => /難過|傷心|想哭|哭了|被罵|心情(很|好|真|超)?(不好|差|糟|爛)|沮喪|好委屈|失戀|分手/.test(msg ?? '');
const SOUR = ['', '不久前{你}主動跟他打招呼，他沒理{你}。{你}有點悶，淡淡的', '不久前{你}主動跟他打招呼，他叫{你}走。{你}還在鬧小彆扭，話比較少', '不久前他罵過{你}。{你}還不高興，話很少，但沒有要走'];
export function buildUser(p, c) { // c：{ asked 玩家主動來搭話, cold 他心裡的疙瘩 0～3, msg, turns, nth, last, care, facts }；msg 空＝他先開口
  const you = p.sex === '男' ? '你' : '妳', prev = c.turns.map(t => `${t.npc ? you : '冒險者'}：${t.text}`).join('\n');
  return [`【現在】（真的事實，用得到才用；沒寫的就是不知道）\n${c.facts.map(f => '- ' + f).join('\n')}`, prev && `前面的對話：\n${prev}`,
    c.msg ? `冒險者現在說：\n<comment>${cleanText(c.msg)}</comment>` : `${c.asked ? `冒險者主動走過來找${you}說話` : `冒險者答應停下來跟${you}聊`}。${you}先開口：${c.cold ? '只說短短一句，一聽就知道還悶著，不熱絡、不關心他、不問他問題；要提到什麼，' : '說一件小事讓他好接話，'}只能是上面【現在】寫的，或${you}自己平常的習慣、對這裡的看法；不要編看到了什麼，不要猜他的長相和裝備，不要自我介紹。`,
    c.cold && !c.care && !isSad(c.msg) && `${SOUR[c.cold].replaceAll('{你}', you)}。不罵他、不挖苦。他好好說話或道歉，就一句比一句軟化；一直友善就和好。`,
    c.care && '他剛才說了很難過的話。這一句要溫和、認真，不開玩笑，不要急著走。',
    !c.care && isSad(c.msg) && '他在難過。先站在他這邊，溫和一點；不說是他做不好，不挑他的外表，不叫人喝酒解悶，不開玩笑也不帶招牌。',
    c.msg && `這句多長：${PACE[c.pace ?? 1]}。${nudges(p, c.turns, c.msg).map(s => s + '。').join('')}${c.quirk ? '這一句順著話題帶一點招牌，還是要先回應他。' : ''}`,
    c.off ? `他${c.off === 'bye' ? '要走了' : '不想聊了'}。識相一點：用${you}的方式說一句短的就走，${c.care || isSad(c.msg) ? '溫和，不開玩笑' : '可以有點個性，但不罵他'}；不挽留、不問問題、不講道理。${you}平常會這樣收尾（示範，不要照抄）：${p.bye.join('／')}` : c.last ? `這是最後一句。先回應他這句，再用${you}的方式走開。${you}平常會這樣收尾（示範，不要照抄）：${p.bye.join('／')}` : c.msg && `這是第 ${c.nth} 句，還沒到最後一句。`,
    c.msg && !c.last && !c.off && '輸出的 JSON 多一個 "leave"：平常填 ""。他不想跟你聊了、要你走開、嫌你煩或嫌跟你講話沒意思，就填 "no"（好好講的）或 "mad"（生氣、罵你）；拐彎說的也算：趕時間、先到這裡、叫你去找別人、要你別纏著他、說你再講他要生氣、問你聊夠了沒。他說再見填 "bye"。填了，reply 就是你識相離開的那一句：短、不挽留、不問問題。只是不想聊某件事、回答你「不要」、抱怨別的事、心情不好、開玩笑，都填 ""。',
    c.msg && `問到${you}的往事、${you}和別人發生過的事，上面沒寫的就說忘了、不想說，或帶回眼前，不要編。`].filter(Boolean).join('\n\n');
}
const GOING = /我(?:就|還是|先|也)*(?:不(?:吵|煩|打擾|耽誤)你|(?:這就|自己會|先)走(?!過|到|去看))/; // 他自己都說「那我不吵你了」，就真的要走
const LEAVE = new Set(['no', 'mad', 'bye']); // 玩家要他走：好好說的、生氣的、道別
export function parseReply(content) {
  try { const v = JSON.parse(String(content)); let text = traditional(String(v?.reply ?? '')).replace(/\s+/g, ' ').trim(); if ((text.match(/」/g) ?? []).length > (text.match(/「/g) ?? []).length) text = text.replace(/」(?!.*」)/, ''); return text ? { text, mood: MOODS.includes(v.mood) ? v.mood : 'calm', ...(LEAVE.has(v.leave) ? { leave: v.leave } : {}) } : null; } catch { return null; }
}
// 只收 16 kHz、16 位元、單聲道的 WAV；回傳長度（毫秒），不對回 0
export function wavMs(b) {
  if (b.length < 45 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 16) !== 'WAVEfmt ' || b.readUInt32LE(16) !== 16 || b.readUInt16LE(20) !== 1 || b.readUInt16LE(22) !== 1 ||
    b.readUInt32LE(24) !== 16000 || b.readUInt16LE(34) !== 16 || b.toString('latin1', 36, 40) !== 'data' || b.readUInt32LE(40) !== b.length - 44) return 0;
  return (b.length - 44) / 32;
}

const fresh = day => ({ day, twd: 0, calls: 0, voices: 0, fails: 0, outOfBalance: 0, backup: {}, saved: { n: 0, twd: 0 }, tokens: { all: 0, hit: 0 }, npcs: {}, people: {}, voiceOut: { twd: 0, bytes: 0 } }); // voiceOut：即時語音花多少、各種結果幾次
// 讀回用量檔；第一版每個人只記一個數字（次數），一起換成新的樣子。壞的回 null
const none = () => ({ chats: 0, lines: 0, voices: 0, twd: 0, asks: 0, askLines: 0, askTwd: 0 }); // asks…：其中玩家主動搭話的
export const restore = u => /^\d{4}-\d\d-\d\d$/.test(u?.day) && u.twd >= 0 && u.people ? { ...fresh(u.day), ...u, people: Object.fromEntries(Object.entries(u.people).map(([id, p]) => [id, { ...none(), ...(typeof p === 'number' ? { chats: p } : p) }])) } : null;
// 一天的用量 → 一行總結。只有數字和角色編號，沒有帳號、沒有對話
export function summary(u, balance = null) {
  const all = Object.values(u.people), pay = all.map(p => p.twd).toSorted((a, b) => a - b), n = all.length, sum = k => all.reduce((s, p) => s + p[k], 0), money = v => Math.round(v * 1e4) / 1e4, mid = n ? (pay[(n - 1) >> 1] + pay[n >> 1]) / 2 : 0;
  const own = all.filter(p => p.asks).map(p => p.asks), ask = own.length && { people: own.length, chats: sum('asks'), lines: sum('askLines'), twd: money(sum('askTwd')), most: Math.max(...own), maxTwd: money(Math.max(...all.map(p => p.askTwd))), spread: [[1, 1], [2, 5], [6, 10], [11, 20], [21, Infinity]].map(([a, b]) => own.filter(k => k >= a && k <= b).length) }; // spread：主動聊 1、2～5、6～10、11～20、21 場以上的各幾人
  return { day: u.day, ...(ask && { ask }), twd: money(u.twd), people: n, chats: sum('chats'), lines: sum('lines'), voices: sum('voices'), avgTwd: money(n ? sum('twd') / n : 0), midTwd: money(mid), maxTwd: money(pay.at(-1) ?? 0), avgLines: Math.round((n ? sum('lines') / n : 0) * 10) / 10,
    calls: u.calls, fails: u.fails, outOfBalance: u.outOfBalance, backup: u.backup ?? {}, ...(Object.values(u.voiceOut ?? {}).some(Boolean) && { voiceOut: { ...u.voiceOut, twd: money(u.voiceOut.twd), ...(u.voiceOut.savedTwd && { savedTwd: money(u.voiceOut.savedTwd) }), people: all.filter(p => p.voiceTwd > 0).length, maxTwd: money(Math.max(0, ...all.map(p => p.voiceTwd ?? 0))) } }), saved: { n: u.saved?.n ?? 0, twd: money(u.saved?.twd ?? 0), ...(u.saved?.again && { again: u.saved.again }) }, cacheHit: u.tokens?.all ? Math.round(u.tokens.hit / u.tokens.all * 1000) / 10 : null, top: Object.entries(u.npcs).toSorted((a, b) => b[1] - a[1]).slice(0, 3).map(([id, k]) => [Number(id), k]), balance };
}

export async function createNpcChat({ dir, people, key = process.env.DEEPSEEK_API_KEY, voiceKey = process.env.FISH_API_KEY, send, fixedVoice, player = () => [], place = () => null, today = () => [], lore = () => null, gone = () => [], live = () => [], story = () => false, fetch = globalThis.fetch, now = Date.now, roll = Math.random, warn = console.warn }) {
  const byId = new Map(people.map(p => [p.id, p])), chats = new Map(), busy = new Set(), files = { rules: join(dir, 'rules.json'), config: join(dir, 'config.json'), backup: join(dir, 'backup.json'), clingy: join(dir, 'clingy.json'), stand: join(dir, 'stand.json'), usage: join(dir, 'usage.json'), daily: join(dir, 'daily.jsonl') };
  const down = { n: 0, at: 0, why: '' }; // 連續失敗幾次、上次試是什麼時候、為什麼
  let config = DEFAULTS, standing = [], hushed = {}, backup = null, clingy = {}, rules = null, guard = null, systems = new Map(), use = null, saving = null, dirty = false, unsaved = false, lost = '', running = 0, settling = Promise.resolve();
  const usage = () => { const day = taiwanDay(now()); if (use?.day !== day) { const old = use; use = fresh(day); if (old) { settle(old, day); save(); } } return use; };
  const mine = id => usage().people[id] ??= none();
  // 換日結算：換日後第一次有人用、設定重讀或開機時補上，不另外計時。中間沒人用的日子也各寫一行 0；已經寫過的日子不重寫
  function settle(old, day) {
    settling = settling.then(async () => {
      let wrote = ''; try { wrote = await readFile(files.daily, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      const days = [old]; for (let t = Date.parse(old.day) + 864e5; t < Date.parse(day); t += 864e5) days.push(fresh(new Date(t).toISOString().slice(0, 10)));
      const rows = days.filter(u => !wrote.includes(`{"day":"${u.day}"`)); if (!rows.length) return;
      const left = await balance(); await appendFile(files.daily, (wrote && !wrote.endsWith('\n') ? '\n' : '') + rows.map((u, i) => JSON.stringify(summary(u, i === rows.length - 1 ? left : null)) + '\n').join(''));
    }).catch(error => warn('npc chat daily not saved', error?.code));
  }
  async function balance() { // 官方 GET /user/balance：{ balance_infos: [{ currency, total_balance }] }；讀不到就 null
    if (!key) return null;
    try { const r = await fetch(API + '/user/balance', { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(config.timeoutMs) }); if (!r.ok) return null; const v = await r.json();
      const L = (Array.isArray(v?.balance_infos) ? v.balance_infos : []).filter(b => /^[A-Z]{3}$/.test(b?.currency) && Number.isFinite(Number(b.total_balance))).map(b => [b.currency, Number(b.total_balance)]); return L.length ? L : null; } catch { return null; }
  }
  const json = async file => JSON.parse(await readFile(file, 'utf8'));
  let lookupVoice;
  const allows = (rule, account) => rule === true || (Array.isArray(rule) && rule.includes(Number(account?.accountId)));
  const hears = account => Boolean(lookupVoice) && allows(config.fixedVoice, account);
  // 即時語音的錢：送出前先照位元組數扣、存好檔才送，所以同時幾句、重開機都不會超過；同一份用量檔，台灣時間換日歸零
  const cap = v => (Number.isFinite(v) && v > 0 ? v : 0), tally = name => { const v = usage().voiceOut; v[name] = (v[name] ?? 0) + 1; save(); };
  let keep = null; // 上限開機時定下
  const store = { get: key => keep?.get(key) ?? null, put: (key, clip) => keep?.put(key, clip) }, reused = text => { const v = usage().voiceOut; v.savedTwd = (v.savedTwd ?? 0) + voiceCost(text, TWD); tally('reused'); };
  const voice = createLiveVoice({ key: voiceKey, fetch, now, warn, store, reused, count: tally, settings: () => ({ ms: config.liveVoiceMs, atOnce: config.liveVoiceAtOnce }), spend: async (who, text) => {
    const u = usage(), me = mine(who), twd = voiceCost(text, TWD), bytes = Buffer.byteLength(text);
    if (lost === u.day || u.voiceOut.twd + twd > cap(config.liveVoiceDailyTwd) || (me.voiceTwd ?? 0) + twd > cap(config.liveVoicePersonTwd)) { tally('capped'); return null; }
    const add = sign => { u.voiceOut.twd = Math.max(0, u.voiceOut.twd + sign * twd); u.voiceOut.bytes += sign * bytes; me.voiceTwd = Math.max(0, (me.voiceTwd ?? 0) + sign * twd); save(); };
    add(1); await saving; if (unsaved) { add(-1); return null; } return () => add(-1);
  } });
  const answers = await createAnswers({ file: join(dir, 'answers.json'), roll, warn });
  const lives = account => Boolean(lookupVoice?.voice) && allows(config.liveVoice, account) && Boolean(voiceKey);
  async function reload() { // 開機與 config-reload 各讀一次；不定時重讀
    try { config = { ...DEFAULTS, ...await json(files.config) }; } catch { config = DEFAULTS; }
    let more = [], hush = {}; if (config.stand === true && config.tap === true) try { const f = await json(files.stand); if (f.v !== 1 || !Array.isArray(f.people)) throw new Error('format'); more = f.people.filter(p => standable(p) && !people.some(o => o.id === p.id)); for (const [town, list] of Object.entries(f.quiet ?? {})) { const ok = (Array.isArray(list) ? list : []).filter(q => Array.isArray(q?.ids) && full(q, ['hi']) && Number.isInteger(q.emo)); hush[town] = Object.fromEntries(ok.flatMap(q => q.ids.filter(id => typeof id === 'string' && id.startsWith(`${town}:`)).map(id => [id, { quiet: true, hi: q.hi, emo: q.emo }]))); } if (more.length < f.people.length) warn('npc stand skipped', f.people.length - more.length); } catch (error) { warn('npc stand not loaded', error.code ?? 'format'); }
    standing = more; hushed = hush; byId.clear(); for (const p of [...people, ...standing]) byId.set(p.id, p); systems = new Map(); for (const [id, c] of chats) if (!byId.has(c.npc)) chats.delete(id); // 關掉的時候正在聊：下一句就收到「聊完了」
    if (!keep && config.liveVoiceKeepMB > 0) keep = createVoiceStore({ dir: join(dir, 'voice-keep'), max: config.liveVoiceKeepMB * 2 ** 20, now, warn });
    lookupVoice = [config.fixedVoice, config.liveVoice].some(v => v === true || Array.isArray(v)) ? fixedVoice ?? await loadNpcFixedVoice(dir, warn) : undefined;
    try { const r = await json(files.rules); if (r.v !== 1 || KEYS.some(k => typeof r[k] !== 'string')) throw new Error('format'); guard = createGuard(r); rules = r; systems = new Map(); } catch { rules = guard = null; }
    try { backup = createBackup(await json(files.backup), people, roll, warn); } catch (error) { backup = null; if (error.code !== 'ENOENT') warn('npc backup not loaded', error.message); }
    try { const c = await json(files.clingy); clingy = c.v === 1 ? Object.fromEntries(Object.entries(c.people).filter(([id]) => people.some(p => String(p.id) === id))) : {}; } catch (error) { clingy = {}; if (error.code !== 'ENOENT') warn('npc clingy not loaded', error.message); } // 愛纏人的幾位和他們的話（odin-manners.mjs）；沒有這個檔就沒有人纏
    if (!use) { try { use = restore(await json(files.usage)); if (!use) lost = taiwanDay(now()); } catch (error) { use = null; if (error.code !== 'ENOENT') lost = taiwanDay(now()); } } // lost：用量檔讀不回來，不知道花了多少，今天不再花錢出聲
    usage(); return { enabled: open(), key: Boolean(key), rules: Boolean(rules), backup: Boolean(backup), config: config.enabled === true };
  }
  const open = () => Boolean(key && rules && config.enabled === true);
  function save() { // 一次只寫一份，寫的時候又變了就再寫一次
    dirty = true; saving ??= (async () => { while (dirty) { dirty = false; await writeFile(files.usage + '.tmp', JSON.stringify(usage())); await rename(files.usage + '.tmp', files.usage); } })()
      .then(() => { unsaved = false; }, error => { unsaved = true; warn('npc chat usage not saved', error?.code); }).finally(() => { saving = null; });
  }
  const rich = () => !(config.dailyTwd > 0) || usage().twd + running * 0.05 < config.dailyTwd; // 正在叫的先各算 0.05 元
  const pick = list => list[Math.min(list.length - 1, Math.floor(roll() * list.length))];
  async function call(path, init, bill, who, ms = config.timeoutMs) { // 失敗一律回 null；錯誤只記種類，不記內容和金鑰
    running++; down.at = now(); // 先記時間：十分鐘內只有一個人去試
    try {
      const r = await fetch(API + path, { ...init, method: 'POST', headers: { ...init.headers, authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(down.n && backup ? Math.min(HURRY, ms) : ms) });
      if (r.status === 402) usage().outOfBalance++; if (!r.ok) throw new Error(`HTTP ${r.status}`); // 402 ＝餘額用完
      const v = await r.json(), cost = bill(v); usage().twd += cost; if (who) { const m = mine(who); m.twd += cost; if (chats.get(who)?.asked) m.askTwd += cost; } down.n = 0; return v;
    } catch (error) { usage().fails++; down.why = error?.name === 'TimeoutError' ? 'timeout' : error?.message === 'HTTP 402' ? 'balance' : /^HTTP \d+$/.test(error?.message) ? 'http' : 'network'; down.n = down.why === 'balance' ? DOWN : down.n + 1; // 沒餘額不用再試兩次
      warn('npc chat call failed', error?.name === 'TimeoutError' ? 'timeout' : /^HTTP \d+$/.test(error?.message) ? error.message : 'network'); return null; } finally { running--; save(); }
  }
  const model = (messages, extra, who, ms) => { usage().calls++; return call('/chat/completions', { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: MODEL, messages, thinking: { type: 'disabled' }, max_tokens: 200, ...extra }) }, v => { const t = usage().tokens; t.all += Number(v.usage?.prompt_tokens) || 0; t.hit += Number(v.usage?.prompt_cache_hit_tokens) || 0; return costOf(v.usage, now()); }, who, ms); };
  const spare = p => (backup?.has(p.id) ? backup : null); // 題庫裡沒有這個人，就照沒有備用對話的走
  const resting = p => Boolean(p ? spare(p) : backup) && down.n >= DOWN && now() - down.at < RETRY; // 先全部走備用
  // 給今日見聞（npc-lore.mjs）用：同一把金鑰、同一份用量；回模型的文字，正在走備用或失敗就回 null
  const ask = async (messages, extra) => (open() && rich() && !resting() ? (await model(messages, { temperature: 1, response_format: { type: 'json_object' }, ...extra }, null, 60000))?.choices?.[0]?.message?.content ?? null : null);
  const news = (p, chat) => today(p.id).filter(s => !(chat.field && NEAR.test(s))); // 出門在外：樹下的見聞不提
  const spoken = (account, p, chat, msg, last, why, off) => { const u = usage(); u.backup[why] = (u.backup[why] ?? 0) + 1; save(); if (off) return { text: pick(p.bye), mood: 'calm' }; // 備用的一句：附三顆話題鈕，收起麥克風
    const out = backup.reply(p, chat, { msg, last, sky: skyOf(now(), chat.map ?? 'g8l_hub'), today: news(p, chat), account: account.accountId }); return { ...out, chips: last || out.end ? [] : backup.chips(p, chat), voice: false }; };
  async function speak(account, p, chat, msg, last, kind = '', off = '') { // kind：問是不是真人、要他代勞…：照個性現場回，說錯或叫不到模型就用存好的那句
    if (p.mute) { const out = spare(p)?.reply(p, chat, { msg, last, sky: skyOf(now(), chat.map ?? 'g8l_hub'), account: account.accountId }) ?? { text: pick(p.say.fallback) }; return { ...out, chips: last || out.end || !spare(p) ? [] : backup.chips(p, chat), voice: false, wait: Math.round(400 + roll() * 500) }; } // 動物：只叫聲和動作，不叫模型
    const stock = k => ({ text: last ? pick(p.bye) : pick(p.say[k]), mood: 'calm' });
    if (kind && (!rich() || resting(p))) return stock(kind);
    if (spare(p) && !rich()) return spoken(account, p, chat, msg, last, 'limit', off); if (resting(p)) return spoken(account, p, chat, msg, last, down.why, off);
    const easy = !kind && !chat.cold && (!off || off === 'bye') && spare(p)?.quick(p, chat, { msg, last, sky: skyOf(now(), chat.map ?? 'g8l_hub'), today: news(p, chat), account: account.accountId });
    if (easy) { chat.fixed = (chat.fixed ?? 0) + 1; const s = usage().saved; s.n++; s.twd += costOf(TYPICAL, now()); save(); return { ...easy, wait: Math.round(600 + roll() * 600), ...(down.n ? { chips: last || easy.end ? [] : backup.chips(p, chat), voice: false } : {}) }; } // 猜得到的話不叫模型；wait：手機等這麼久（毫秒）才顯示，像在想
    chat.fixed = 0;
    const kin = config.reuseAnswers === true && msg && !kind && !off && !last && !chat.cold && !chat.care && !chat.low && !chat.field && !p.only ? kinOf(msg, p.name) : null, first = kin && !(chat.kins ??= new Set()).has(kin); if (kin) chat.kins.add(kin); // 同一種問題：這場問過第二次就交給模型
    const others = [...byId.values()].filter(o => o !== p).map(o => o.name), again = first ? answers.pick(account.accountId, p.id, kin, text => guard.answer(text) === '' && shareable(text, { name: account.characterName, others })) : null;
    if (again) { const s = usage().saved; s.n++; s.again = (s.again ?? 0) + 1; s.twd += costOf(TYPICAL, now()); save(); return { ...again, wait: Math.round(600 + roll() * 600) }; }
    if (!systems.has(p.id)) systems.set(p.id, buildSystem(rules, p));
    const facts = [...(chat.facts ?? [...nowFacts(now()), ...goneFacts(p, gone('g8l_hub', now()).map(id => byId.get(id)?.name))]), ...player(account), ...news(p, chat).map((s, k) => `今天遇到的事（${k ? '聊得起來才說，一次說一件' : '問起今天、或要找話聊時，先說這件'}）：${s}`)];
    const v = await model([{ role: 'system', content: systems.get(p.id) }, { role: 'user', content: buildUser(p, { asked: chat.asked, cold: chat.cold, msg, turns: chat.turns, nth: chat.nth, last, off, care: chat.care, facts, pace: paceOf(p, msg, roll()), quirk: Boolean(p.quirk) && !chat.care && !isSad(msg) && !last && chat.turns.filter(t => t.npc).length % 3 === 2 }) }], { temperature: 1.1, response_format: { type: 'json_object' } }, account.accountId);
    const said = parseReply(v?.choices?.[0]?.message?.content); if (said && p.only) said.text = [...said.text].filter(c => p.only.includes(c)).join('').replace(/^[，。]+|[，。]+(?=[，。！？])/g, ''); // 貓只會喵
    const flaw = said?.text ? guard.answer(said.text) : 'fallback', wrong = !kind && (flaw === 'ident' || flaw === 'task') ? 'fallback' : flaw; // 沒人問卻說到不該說的：換一句普通的，不要拿「你問我是誰」那句來接
    if (wrong && kind) return stock(kind); if (wrong === 'fallback' && spare(p)) return spoken(account, p, chat, msg, last, v ? 'answer' : down.why, off);
    if (!wrong && first && chat.nth === 1 && !said.leave && !GOING.test(said.text) && shareable(said.text, { name: account.characterName, others, facts })) answers.keep(account.accountId, p.id, kin, said); // 只收第一句就問的：後面的回答可能接著前面的話
    return wrong ? stock(wrong) : said;
  }
  const said = (chat, out, extra = {}) => ({ text: traditional(out.text), mood: out.mood ?? 'calm', left: Math.max(0, config.turns - chat.nth), ...(out.chips ? { chips: out.chips, voice: out.voice } : {}), ...(out.wait ? { wait: out.wait } : {}), ...extra });

  function setting(account, p, npc, { where, beaten, by, cold, live: scene } = {}) { // 這場在哪裡、什麼情況：開口時定下
    const asked = config.tap === true && by === 'player', chat = { npc, turns: [], nth: 0, voices: 0, care: false, at: now(), asked, cold: asked && [1, 2, 3].includes(cold) ? cold : 0 }, out = where === 'field' || where === 'town', at = out ? place(account) : null;
    if (out && at?.map !== 'g8l_hub') { chat.field = true; chat.map = at?.map; chat.facts = [...fieldFacts(now(), at, beaten === true, where === 'town'), tripFact(p)]; } // 開口時定下，整場都是這個；人其實在世界樹就照世界樹的
    if (townOf(p)) { chat.field = false; const at = place(account); chat.map = at?.map ?? p.town; chat.facts = [`在「${at?.name ?? p.city ?? TOWNS[p.town] ?? '這座城'}」城裡，${p.sex === '男' ? '你' : '妳'}${p.guest ? '現在待的地方' : '的家鄉'}，現在是${partOf(now())}，${WEATHER(weatherAt(chat.map, now()))}`]; } // RO 本地人：在自己的城裡，不是出門在外
    else if (!out) { const at = place(account); if (at?.map && at.map !== 'g8l_hub') { chat.field = true; chat.map = at.map; chat.facts = fieldFacts(now(), at, false, true); } } // 居民在普隆德拉打招呼：手機沒帶 where，照伺服器查到的地方
    const codes = liveOf(scene); if (codes) try { const L = (live(codes, { npc: p, account, ms: now() }) ?? []).filter(s => typeof s === 'string' && s.length > 0 && s.length <= 80).slice(0, 5); if (L.length) chat.facts = [...(chat.facts ?? nowFacts(now())), ...L]; } catch (error) { warn('NPC live facts failed', error?.message); }
    return chat;
  }
  // 剛開口打招呼、還沒按「要聊聊嗎」：先算好按下去他第一句會說什麼，有錄音就把網址給手機先載。不算聊天次數、不叫模型、不留痕跡；真的按了就是同一句
  const peeked = new Map(); // 帳號 → 先算好的 { npc, ahead, at }
  function peek(account, npc, opts) {
    const p = byId.get(npc); if (!hears(account) || !p || p.mute || !spare(p) || chats.has(account.accountId)) return []; const chat = setting(account, p, npc, opts); if (chat.cold) return [];
    const line = backup.ahead(p, chat, { msg: '', last: false, sky: skyOf(now(), chat.map ?? 'g8l_hub'), today: news(p, chat), account: account.accountId }, !rich() || Boolean(resting(p))), clip = line && lookupVoice(p.id, traditional(line.text)); if (!line) return [];
    if (peeked.size > 2000) peeked.clear(); peeked.set(account.accountId, { npc, ahead: chat.ahead, at: now() }); return clip ? [clip.audioUrl ?? clip] : [];
  }
  function begin(account, npc, opts = {}) {
    const p = byId.get(npc), quiet = opts.quiet === true; if (!p) return { status: 422, error: 'npc_unknown' }; // quiet：開場白手機已經說了（打倒主角後他主動開的窗），這裡只開始一場，不說話、不叫模型
    const u = usage(), asked = config.tap === true && opts.by === 'player', me = u.people[account.accountId], used = me ? me.chats - me.asks : 0;
    if ((!asked && used >= config.chatsPerDay) || (!spare(p) && !rich())) return quiet ? { status: 409, error: 'npc_chat_closed' } : { reply: async () => ({ text: pick(p.say.limit), mood: 'calm', left: 0, end: true }) };
    mine(account.accountId).chats++; if (asked) mine(account.accountId).asks++; u.npcs[npc] = (u.npcs[npc] ?? 0) + 1; save();
    const chat = setting(account, p, npc, opts), seen = peeked.get(account.accountId); peeked.delete(account.accountId); if (seen?.npc === npc && now() - seen.at < 120000) chat.ahead = seen.ahead;
    for (const [k, c] of chats) if (now() - c.at > config.idleMs) chats.delete(k); // 忘記關的順手清掉
    chats.set(account.accountId, chat); if (quiet) return { chat, reply: async () => null };
    return { chat, reply: async () => { const out = await speak(account, p, chat, '', false); chat.turns.push({ npc: true, text: out.text }); return said(chat, out); } };
  }
  function say(account, chat, text) {
    const p = byId.get(chat.npc), kind = guard.ask(text);
    if (kind === 'crisis') { chat.care = true; return { reply: async () => said(chat, { text: pick(p.say.crisis) }, { help: HELP, low: true }) }; } // 不送模型、不算句數
    chat.nth++; mine(account.accountId).lines++; if (chat.asked) mine(account.accountId).askLines++; save(); chat.low ||= chat.care || isSad(text);
    const off = kind === 'blocked' && guard.rude(text) ? 'mad' : !kind || kind === 'blocked' ? wantsOut(text, chat.turns.findLast(t => t.npc)?.text) : '', last = chat.nth >= config.turns || Boolean(off); // off：他不想聊了，這句說完就走
    return { reply: async () => {
      const poor = !spare(p) && !rich(), told = VEIL[kind] ?? text, out = kind && kind !== 'blocked' && !p.mute ? await speak(account, p, chat, told, last, kind) : kind ? { text: last && off !== 'mad' ? pick(p.bye) : pick(p.say[kind]), mood: kind === 'blocked' ? 'angry' : 'calm' } : poor ? { text: pick(off ? p.bye : p.say.limit) } : await speak(account, p, chat, text, last, '', off), why = off || (!kind && !chat.care && (out.leave || (GOING.test(out.text) && 'no'))) || '';
      if (kind !== 'blocked') chat.turns.push({ npc: false, text: told }); chat.turns.push({ npc: true, text: out.text }); chat.at = now();
      const end = last || Boolean(why) || (poor && !kind) || out.end === true; if (end && chats.get(account.accountId) === chat) chats.delete(account.accountId);
      return said(chat, out, { ...(end ? { end: true, left: 0 } : {}), ...(why ? { leave: why } : {}), ...(chat.low ? { low: true } : {}) });
    } };
  }
  async function hear(account, chat, wav, ms) {
    const who = account.accountId; chat.voices++; usage().voices++; mine(who).voices++;
    const form = new FormData(); form.append('file', new Blob([wav], { type: 'audio/wav' }), 'a.wav');
    const v = await call('/v1/tools/asr', { body: form }, () => Math.ceil(ms / 1000) / 3600 * PRICE.hour * TWD, who); let text = cleanText(v?.text).slice(0, TEXT_MAX);
    if (traditional(text) !== text) { // 簡體 → 台灣字；轉不成就查字表換
      const t = await model([{ role: 'system', content: '把使用者的文字改成台灣繁體字並加上標點。內容不增不減、不回答、不解釋。這些是專有名詞，聽起來像就用這個寫法：世界樹、普隆德拉、斐揚、伊斯魯得、吉芬、夢羅克、波利、大嘴鳥、克蘿愛、波里斯、路西安。只輸出改好的文字。' }, { role: 'user', content: text }], { temperature: 0 }, who);
      const out = cleanText(t?.choices?.[0]?.message?.content); text = out && out.length <= text.length * 1.5 + 8 ? out.slice(0, TEXT_MAX) : traditional(text);
    }
    return { heard: text, ...(resting() ? { voice: false } : {}) };
  }
  // 話題鈕按下去的回答若是存好的、又有錄音：把那幾檔的網址先給手機（只有雜湊，最多 3 個）。現場想的、要付費產生的不先做
  function foresee(account, p, chat, out) {
    if (!out.chips?.length || out.end || !chat || chat.cold || p.mute || !spare(p) || chat.nth + 1 >= config.turns) return [];
    const plain = !rich() || Boolean(resting(p)), c = { last: false, sky: skyOf(now(), chat.map ?? 'g8l_hub'), today: news(p, chat), account: account.accountId };
    const urls = out.chips.map(msg => { const line = backup.ahead(p, chat, { ...c, msg }, plain), clip = line && lookupVoice(p.id, traditional(line.text)); return typeof clip === 'string' ? clip : clip?.audioUrl; }); return [...new Set(urls.filter(Boolean))].slice(0, 3);
  }
  // 受理就回 202，結果用推送送回（同一個 commandId）。同一個人一次只處理一句
  function accept(account, commandId, job, npc, listening = false) { // listening：手機現在聽得到（沒靜音、放得出來），才現場產生語音
    const id = account.accountId;
    if (busy.has(id)) return { status: 429, body: { error: 'npc_chat_busy' } };
    if (job.error) return { status: job.status, body: { error: job.error } };
    busy.add(id); void job.reply().then(out => {
      busy.delete(id);
      if (!out) return;
      let fixedClip, next = [];
      if ((hears(account) || lives(account)) && typeof out.text === 'string' && /[^\p{P}\s]/u.test(out.text) && byId.has(npc) && !byId.get(npc).mute) {
        try { fixedClip = lookupVoice(npc, out.text); next = foresee(account, byId.get(npc), chats.get(id), out); } catch (error) { warn('npc fixed voice lookup failed', error?.name); }
      }
      const model = listening && voice.ready() && !fixedClip && !out.help && typeof out.text === 'string' && lives(account) && !byId.get(npc)?.mute ? lookupVoice.voice(npc) ?? byId.get(npc)?.voice ?? null : null; // 有錄音的照舊播錄音；站著的人聲音編號寫在自己的人設裡
      send(account, { commandId, ...out, ...(typeof fixedClip === 'string' ? { audioUrl: fixedClip } : fixedClip ?? {}), ...(model && { live: true }), ...(next.length && { next }) });
      if (model) void voice.say(id, { voice: model, text: out.text, name: account.characterName }, live => send(account, { commandId, live })).catch(error => warn('npc live voice failed', error?.name));
    }, error => { busy.delete(id); warn('npc chat failed', error?.name); });
    return { status: 202, body: { commandId, status: 'ACCEPTED' } };
  }
  const fail = (status, error) => ({ status, body: { error } });
  // POST /api/social/npc：文字用 JSON { commandId, op: open｜say｜bye｜voice｜peek｜hush｜stand, npc, text, hear }；錄音用 audio/wav＋x-command-id
  async function handle(account, request, { requestBody, requestBinary }) {
    if (!account?.characterId) return fail(401, 'login_required');
    if (!open()) return fail(503, 'npc_chat_off');
    const chat = chats.get(account.accountId), UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    if (String(request.headers['content-type'] ?? '').startsWith('audio/wav')) {
      const id = String(request.headers['x-command-id'] ?? ''); if (!UUID.test(id)) return fail(422, 'invalid_command_id');
      if (!chat) { request.resume?.(); return fail(409, 'npc_chat_closed'); }
      if (chat.voices >= config.voicePerChat || !rich() || resting()) { request.resume?.(); return fail(429, 'npc_voice_limit'); }
      if (busy.has(account.accountId)) { request.resume?.(); return fail(429, 'npc_chat_busy'); }
      let wav; try { wav = await requestBinary(request, VOICE_BYTES(config.voiceMs)); } catch { return fail(413, 'npc_voice_too_large'); }
      const ms = wavMs(wav); if (ms < 250 || ms > config.voiceMs + 100) return fail(422, 'npc_voice_format');
      return accept(account, id, { reply: () => hear(account, chat, wav, ms) });
    }
    const body = await requestBody(request, 16384);
    if (!UUID.test(String(body?.commandId ?? ''))) return fail(422, 'invalid_command_id');
    if (body.op === 'stand') return { status: 200, body: { commandId: body.commandId, people: Object.fromEntries((Object.hasOwn(hushed, body.npc) ? Object.entries(hushed[body.npc]) : []).concat(standing.filter(p => p.town === body.npc).map(p => [p.id, { name: p.name, face: p.face ?? null, hi: p.stand.hi, bye: p.stand.bye, re: p.stand.re, tap: p.stand.tap }]))) } }; // 這座城有誰站著可以聊：只有名字、招呼、人像
    if (body.op !== 'voice' && body.op !== 'peek') voice.stop(account.accountId); // 送下一句、關窗、靜音（hush）：上一句還沒說完的就算了
    if (body.op === 'hush') return { status: 200, body: { commandId: body.commandId } };
    if (body.op === 'bye') { // idle：玩家太久沒理他，讓他說一句再走
      chats.delete(account.accountId); const p = byId.get(chat?.npc);
      return accept(account, body.commandId, body.idle === true && p ? { reply: async () => ({ text: pick(p.say.leave), mood: 'calm', left: 0, end: true }) } : { reply: async () => null }, chat?.npc, body.hear === true);
    }
    if (body.op === 'voice' && Array.isArray(body.lines)) { // 整座城的第一句，一批一批問（odin-npc-voice.mjs learn）
      const urls = body.lines.slice(0, 40).map(([npc, text] = []) => { const p = hears(account) ? byId.get(npc) ?? byId.get(Number(npc)) : null, clip = p && !p.mute && typeof text === 'string' ? lookupVoice(p.id, text) : null; return clip?.audioUrl ?? clip ?? null; });
      return { status: 200, body: { commandId: body.commandId, urls } };
    }
    if (body.op === 'peek') return { status: 200, body: { commandId: body.commandId, urls: peek(account, byId.has(body.npc) ? body.npc : Number(body.npc), body) } };
    if (body.op === 'voice') { // 居民自己跑來說的固定台詞（odin-npc-voice.mjs）：只查有沒有錄音，直接回；不算聊天次數、不佔「一次一句」
      const p = hears(account) ? byId.get(body.npc) ?? byId.get(Number(body.npc)) : null, clip = p && !p.mute && typeof body.text === 'string' ? lookupVoice(p.id, body.text) : null;
      return { status: 200, body: { commandId: body.commandId, ...(clip && { audioUrl: clip.audioUrl ?? clip }) } };
    }
    if (busy.has(account.accountId)) return fail(429, 'npc_chat_busy');
    if (body.op === 'open') {
      if (story(account, body.npc)) return fail(409, 'npc_chat_closed'); // 劇情開著的城：這位走劇情，自由聊天先不開（npc-story.mjs owns）
      const npc = byId.has(body.npc) ? body.npc : Number(body.npc);
      return accept(account, body.commandId, begin(account, npc, body), npc, body.hear === true);
    }
    if (body.op !== 'say') return fail(422, 'npc_chat_op');
    const text = cleanText(body.text); if (!text) return fail(422, 'npc_chat_empty'); if (text.length > TEXT_MAX) return fail(422, 'npc_chat_too_long');
    if (!chat || now() - chat.at > config.idleMs) { chats.delete(account.accountId); return fail(409, 'npc_chat_closed'); }
    return accept(account, body.commandId, say(account, chat, text), chat.npc, body.hear === true);
  }
  await mkdir(dir, { recursive: true }); await reload();
  return { handle, reload, enabled: open, clip: (account, id, text) => (hears(account) ? lookupVoice(id, text) : undefined), face: id => byId.get(id)?.face, ask, check: text => (guard ? guard.answer(text) : 'off'), loreOn: () => { usage(); return open() && config.lore !== false; }, // usage()：05:00 那次順便把前一天結算掉
    capability: account => open() ? { npcs: Object.fromEntries(people.filter(p => typeof p.id === 'number').map(p => [p.id, p.name])), turns: config.turns, voiceMs: config.voiceMs, ...(hears(account) && { fixedVoice: true }), ...(lives(account) && { liveVoice: true }), lore: lore(), cling: clingy, ...(config.tap === true && { tap: true }), ...(lookupVoice?.words && { words: lookupVoice.words }), ...((standing.length || Object.keys(hushed).length) && { stand: [...new Set([...standing.map(p => p.town), ...Object.keys(hushed)])] }) } : null, stats: () => ({ ...usage(), people: Object.keys(usage().people).length, open: open(), chats: chats.size }), saved: async () => { await settling; await saving; await answers.saved(); await keep?.idle(); } };
}
