// G8L-211 免登入手機測試頁（phone-lab.html）的結果：怎麼從幾段量到的毫秒得出一個數字、一句結論、一行可以送出或複製的字。
// 頁面、scripts/player-crash-report.mjs --fxprobe、scripts/phone-lab-estimate.mjs 共用。
export const SCENES = Object.freeze({ rain: '世界樹夜雨抬頭（遊戲 22 點）', mobs: '普隆德拉野外 30 隻怪（遊戲 12 點）', fly: '沉浸運鏡（晴天，遊戲 12 點）' });
// ?ab=名字：同一個場景，把一項改動的新舊兩種交替量（擺法在 phone-lab.mjs AB），結果兩列：名字-old、名字-new
export const AB = Object.freeze({ town: '會走動的居民（世界樹廣場）', actorlight: '角色受光（遊戲 22 點、10 隻怪、旁邊連放火箭術）', light: '技能光（遊戲 22 點、怪旁邊連放火箭術）', first: '地圖・房子先畫（遊戲 22 點夜雨抬頭）', plain: '地圖・不丟點（遊戲 22 點夜雨抬頭）', maprain: '地圖三刀一起（遊戲 22 點夜雨抬頭）', maptop: '地圖三刀一起（遊戲 12 點、30 隻怪）', strike: '斷界神力滿、不出招（遊戲 12 點、30 隻怪）', seam: '南門地磚接縫（遊戲 15 點）', ridge: '遠山（遊戲 15 點、南門平視北邊）', clouds: '雲會飄（遊戲 15 點、多雲抬頭看天）', glassoff: '擋風玻璃（遊戲 22 點夜雨抬頭，新＝關掉）', glass: '擋風玻璃（遊戲 22 點夜雨抬頭，新＝關掉）', touch: '雨碰得到人（遊戲 22 點暴雨、八隻怪一直走一直打）', touchsand: '沙地腳印、揚沙、大招的坑（沙塵、八隻怪一直走一直打）', crowd: '人擠人（舊＝40 人，新＝200 人）', coveredquad: '蓋住的不畫（四格分鏡）', coveredpip: '蓋住的不畫（離場小視窗）', bakerain: '光影包（遊戲 22 點夜雨抬頭）', bakedusk: '光影包（世界樹遊戲 17 點抬頭）', bakemobs: '光影包（遊戲 12 點、30 隻怪）', dry: '乾玻璃直接畫在畫面上（遊戲 12 點、30 隻怪）', heat: '降溫兩刀：乾玻璃直接畫＋地圖三刀（遊戲 12 點、30 隻怪）', look: '城鎮新畫面（普隆德拉噴水池、旁邊連放火箭術）', undersea: '海底新畫面（海底洞窟五樓、30 隻怪、旁邊連放火箭術）', sea: '海面（艾爾貝塔碼頭看外海、遊戲 12 點、30 隻怪、旁邊連放火箭術）', storm: '暴風的海（艾爾貝塔碼頭看外海、遊戲 12 點、颱風級的浪、30 隻怪）', beach: '沙灘（克魔島海邊看外海、遊戲 12 點、30 隻怪、旁邊連放火箭術）', wet: '濕玻璃直接畫在畫面上（遊戲 22 點夜雨抬頭）', water: '河（普隆德拉野外、邊走邊看、遊戲 12 點、30 隻怪、旁邊連放火箭術）', cornerrain: '頂點不用重排（遊戲 22 點夜雨抬頭）', cornermobs: '頂點不用重排（遊戲 12 點、30 隻怪）', spraysea: '暴風的浪花（艾爾貝塔碼頭、颱風級的浪，舊＝只有海）', spraywall: '大浪撲到眼前那一秒（舊＝只有海）', sprayglass: '海水打在玻璃上那一秒（舊＝只有海）', rainnone: '把雨整個關掉（普隆德拉暴雨、鏡頭往上飛，舊＝有雨，新＝沒雨）', twistland: '草原龍捲風（離 14 格，舊＝沒有）', twistsand: '沙漠龍捲風（離 14 格，舊＝沒有）', twistsea: '海上水龍捲（碼頭邊，離 14 格，舊＝沒有）' }); // glass：12/24 中午以前的結果行用這個名字（之後 ?ab=glass 改成下面的三種輪流比），留著才讀得回來
// ?ab=glass：擋風玻璃三種畫法輪流比（FPS-L1 第九階段，擺法在 phone-lab.mjs TRIO）。濕、乾各一段，結果六列：glass濕乾-畫法
export const GLASS3 = Object.freeze({ scenes: { wet: '濕玻璃（遊戲 22 點夜雨抬頭）', dry: '乾玻璃（遊戲 12 點晴天 30 隻怪）' }, kinds: { old: '現在的', new: '省力三刀', over: '疊上去版' } });
// ?ab=pane（12/29）：擋風玻璃的畫法一次比完。鍵就是網址 ?glass= 的值；晴天 dry 和 damp 是同一種畫法，只量一次
export const PANE = Object.freeze({ scenes: { wet: '下雨（遊戲 22 點夜雨抬頭）', dry: '晴天（遊戲 12 點、30 隻怪）' }, kinds: { old: '舊畫法', dry: '手機現在的預設', damp: '雨天也直接疊', once: '一次合成' } });
// 四次開頁各量哪幾段：畫布帶不帶深度要重開頁才換得了（load＝網址 ?glass=），畫法在同一頁切換。後兩次整串倒過來，手機慢慢變熱時四種分到的一樣
const THERE = [['once', ['wet-old', 'wet-once', 'dry-old', 'dry-once']], ['damp', ['wet-dry', 'wet-damp', 'dry-dry']]].map(([load, ids]) => ({ load, ids: ids.map(id => `pane${id}`) }));
export const PANE_TURNS = Object.freeze([...THERE, ...THERE.toReversed().map(x => ({ load: x.load, ids: x.ids.toReversed() }))]);
// ?ab=名字 一次比好幾個場景的：結果一張表，每個場景兩列
export const GROUPS = Object.freeze({ covered: Object.freeze(['coveredquad', 'coveredpip']), rainfill: Object.freeze(['rainnone']), twister: Object.freeze(['twistland', 'twistsand', 'twistsea']), corner: Object.freeze(['cornerrain', 'cornermobs']), spray: Object.freeze(['spraysea', 'spraywall', 'sprayglass']) });
// ?ab=life：會生活的城鎮，畫面上一直是同樣 20 位天翼 NPC，其中幾位在走
export const WALKERS = Object.freeze([0, 3, 6, 12, 20]);
export const NAMES = Object.freeze({ ...SCENES, ...Object.fromEntries(WALKERS.map(n => [`life-${n}`, `世界樹 20 位天翼 NPC，${n} 位在走`])), ...Object.fromEntries(Object.entries(AB).flatMap(([id, say]) => [[`${id}-old`, `${say}：舊`], [`${id}-new`, `${say}：新`]])),
  ...Object.fromEntries(Object.entries(GLASS3.scenes).flatMap(([s, say]) => Object.entries(GLASS3.kinds).map(([k, kind]) => [`glass${s}-${k}`, `${say}：${kind}`]))),
  ...Object.fromEntries(Object.entries(PANE.scenes).flatMap(([s, say]) => Object.entries(PANE.kinds).map(([k, kind]) => [`pane${s}-${k}`, `${say}：${kind}`]))) });
// cool：手機 2 分鐘內會因熱降到 54% 速度（12/23 耐熱實測 20.7 → 38.1），所以一開始要 9 毫秒以內，熱了才守得住 60 格；frame：60 格的一格；hot：同一段頭尾差這麼多＝手機變熱
export const LIMIT = Object.freeze({ cool: 9, frame: 16.7, hot: 1.1 });
const round = (v, k = 10) => Math.round(v * k) / k;
export const mid = list => { const s = [...list].sort((a, b) => a - b), n = s.length; return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : NaN; };
// takes：{ 場景: [{ ms: [每一小塊的整格], main: [每一小塊的主程式] }, …照量的先後] }。每一輪走的是同一段，第 k 小塊畫的東西都一樣：
// 別的程式插隊、系統忽然忙只會讓它變久，所以同一塊取各輪最快的那次，再把各塊平均
const fastest = (list, k) => { const n = list[0][k].length; let sum = 0; for (let i = 0; i < n; i++) sum += Math.min(...list.map(x => x[k][i])); return sum / n; };
// heat：夜雨開頭量幾輪、最後再量同樣幾輪，橫跨整趟；後半是前半的幾倍（奇數輪不看正中間那輪：兩邊輪數不一樣，多的那邊取最快會偏低）。新舊交替的看舊的那幾輪。只有一兩輪時電腦上同一版也會跳兩成，超過門檻只是請人再量一次，不能當成變熱的證據
export function judge(takes) {
  const same = takes.rain ?? takes['life-0'] ?? takes[Object.keys(takes).find(id => id.endsWith('-old'))], rows = Object.keys(NAMES).filter(id => takes[id]?.length).map(id => ({ id, ms: round(fastest(takes[id], 'ms')), main: round(fastest(takes[id], 'main')) })), heat = list => { const half = Math.floor(list.length / 2); if (!half) return 1; return round(fastest(list.slice(-half), 'ms') / Math.max(0.01, fastest(list.slice(0, half), 'ms')), 100); };
  return { rows, heat: Math.max(heat(same), takes['panewet-old'] ? heat(takes['panedry-old']) : 0) };
}
export const worst = r => r.rows.reduce((a, b) => (b.ms > a.ms ? b : a));
export const word = r => { const ms = worst(r).ms; return ms <= LIMIT.cool ? '順' : ms <= LIMIT.frame ? '勉強' : '不順'; };
// ?ab=pane 花了多久：log 是一段一段的秒數，尾巴 c＝等手機涼（每一輪的開頭）；use＝採用第幾輪；short＝時間到，只量到一半
export function took({ total, log, use, short }) {
  const rounds = []; for (const x of log) if (x.endsWith('c')) rounds.push([x.slice(0, -1)]); else rounds.at(-1)?.push(x);
  return `共 ${total} 秒，${rounds.length > 1 ? `手機變熱，自動重量了一輪，採用第 ${use} 輪` : '沒有重量'}${short ? '。時間到了，這一輪只量到一半，看不出手機有沒有變熱' : ''}。${rounds.map(([c, ...n], i) => `第 ${i + 1} 輪：等手機涼 ${c} 秒${n.length ? `，${n.length} 次載入各 ${n.join('、')} 秒` : ''}`).join('；')}`;
}
export const isHot = r => r.heat > LIMIT.hot;
export const abOf = r => (r.rows.length === 2 && r.rows[0].id.endsWith('-old') ? r.rows[0].id.slice(0, -4) : null);
const change = (a, b) => (Math.abs(a - b) < 0.3 ? '差不多' : `${b < a ? '省' : '多'} ${round(Math.abs(a - b))} 毫秒`);
// 三種畫法：每一段寫哪一種最快、比現在的每格省幾毫秒（差不到 0.3 毫秒算差不多）
const trio = r => Object.entries(GLASS3.scenes).map(([s, say]) => { const of = k => r.rows.find(x => x.id === `glass${s}-${k}`), o = of('old'); if (!o) return ''; const best = ['new', 'over'].map(of).filter(Boolean).reduce((a, b) => (b.ms < a.ms ? b : a), o);
  return `${say}：${o.ms - best.ms < 0.3 ? '三種差不多，用現在的就好' : `${GLASS3.kinds[best.id.split('-')[1]]}最快，每格省 ${round(o.ms - best.ms)} 毫秒`}（現在 ${o.ms}／省力 ${of('new')?.ms ?? '—'}／疊上去 ${of('over')?.ms ?? '—'}）`; }).filter(Boolean).join('；');
const panes = r => Object.entries(PANE.scenes).map(([s, say]) => { const list = r.rows.filter(x => x.id.startsWith(`pane${s}-`)), best = Math.min(...list.map(x => x.ms)); return `${say}：${list.map(x => `${PANE.kinds[x.id.split('-')[1]]} ${x.ms}${x.ms === best ? '（最快）' : ''}`).join('、')}`; }).join('；');
export function sentence(r) {
  if (r.rows[0].id.startsWith('pane')) return panes(r);
  if (r.rows.some(x => x.id.startsWith('glasswet-') || x.id.startsWith('glassdry-'))) return trio(r);
  if (r.rows.length > 2 && r.rows.every(x => /-(old|new)$/.test(x.id))) return r.rows.filter(x => x.id.endsWith('-old')).map(x => sentence({ ...r, rows: [x, r.rows.find(y => y.id === `${x.id.slice(0, -4)}-new`)] })).join('。');
  const ab = abOf(r), [o, n] = r.rows; if (ab) return `${AB[ab]}：換成新的，每格${change(o.ms, n.ms)}（${o.ms} → ${n.ms}），其中主程式${change(o.main, n.main)}（${o.main} → ${n.main}）`;
  const still = r.rows.find(x => x.id === 'life-0'), all = r.rows.at(-1); if (still) return `走動的人：20 位全在走比全站著，每格${change(still.ms, all.ms)}（${still.ms} → ${all.ms}），其中主程式${change(still.main, all.main)}（${still.main} → ${all.main}）`;
  const w = worst(r), why = { 順: '手機變熱也守得住一秒 60 格', 勉強: '剛開始順，手機變熱就會掉格', 不順: '一開始就到不了一秒 60 格' }[word(r)];
  return `${word(r)}：最重的是「${SCENES[w.id]}」，每格 ${w.ms} 毫秒，${why}`;
}
// 一行結果，只用收件入口允許的字（odin-hunt-diary.mjs WORDS.fx）：L2|舞台檔版本|畫布|變熱幾倍|場景:整格/主程式|…。開頭是量法：L2＝連畫時每格都送出（12/24 起）；L＝沒有，整格會偏高，兩種不能互相比
export const encode = r => ['L2', r.version, r.px, r.heat, ...r.rows.map(x => `${x.id}:${x.ms}/${x.main}`)].join('|');
export function decode(text) { // 不是這一頁的結果就回 null
  const [mark, version, px, heat, ...rest] = String(text ?? '').trim().split('|'); if (!/^L2?$/.test(mark) || !(Number(heat) > 0)) return null;
  const rows = rest.map(x => /^([\w-]+):([\d.]+)\/([\d.]+)$/.exec(x)).filter(m => m && Object.hasOwn(NAMES, m[1])).map(([, id, ms, main]) => ({ id, ms: +ms, main: +main }));
  const t = rest.find(x => x.startsWith('took:'))?.slice(5).split(';'), use = t?.findIndex(x => x.startsWith('use')), spent = use > 0 ? { total: +t[0], log: t.slice(1, use), use: +t[use].slice(3), short: t.includes('short') } : null;
  return rows.length ? { version, px, rows, heat: Number(heat), ...(mark === 'L' ? { old: true } : {}), ...(spent ? { spent } : {}) } : null;
}
export const explain = r => [`免登入測試頁（舞台檔 ${r.version}、畫布 ${r.px}${r.old ? '、舊量法：整格偏高' : ''}）${sentence(r)}${isHot(r) ? `（手機變熱，最後是一開始的 ${r.heat} 倍，這次不準）` : ''}`, ...r.rows.map(x => `${NAMES[x.id]}：整格 ${x.ms}、主程式 ${x.main} 毫秒`), ...(r.spent ? [took(r.spent)] : [])];
