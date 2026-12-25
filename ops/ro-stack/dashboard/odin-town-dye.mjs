// G8L-211 同款居民各穿各的顏色（使用者 12/25：髮型不換，全身染色）。圖不多下載、不多一份：
// ① splitLook：圖在 Worker 解好時，把「頭髮、上衣、褲子…」共用的色號分開（搬到沒人用的空色號，空色號填一樣的顏色）→ 沒染的人（商店、服務 NPC）每個點的顏色都不變。
// ② createDyes：每位居民只多一張 256 色的調色盤（1 KB），走原廠染衣服同一條路（files.body.pal，EntityRender.js:794）；離開那座城就放掉。
// 名單上沒有的人、沒分組的圖：原色。
// 原廠通用調色盤裡的色帶，由亮到暗；藍、黑、酒、銀是補的，飽和度壓在原廠範圍內。
export const RAMPS = Object.freeze({
  米: 'fff4bcffe1b6e8c7a5d1b094ba9983a38171916a63825353', 紫灰: 'ededffcecce0afa7c1958ba77a6f8c645e7747435929273b', 紅: 'ffdec4fabbabf49892e97e7acb6266b246518c353e6e252d', 綠: 'ffffc0dee6abc0d6969bb57e7e94665f745140543b293725',
  金: 'fffbc8fde3b2fbcb9ceeb385da9773c57a60ab695791514e', 玫瑰: 'fff0e5eccac6d8a6a2c88e8cb8747c9e5c667e41515c253b', 橘紅: 'ffe5a3fbc58bf7a572f28559ed6447be43308f2218610000', 灰棕: 'deb3a2c39b8faf867f99726f835e5f6d494f5436403b2331',
  白: 'fff3ebeedfd7dccbc3cab7afb8a39ba98f8b997b7b89676b', 青: 'd6f0b5b8d8a59abf9480a3876686744c6864314a54162b43', 駝: 'ffe5b5f3c89ee6aa86d38c6eb372599e5e497a413255251a', 棕: 'ffdebfebc4a8d7aa91c3907aae76628e5e4b6e46344e2e1c',
  藕紫: 'f0d1dcd6b8c7bd9fb0a38799886f826e576a533f5338273b', 橘金: 'ffffcbffdeacffc08ceba171cf855cb269478d4e39673429', 灰: 'ffffdee7e6c8cfccb2b7b29c9f9885847d7169625d4d4648',
  藍: 'd6e2f0acbeda869cc2687ca850608c3e48722e345820223e', 黑: '9c96a4726c7e565064423c50342e402822321e182614101a', 酒: 'dea4a0b6707696505e7a3a4c622c3e4e22343c1a2a2a1220', 銀: 'fcfcfce6e6eeccccdab2b0c49694ac78748e58546e3c384e',
});
export const SKINS = Object.freeze({ 白: [1, 1.03, 1.05], 蜜: [0.96, 0.92, 0.88], 曬: [0.9, 0.84, 0.8] }); // 膚色只小幅變
const SKIN = [129, 136];
// 每張圖怎麼分。top：每一幀最上面那排在腳底上方幾點（走路時上下晃，照它對齊）；parts：部位 → [色號起, 迄（不含）, 從第幾排, 到第幾排（不含）]，排數從腳底算、往上是負的
export const LOOKS = Object.freeze({
  '4w_m_01': { top: [-86, -82, -82, -80, -78, -79, -81, -80, -79, -80, -79, -78, -77, -77, -79, -78, -76, -78], parts: { 髮: [[72, 79, -99, -48], [216, 217, -99, -48]], 衣: [[112, 120, -56, -30], [13, 16, -56, -28]], 袖: [[8, 13, -56, -26]], 褲: [[88, 96, -40, 10]], 帶: [[48, 56, -56, -30]], 套: [[168, 176, -40, 30]], 鞋: [[112, 120, -13, 30], [123, 128, -13, 30]] } },
  '4w_m_02': { top: [-77, -75, -76, -78, -78, -76, -77, -78, -78, -76, -77, -80, -79, -76, -77, -79, -78, -79], parts: { 髮: [[40, 48, -99, -44]], 衣: [[112, 120, -62, -34]], 褲: [[40, 48, -44, 10]], 腕: [[168, 176, -50, -18], [216, 224, -46, -18]], 鞋: [[112, 120, -24, 30], [120, 128, -24, 30]] } },
  '4w_m_03': { top: [-78, -76, -77, -78, -78, -76, -76, -78, -77, -75, -77, -78, -77, -76, -76, -78, -79, -79], parts: { 髮: [[192, 200, -99, -50]], 巾: [[88, 96, -99, 30], [120, 121, -99, -44]], 衣: [[168, 176, -99, -33], [198, 200, -49, -33]], 褲: [[168, 176, -33, -9], [198, 200, -33, -21]], 鞋: [[192, 200, -21, 30], [174, 176, -9, 30]], 內: [[10, 16, -50, -28]] } },
  '4w_f_01': { top: [-82, -81, -79, -81, -82, -82, -79, -81, -81, -80, -78, -79, -81, -80, -78, -79, -83, -81], parts: { 髮: [[216, 224, -99, -34]], 衣: [[112, 120, -57, -34]], 裙: [[112, 120, -34, -18]], 套: [[168, 176, -60, -14]], 帶: [[10, 15, -99, -57], [121, 122, -99, -57]], 邊: [[97, 100, -40, -12]] } },
  '4w_kid': { top: [-63, -61, -60, -61, -63, -62, -59, -61, -60, -60, -57, -59, -60, -59, -58, -59, -61, -62], parts: { 髮: [[48, 56, -99, 30]], 帽: [[8, 16, -99, -44], [168, 176, -99, -44], [1, 2, -99, -50]], 衣: [[72, 80, -38, 10], [168, 176, -38, 10]], 帶: [[40, 48, -40, 0]], 鞋: [[88, 96, -10, 30]] } },
  '4w_sailor': { top: [-77, -77, -77, -75, -72, -73, -75, -74, -73, -74, -75, -74, -73, -73, -75, -74, -72, -74], parts: { 髮: [[72, 80, -99, -48], [216, 224, -99, -48]], 巾: [[40, 48, -99, 0]], 衣: [[120, 128, -60, -33], [88, 96, -60, -33]], 褲: [[120, 128, -33, -2], [88, 96, -33, -2]], 鞋: [[112, 120, -14, 30], [120, 128, -2, 30]] } },
  '4_m_04_w': { top: [-83, -80, -83, -83, -82, -82, -83, -83, -82, -82, -80, -80, -79, -79, -80, -80, -79, -79], parts: { 髮: [[192, 200, -99, -55], [72, 80, -99, -55]], 衣: [[192, 200, -55, -24]], 袖: [[120, 128, -60, -22], [88, 96, -60, -22]], 腕: [[216, 224, -62, -14]], 褲: [[112, 120, -44, 0]], 襪: [[8, 16, -24, 2]], 鞋: [[168, 176, -16, 30], [120, 128, -16, 30]] } },
  '4_m_kid1_w': { top: [-78, -78, -78, -78, -77, -77, -78, -78, -77, -77, -78, -78, -77, -77, -78, -78, -77, -77], parts: { 髮: [[112, 120, -99, -44]], 衣: [[8, 16, -56, -20]], 帶: [[48, 56, -52, -20]], 褲: [[40, 48, -40, -6]], 鞋: [[192, 200, -22, 30], [112, 120, -8, 30]] } },
  '4_m_03_w': { top: [-83, -81, -83, -83, -82, -82, -83, -83, -82, -82, -81, -81, -80, -80, -81, -81, -80, -80], parts: { 髮: [[192, 200, -99, -55], [168, 176, -99, -60]], 衣: [[168, 176, -60, -22]], 領: [[120, 128, -62, -34]], 褲: [[112, 120, -46, -18]], 鞋: [[88, 96, -22, 30], [112, 120, -18, 30], [129, 136, -22, 30]] } },
  '4_m_einman2_w': { top: [-87, -86, -87, -87, -86, -86, -87, -87, -86, -86, -86, -86, -85, -85, -86, -86, -85, -85], parts: { 帽: [[232, 240, -99, -64]], 髮: [[112, 120, -99, -50]], 衣: [[232, 240, -64, -30]], 褲: [[168, 176, -46, -6]], 手套: [[88, 96, -50, -22]], 鞋: [[112, 120, -24, 30]] } },
  '4_m_orient02_w': { top: [-82, -81, -82, -82, -81, -81, -82, -82, -81, -81, -81, -81, -80, -80, -81, -81, -80, -80], parts: { 髮: [[112, 120, -99, -48], [216, 224, -99, -58]], 衣: [[8, 16, -60, -18], [216, 224, -58, -18]], 帶: [[72, 80, -60, -18]], 褲: [[112, 120, -34, 30]] } },
  '4_m_dewboy_w': { top: [-71, -71, -71, -71, -70, -70, -71, -71, -70, -70, -71, -71, -70, -70, -71, -71, -70, -70], parts: { 髮: [[112, 120, -99, -46]], 衣: [[200, 208, -56, -18]], 邊: [[120, 128, -56, -18]], 褲: [[88, 96, -34, -4]], 鞋: [[48, 56, -16, 30], [112, 120, -16, 30]] } },
  '4_f_einwoman_w': { top: [-86, -85, -86, -86, -85, -85, -86, -86, -85, -85, -85, -85, -84, -84, -85, -85, -84, -84], parts: { 帽: [[120, 128, -99, -60], [112, 120, -99, -72], [8, 16, -99, -72]], 髮: [[168, 176, -99, -28]], 衣: [[112, 120, -64, -24]], 裙: [[88, 96, -60, -4]], 褲: [[8, 16, -44, 0]], 鞋: [[112, 120, -14, 30]] } },
  '4_m_einman_w': { top: [-87, -87, -87, -87, -86, -86, -87, -87, -86, -86, -87, -87, -86, -86, -87, -87, -86, -86], parts: { 帽: [[232, 240, -99, -64]], 髮: [[216, 224, -99, -50], [168, 176, -99, -50], [72, 80, -99, -50]], 衣: [[232, 240, -64, -30]], 褲: [[88, 96, -46, -6]], 邊: [[120, 128, -36, -4]], 襪: [[112, 120, -24, 30]], 鞋: [[232, 240, -14, 30], [168, 176, -14, 30]] } },
  '4_m_rusman2_w': { top: [-86, -85, -86, -86, -85, -85, -86, -86, -85, -85, -85, -85, -84, -84, -85, -85, -84, -84], parts: { 髮: [[216, 224, -99, -50], [72, 80, -99, -50]], 衣: [[120, 128, -57, -22], [112, 120, -57, -22]], 邊: [[96, 104, -66, -18]], 褲: [[40, 48, -40, -6]], 鞋: [[216, 224, -24, 30], [168, 176, -24, 30]] } },
});
// 誰穿什麼：「地圖:外觀:x,y」（同 town-locals）→ 部位＋色帶。同一款的人，頭髮和上衣都不重複（test-g211-town-dye.mjs）
export const PEOPLE = Object.freeze({
  // 金髮紅領帶
  'aldebaran:97:212,122': '髮棕 衣青 袖白 褲灰 帶金 套棕 鞋棕', 'aldebaran:97:46,129': '髮黑 衣橘紅 袖金 褲黑 帶白 套棕 鞋棕 膚蜜', 'geffen:97:147,26': '髮灰棕 衣藕紫 袖白 褲灰 帶金 套棕 鞋黑 膚白', 'geffen:97:203,146': '髮銀 衣酒 袖紫灰 褲黑 帶橘金 套灰 鞋黑',
  'izlude:97:140,186': '髮橘金 衣藍 袖白 褲白 帶紅 套棕 鞋棕 膚蜜', 'izlude:97:132,49': '髮藍 衣白 袖銀 褲藍 帶藍 套灰 鞋黑 膚白', 'lighthalzen:97:125,68': '髮酒 衣黑 袖白 褲黑 帶酒 套黑 鞋黑 膚白', 'morocc:97:60,42': '髮駝 衣米 袖橘金 褲駝 帶青 套棕 鞋駝 膚曬',
  'payon:97:143,143': '髮紫灰 衣綠 袖米 褲棕 帶橘紅 套棕 鞋灰棕 膚蜜', 'payon:97:135,320': '髮灰 衣棕 袖綠 褲青 帶米 套灰棕 鞋棕', 'umbala:97:177,153': '髮橘紅 衣金 袖青 褲綠 帶棕 套駝 鞋棕 膚曬', 'prontera:97:168,228': '髮金 衣紅 袖白 褲藍 帶金 套棕 鞋棕',
  // 長髮背心男
  'alberta:98:83,96': '髮棕 衣藍 褲白 腕駝 鞋棕 膚蜜', 'aldebaran:98:67,154': '髮金 衣青 褲灰棕 腕棕 鞋灰', 'comodo:98:169,284': '髮橘紅 衣橘金 褲青 腕米 鞋駝 膚曬', 'harboro1:98:344,61': '髮灰 衣酒 褲棕 腕灰棕 鞋黑', 'harboro1:98:352,172': '髮黑 衣駝 褲藍 腕棕 鞋棕 膚曬',
  'izlude:98:55,159': '髮藍 衣白 褲藍 腕藍 鞋灰棕', 'morocc:98:102,298': '髮灰棕 衣紅 褲米 腕金 鞋駝 膚曬', 'payon:98:132,235': '髮酒 衣綠 褲棕 腕米 鞋灰棕 膚蜜',
  // 包頭巾旅人
  'alberta:99:43,244': '髮金 巾橘金 衣青 褲白 鞋棕 膚蜜', 'alberta:99:58,80': '髮酒 巾白 衣藍 褲灰 鞋黑', 'geffen:99:103,42': '髮棕 巾金 衣藕紫 褲黑 鞋灰棕 膚白', 'harboro1:99:352,199': '髮銀 巾紅 衣灰 褲黑 鞋棕 膚蜜', 'morocc:99:201,30': '髮黑 巾白 衣橘紅 褲米 鞋棕 膚曬',
  'morocc:99:273,79': '髮灰棕 巾藍 衣白 褲藍 鞋駝 膚曬', 'payon:99:91,77': '髮藍 巾綠 衣米 褲棕 鞋灰棕 膚蜜', 'payon:99:161,54': '髮橘金 巾米 衣綠 褲灰 鞋棕',
  // 金髮短裙女
  'aldebaran:101:81,61': '髮棕 衣青 裙青 套白 帶金 邊米', 'aldebaran:101:146,124': '髮黑 衣紅 裙黑 套棕 邊金 膚白', 'dewata:101:249,87': '髮灰棕 衣橘金 裙橘紅 套米 帶紅 邊青 膚曬', 'geffen:101:111,48': '髮酒 衣藕紫 裙藕紫 套灰 帶白 邊米', 'geffen:101:196,167': '髮橘金 衣黑 裙酒 套藕紫 帶酒 邊金 膚白',
  'yuno:101:208,164': '髮銀 衣藍 裙藍 套白 帶藍 邊金 膚白', 'yuno:101:164,200': '髮紅 衣白 裙綠 套綠 帶綠 邊橘紅',
  // 雙馬尾小女孩
  'alberta:96:117,135': '髮金 帽藍 衣白 帶紅 鞋棕', 'alberta:96:151,78': '髮棕 帽橘紅 衣青 帶金 鞋灰棕 膚蜜', 'harboro1:96:75,219': '髮橘紅 帽綠 衣駝 帶棕 鞋棕 膚蜜', 'harboro1:96:80,204': '髮黑 帽紅 衣灰 帶紅 鞋黑', 'yuno:96:217,114': '髮銀 帽藕紫 衣紫灰 帶金 鞋黑 膚白', 'prontera:96:218,218': '髮酒 帽白 衣玫瑰 帶白 鞋酒',
  // 水手
  'alberta:100:53,39': '髮黑 巾紅 衣藍 褲白 鞋棕 膚蜜', 'harboro1:100:352,190': '髮橘紅 巾米 衣綠 褲棕 鞋黑 膚曬',
  // 長瀏海背心男
  'amatsu:86:179,107': '髮黑 衣酒 袖白 腕灰 褲紫灰 襪白 鞋黑', 'comodo:86:224,187': '髮橘金 衣青 袖米 腕棕 褲駝 襪橘金 鞋棕 膚蜜', 'morocc:86:240,72': '髮灰 衣橘紅 袖米 腕米 褲棕 襪米 鞋駝 膚曬', 'prontera:86:73,140': '髮酒 衣藍 袖白 腕金 褲灰棕 襪白 鞋棕',
  // 刺蝟頭小男孩
  'brasilis:706:181,250': '髮黑 衣金 帶綠 褲青 鞋棕 膚曬', 'comodo:706:209,314': '髮橘紅 衣白 帶藍 褲駝 鞋灰棕 膚蜜', 'izlude:706:146,205': '髮金 衣藍 帶紅 褲灰 鞋棕', 'prontera:706:248,212': '髮棕 衣綠 帶橘金 褲棕 鞋灰棕',
  // 開襟外套男
  'einbroch:85:215,180': '髮橘紅 衣灰 領金 褲黑 鞋黑', 'izlude:85:57,159': '髮金 衣藍 領白 褲灰 鞋棕 膚蜜', 'lighthalzen:85:141,162': '髮黑 衣酒 領銀 褲黑 鞋灰棕 膚白', 'prontera:85:123,102': '髮銀 衣綠 領米 褲棕 鞋棕',
  // 捲髮礦工
  'einbech:854:216,118': '帽橘紅 髮黑 衣駝 褲灰 手套黑 鞋棕', 'einbroch:854:229,149': '帽藍 髮橘金 衣藍 褲灰棕 手套棕 鞋黑', 'lighthalzen:854:89,73': '帽酒 髮銀 衣白 褲黑 手套酒 鞋灰棕',
  // 斜背帶東方人
  'gonryun:89:118,111': '髮黑 衣紅 帶金 褲黑', 'morocc:89:54,251': '髮棕 衣青 帶米 褲駝 膚曬', 'prontera:89:174,328': '髮銀 衣藍 帶白 褲灰',
  // 其餘兩兩同款
  'dewata:538:228,177': '髮黑 衣橘金 邊白 褲青 鞋棕', 'malaya:538:119,217': '髮棕 衣青 邊米 褲駝 鞋灰棕',
  'einbech:850:176,125': '帽橘金 髮酒 衣綠 裙灰 褲棕 鞋棕', 'einbroch:850:208,208': '帽藍 髮銀 衣酒 裙藍 褲灰 鞋黑 膚白',
  'einbech:855:172,113': '帽橘紅 髮黑 衣橘金 褲灰棕 邊米 襪棕 鞋棕 膚蜜', 'einbroch:855:236,191': '帽黑 髮銀 衣藍 褲黑 邊灰 襪灰 鞋黑',
  'moscovia:968:233,204': '髮黑 衣藍 邊白 褲酒 鞋棕 膚白', 'prontera:968:228,279': '髮棕 衣綠 邊金 褲灰 鞋灰棕',
});
export const outfit = text => Object.fromEntries(text.split(' ').map(t => { const part = ['手套'].find(p => t.startsWith(p)) ?? t[0]; return [part, t.slice(part.length)]; }));

const nameOf = file => /(?:^|[\\/])npc[\\/]([^\\/]+)\.spr\s*$/i.exec(file ?? '')?.[1].toLowerCase();
const lum = (r, g, b) => r * 0.3 + g * 0.59 + b * 0.11;
const MOST = 256 * 256; // 一幀最多幾點（真的圖都在 128×128 以內）：尺寸和資料對不起來、太大的一律不碰，下面的迴圈最多跑 幀數 × MOST 次
const whole = f => f?.type === 0 && f.width > 0 && f.height > 0 && f.width * f.height <= MOST && f.data?.length === f.width * f.height && f.originalHeight > 0 && f.originalHeight <= f.height;
const inside = f => (f.height - f.originalHeight) >> 1; // Legacy 把圖放在 2 的次方方塊的中間（Loaders/Sprite.js:543）
// spr：剛解好、還沒裁邊的索引圖。分好的記在 spr.g8lParts：部位 → [[新色號, 原色號]…]。圖和表對不起來就不分（那一款照原色）
export function splitLook(file, spr) {
  const name = nameOf(file), look = Object.hasOwn(LOOKS, name ?? '') ? LOOKS[name] : null, frames = spr?.frames, pal = spr?.palette;
  if (!look || !spr || spr.g8lParts || pal?.length !== 1024 || frames?.length !== look.top.length || !frames.every(whole)) return spr;
  const used = new Uint8Array(256); for (const f of frames) for (const v of f.data) used[v] = 1;
  const free = []; for (let i = 1; i < 253; i++) if (!used[i]) free.push(i);
  const rules = Object.entries(look.parts).flatMap(([part, rows]) => rows.map(([from, to, top, end]) => ({ part, from, to, top, end }))), moved = new Map(), parts = {};
  if (free.length < rules.reduce((n, r) => n + r.to - r.from, 0)) return spr; // 空色號不夠分
  for (const [n, f] of frames.entries()) for (let y = 0; y < f.height; y++) {
    const row = look.top[n] + y - inside(f), here = rules.filter(r => row >= r.top && row < r.end);
    if (here.length) for (let i = y * f.width, end = i + f.width; i < end; i++) {
      const v = f.data[i], r = v && here.find(q => v >= q.from && v < q.to); if (!r) continue;
      const key = r.part + v; let to = moved.get(key);
      if (to === undefined) { moved.set(key, to = free.pop()); pal.copyWithin(to * 4, v * 4, v * 4 + 4); (parts[r.part] ??= []).push([to, v]); }
      f.data[i] = to;
    }
  }
  spr.g8lParts = parts; return spr;
}
export function splitLooks(FileManager) { // 接在 Worker 入口（gen-odin-rbl-bundle.mjs），要在裁邊（trimLooks）裡面
  const load = FileManager.load;
  FileManager.load = function loadSplit(filename, callback, args) { return nameOf(filename) in LOOKS ? load.call(this, filename, (result, error) => callback(splitLook(filename, result), error), args) : load.call(this, filename, callback, args); };
}
// 一套顏色：部位裡最亮的對色帶最亮、最暗對最暗，中間照明暗內插
export function dyed(spr, text) {
  const wear = outfit(text), out = Uint8Array.from(spr.palette);
  for (const [part, name] of Object.entries(wear)) {
    if (part === '膚') { for (let v = SKIN[0]; v < SKIN[1]; v++) for (let c = 0; c < 3; c++) out[v * 4 + c] = Math.min(255, spr.palette[v * 4 + c] * SKINS[name][c]); continue; }
    const own = (spr.g8lParts[part] ?? []).map(([to]) => [to, lum(...spr.palette.subarray(to * 4, to * 4 + 3))]), lights = own.map(o => o[1]), lo = Math.min(...lights), hi = Math.max(...lights);
    const ramp = RAMPS[name].match(/../g).map(h => parseInt(h, 16)), n = ramp.length / 3 - 1;
    for (const [to, l] of own) { const p = (hi - l) / Math.max(1, hi - lo) * n, k = Math.min(n - 1, Math.floor(p)); for (let c = 0; c < 3; c++) out[to * 4 + c] = ramp[k * 3 + c] * (1 - p + k) + ramp[k * 3 + 3 + c] * (p - k); }
  }
  return out;
}
// 256×1 的調色盤貼圖，同 Core/Client.js:355-372；每一格都在畫，綁過的貼圖要還回去
export function palettePicture(gl, palette) {
  const t = gl.createTexture(), was = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, palette);
  for (const k of [gl.TEXTURE_MAG_FILTER, gl.TEXTURE_MIN_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
  gl.bindTexture(gl.TEXTURE_2D, was); return t;
}
// 舞台上的調色盤。memory：Legacy 的 MemoryManager；kept：不讓它 30 秒清掉的名單（keepLooks）；texture(palette)：上傳 256×1；remove(name)：連貼圖放掉
export function createDyes({ memory, kept, texture, remove }) {
  const made = new Set();
  const paint = (who, spr) => (spr?.g8lParts && Object.hasOwn(PEOPLE, who) ? dyed(spr, PEOPLE[who]) : null);
  return {
    file(who, spr) { // 這位的調色盤檔名；null＝原色
      const name = `g8l-dye/${who}.pal`; if (made.has(name) && memory.exist(name)) return name;
      const palette = paint(who, spr); if (!palette) return null;
      memory.set(name, { palette, texture: texture(palette) }); kept.add(name); made.add(name); return name;
    },
    wear: (who, spr) => { const palette = paint(who, spr); return palette ? { ...spr, palette } : spr; }, // 橫幅、聊天的小人
    clear() { for (const name of made) { kept.delete(name); remove(name); } made.clear(); },
    size: () => made.size,
  };
}
