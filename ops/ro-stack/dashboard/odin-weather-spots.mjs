// 全服氣象事件的地點與台詞表（純資料，docs/cloud/weather-1-news.md 第 1 點）。
// 地點：at 事件中心、view 最佳觀看點，兩個都站得到（scripts/test-g211-weather-events.mjs 拿 public/ro/data/odin-map-cells 逐格驗：可走、和那張圖最大的那塊地連著、
//   從觀看點直直走得到中心）；focus 是海上的位置（浪、水龍捲本身），本來就站不到。todo: true 的不會被排到。
const spot = (map, at, view, more = {}) => Object.freeze({ map, at: Object.freeze(at), view: Object.freeze(view), ...more });
const three = (map, ...pairs) => pairs.map(([at, view]) => spot(map, at, view));
const NO_SEA = Object.freeze({ todo: true, why: '座標站得到，但 odin-sea.mjs SEAS 沒有這張圖的海，climateOf 也判成室內（_dun），現在去了看不到海' });

// 台詞念的地名 → 地圖。圖名對照 public/ro/data/map-names.json；野外歸哪座城照 world-map-grid-config.js 的 membership
export const PLACES = Object.freeze({
  艾爾貝塔: Object.freeze([ // 東邊碼頭：帆船在 (226,166)、(226,216)、(245,53)，燈塔在 (223,121)（public/ro/client/drone-bake/alberta.json）
    spot('alberta', [205, 171], [194, 171], { focus: Object.freeze([240, 171]) }),
    spot('alberta', [205, 222], [194, 222], { focus: Object.freeze([240, 222]) }),
    spot('alberta', [245, 95], [234, 95], { focus: Object.freeze([275, 95]) }),
  ]),
  龜島: Object.freeze([spot('tur_dun01', [213, 75], [209, 65], NO_SEA), spot('tur_dun01', [114, 133], [103, 129], NO_SEA)]),
  普隆德拉: Object.freeze(three('prontera', [[155, 226], [146, 223]], [[154, 64], [155, 52]], [[203, 177], [209, 182]])),
  普隆德拉南門外: Object.freeze(three('prt_fild08', [[103, 286], [115, 283]], [[155, 189], [162, 186]], [[203, 61], [211, 53]])),
  普隆德拉西門外: Object.freeze(three('prt_fild05', [[219, 245], [227, 244]], [[190, 343], [183, 340]], [[286, 52], [287, 63]])),
  斐揚: Object.freeze(three('payon', [[151, 210], [160, 209]], [[234, 240], [246, 239]], [[118, 59], [126, 57]])),
  斐揚郊外: Object.freeze(three('pay_fild08', [[195, 229], [184, 225]], [[154, 62], [144, 66]], [[126, 141], [120, 131]])),
  斐揚森林: Object.freeze(three('pay_fild01', [[104, 107], [104, 119]], [[167, 259], [157, 253]], [[248, 252], [237, 248]])),
  夢羅克: Object.freeze([...three('moc_ruins', [[152, 68], [161, 67]], [[53, 57], [63, 56]]), ...three('morocc', [[63, 62], [66, 73]], [[157, 92], [158, 101]])]),
  夢羅克沙漠: Object.freeze([...three('moc_fild11', [[208, 190], [220, 189]], [[304, 276], [315, 271]]), ...three('moc_fild12', [[175, 159], [179, 166]], [[74, 358], [86, 361]])]),
  夢羅克郊外: Object.freeze(three('moc_fild07', [[309, 100], [316, 90]], [[140, 109], [147, 105]], [[240, 125], [242, 133]])),
  吉芬: Object.freeze(three('geffen', [[88, 52], [85, 60]], [[151, 57], [148, 49]], [[189, 135], [189, 123]])),
  吉芬郊外: Object.freeze([...three('gef_fild00', [[242, 136], [249, 133]], [[89, 346], [101, 344]]), ...three('gef_fild07', [[87, 187], [99, 184]], [[215, 187], [203, 186]])]),
  艾音布羅克: Object.freeze([...three('einbroch', [[157, 297], [163, 292]], [[229, 187], [230, 195]]), ...three('ein_fild08', [[236, 318], [229, 315]])]),
  姜餅城: Object.freeze([...three('xmas_fild01', [[89, 74], [84, 67]], [[130, 189], [142, 187]], [[183, 189], [190, 186]]),
    spot('xmas', [0, 0], [0, 0], { todo: true, why: 'public/ro/data/odin-map-cells 沒有這張圖，雲端驗不了' })]),
  龍之城: Object.freeze(three('louyang', [[220, 192], [223, 199]], [[219, 49], [207, 48]], [[67, 212], [78, 211]])),
  崑崙: Object.freeze(three('gonryun', [[156, 81], [160, 72]], [[219, 131], [209, 129]], [[121, 129], [133, 130]])),
  汶巴拉溪邊: Object.freeze(three('um_fild01', [[91, 94], [99, 94]], [[145, 83], [135, 77]], [[126, 210], [116, 203]])), // 水邊兩格內的乾地
});
// 台詞用字和地圖名不同的地方：畫面上的地名照地圖名，念的那句照錄音
export const placeName = place => shownText(place);
// 錄音稿寫「姜餅城」，遊戲裡是「薑餅城」：畫面上的字一律照遊戲，念的還是錄音原句（字數一樣，字幕的時間照用）
export const shownText = text => text.replaceAll('姜餅城', '薑餅城');

// unseen：還沒有畫面、說明原因；有這一欄的不排、不播，免得播了沒東西看。畫面做好就拿掉（小型的總數要保持偶數：一輪發兩個）。
// 現象。size：big 大型災害、small 小型現象；grade：blue 提醒、yellow 注意、orange 警戒、red 警告、wonder 奇觀；radius 幾格；
// hours：[從, 到] 遊戲時刻，高峰前 10 分鐘到高峰結束都要在裡面（超過 24＝隔天凌晨；深夜 19:20～04:40，odin-gfx-sky.mjs SUN_CLOCK）；
// after 'rain'：那張圖的雨剛停才排；likes：優先挑這種天氣的時刻，挑不到就不管
const NIGHT = Object.freeze([19.5, 28.5]), DAY = Object.freeze([7.5, 17.5]);
const wet = w => w.rain > 0, dry = w => w.rain <= 0 && w.snow <= 0 && w.fog < 0.5;
export const KINDS = Object.freeze({
  typhoon: { name: '颱風浪', size: 'big', grade: 'red', radius: 40, unseen: '大浪還沒接上（g211-sea-weather 做好後拿掉這一行就會排）' },
  waterspout: { name: '水龍捲', size: 'big', grade: 'orange', radius: 30 },
  tornado: { name: '龍捲風', size: 'big', grade: 'red', radius: 30 },
  sandstorm: { name: '沙塵暴', size: 'big', grade: 'orange', radius: 60, hours: DAY },
  ashfall: { name: '火山灰', size: 'big', grade: 'orange', radius: 60, unseen: '沒有火山灰的畫面' },
  thunder: { name: '雷暴', size: 'big', grade: 'orange', radius: 50, likes: wet },
  blizzard: { name: '暴風雪', size: 'big', grade: 'red', radius: 60 },
  noctiluca: { name: '夜光海', size: 'small', grade: 'wonder', radius: 30, hours: NIGHT, likes: dry, unseen: '夜光海還沒接上（g211-sea-weather）' },
  fog: { name: '濃霧', size: 'small', grade: 'yellow', radius: 50, likes: w => w.fog > 0.5, unseen: '沒有海霧的畫面（只有整張圖變白，看不出一道霧推過來）' },
  dustdevil: { name: '塵捲風', size: 'small', grade: 'blue', radius: 12, hours: DAY, likes: dry },
  hail: { name: '冰雹', size: 'small', grade: 'yellow', radius: 30, likes: w => wet(w) || w.snow > 0, unseen: '沒有冰雹的畫面' },
  aurora: { name: '極光', size: 'small', grade: 'wonder', radius: 60, hours: NIGHT, likes: dry },
  meteors: { name: '流星雨', size: 'small', grade: 'wonder', radius: 60, hours: NIGHT, likes: dry },
  eclipse: { name: '日蝕', size: 'small', grade: 'wonder', radius: 60, hours: DAY, likes: dry },
  bloodmoon: { name: '血月', size: 'small', grade: 'wonder', radius: 60, hours: NIGHT, likes: dry },
  rainbow: { name: '彩虹', size: 'small', grade: 'wonder', radius: 50, hours: DAY, after: 'rain' },
  fireflies: { name: '螢火蟲', size: 'small', grade: 'wonder', radius: 20, hours: NIGHT, likes: dry, unseen: '沒有螢火蟲的畫面' },
  mirage: { name: '海市蜃樓', size: 'small', grade: 'wonder', radius: 40, hours: DAY, likes: dry, unseen: '沒有海市蜃樓的畫面' },
  heatwave: { name: '熱浪', size: 'small', grade: 'yellow', radius: 60, hours: DAY, likes: dry, unseen: '沒有熱浪的畫面' },
  petals: { name: '櫻吹雪', size: 'small', grade: 'wonder', radius: 30, likes: w => w.petal > 0 || dry(w) },
  leaves: { name: '落葉', size: 'small', grade: 'blue', radius: 30, likes: w => dry(w) && !(w.petal > 0) },
});

// 48 句錄好的台詞，順序照 docs/WEATHER_BROADCAST_SCRIPTS.md（測試逐字比對）。語音照「文字完全相同」對索引，不靠編號，索引重編也不會播錯句。
// say：什麼時候念才是真的——publish 發布、soon 高峰前 10 分鐘（警戒期，已經看得到）、rogue 高峰中瘋狗浪打上來、total 進入高峰（全食）、clear 解除。
// when：'tonight' 念的時候和高峰是同一個晚上才行；'eight' 高峰含遊戲時刻 20:00、而且還沒到；'today' 高峰在同一個遊戲日。off：不用，why 說原因
const line = (kind, place, say, text, more = {}) => Object.freeze({ kind, place, say, text, ...more });
export const LINES = Object.freeze([
  line('opener', '普隆德拉', 'publish', '氣象局發布最新天氣特報。普隆德拉一帶天氣出現明顯變化，請民眾留意。', { only: Object.freeze(['tornado', 'thunder', 'dustdevil']) }),
  line('opener', '艾爾貝塔', 'publish', '這裡是鬼島氣象台，為您播報最新天氣動態。艾爾貝塔目前風浪增強，請注意安全。', { only: Object.freeze(['typhoon', 'waterspout']) }),
  line('typhoon', '艾爾貝塔', 'publish', '氣象局發布海上颱風警報。艾爾貝塔外海風浪明顯增強，浪高可達六米，沿岸地區請勿靠近。預計今晚八點風浪達到最強，請民眾遠離海邊。', { when: 'eight' }),
  line('typhoon', '龜島', 'publish', '受颱風外圍環流影響，龜島沿岸已出現長浪，浪高五米。氣象局提醒，觀浪行為相當危險，請勿前往堤防與礁岩區。'),
  line('typhoon', '艾爾貝塔', 'soon', '艾爾貝塔風浪即將達到高峰，浪高上看七米。請民眾留在室內，不要前往海邊觀浪。'),
  line('typhoon', '艾爾貝塔', 'clear', '海上颱風警報解除。艾爾貝塔風浪逐漸減弱，沿岸地區仍請注意長浪。'),
  line('typhoon', '艾爾貝塔', 'rogue', '氣象局發布異常巨浪警示。艾爾貝塔外海偵測到異常巨浪，浪高可達周圍海浪的兩倍以上，來向難以預測。請沿岸民眾立即遠離水邊。'),
  line('typhoon', '龜島', 'rogue', '龜島沿岸出現瘋狗浪，巨浪前方伴隨異常深的波谷，衝擊力強。氣象局呼籲，不要在礁岩與堤防上停留。'),
  line('noctiluca', '艾爾貝塔', 'publish', '艾爾貝塔沿岸今晚出現罕見的夜光海現象，海水受到擾動時會發出藍色光芒。氣象局提醒，夜間海邊濕滑，前往觀賞請注意腳下安全。', { when: 'tonight' }),
  line('noctiluca', '龜島', 'soon', '受夜光藻大量繁殖影響，龜島海面今晚呈現藍色螢光，浪頭最為明顯。觀賞請勿下水，以免發生危險。', { when: 'tonight' }),
  line('fog', '艾爾貝塔', 'soon', '艾爾貝塔港口一帶出現濃霧，能見度不足一百米。氣象局提醒，行車請開啟霧燈、減速慢行，港口作業請注意安全。'),
  line('fog', '龜島', 'soon', '海霧正由龜島外海向陸地推進，霧層深厚。請民眾避免前往海邊與高處，以免迷失方向。'),
  line('waterspout', '艾爾貝塔', 'soon', '艾爾貝塔外海出現水龍捲，漏斗雲直達海面，正朝東北方移動。氣象局提醒，船隻請立即避開，沿岸民眾請勿靠近海邊觀看。'),
  line('waterspout', '龜島', 'soon', '龜島海面形成水龍捲，底部噴霧明顯，風速可達每小時八十公里。請民眾留在安全處所，不要前往海邊。'),
  line('tornado', '普隆德拉南門外', 'soon', '氣象局發布龍捲風警報。普隆德拉南門外原野出現龍捲風，正朝東方移動。請民眾立即進入堅固建築物，遠離窗戶，不要在戶外停留。'),
  line('tornado', '斐揚郊外', 'soon', '斐揚郊外上空漏斗雲已接觸地面，塵土飛揚。氣象局呼籲，附近民眾儘速避難，切勿前往觀看。'),
  line('dustdevil', '夢羅克', 'soon', '夢羅克一帶出現塵捲風，塵土被捲起數十米高。影響範圍小，請民眾經過時注意飛沙。'),
  line('dustdevil', '普隆德拉西門外', 'soon', '普隆德拉西門外出現塵捲風，落葉與塵土盤旋上升。請民眾經過時注意安全。'),
  line('sandstorm', '夢羅克', 'publish', '氣象局發布沙塵暴警報。一道沙塵牆正朝夢羅克推進，高度可達五百米，能見度將降至近乎零。請民眾緊閉門窗，不要外出。'),
  line('sandstorm', '夢羅克', 'soon', '夢羅克一帶沙塵瀰漫，天空呈現灰黃色。氣象局提醒，呼吸道敏感民眾請減少外出，行車請停靠安全處。'),
  line('ashfall', '諾可羅德', 'soon', '諾可羅德火山活動加劇，灰柱衝上高空，火山灰正隨風飄向西方。氣象局提醒，落灰地區請佩戴口罩，避免戶外活動。', { off: true, why: '工作單列為意思不明；地圖名表裡「諾可羅德」是朱諾的熔岩洞窟（mag_dun01～03），洞裡沒有天空，灰柱衝上高空不成立' }),
  line('ashfall', '艾音布羅克', 'soon', '艾音布羅克一帶出現降灰，天空變暗。請民眾關閉門窗，飲用水請加蓋，避免吸入火山灰。'),
  line('thunder', '吉芬', 'soon', '氣象局發布大雷雨特報。吉芬一帶雷電活動頻繁，伴隨強陣風。請民眾避免在空曠處與高處停留，不要靠近金屬物體。'),
  line('thunder', '普隆德拉', 'soon', '普隆德拉上空對流旺盛，閃電不斷。氣象局提醒，戶外活動請儘速進入室內。'),
  line('hail', '姜餅城', 'soon', '姜餅城一帶降下冰雹，顆粒大小約兩公分。請民眾不要在戶外停留，車輛請移至遮蔽處。'),
  line('hail', '吉芬郊外', 'soon', '吉芬郊外降下冰雹，地面迅速積白。請民眾儘速進入室內躲避。'),
  line('blizzard', '姜餅城', 'soon', '氣象局發布暴風雪警報。姜餅城一帶風雪交加，能見度極低，積雪快速增加。請民眾不要外出，行車請加裝雪鏈。'),
  line('blizzard', '汶巴拉', 'soon', '汶巴拉正遭受暴雪侵襲，雪花橫飛。氣象局呼籲，非必要請勿前往山區。', { off: true, why: '汶巴拉是叢林，不下雪' }),
  line('aurora', '姜餅城', 'publish', '受太陽活動影響，姜餅城夜空今晚有機會出現極光，綠色光簾將在北方天空舞動。觀賞請注意保暖，山區夜間行車請小心。', { when: 'tonight' }),
  line('aurora', '汶巴拉', 'soon', '汶巴拉上空出現罕見極光，光帶下緣銳利、緩慢波動。氣象局提醒，夜間外出請注意安全。', { off: true, why: '汶巴拉是熱帶叢林，不會有極光' }),
  line('meteors', '普隆德拉', 'publish', '今晚普隆德拉夜空將迎來流星雨高峰，每小時可見流星約六十顆。觀賞請選擇光害較少處，夜間外出請注意安全。', { when: 'tonight' }),
  line('meteors', '斐揚', 'soon', '斐揚上空流星活動頻繁，偶有明亮火流星劃過。氣象局提醒，觀賞時請勿在道路中央停留。'),
  line('eclipse', '普隆德拉', 'publish', '普隆德拉一帶即將出現日蝕，天空將短暫變暗。氣象局提醒，觀測日蝕請使用專用濾鏡，切勿直視太陽，以免傷害眼睛。'),
  line('eclipse', '吉芬', 'total', '日蝕進入全食階段，吉芬天空呈現暮色。請民眾使用合格觀測設備，不要以肉眼直視。'),
  line('bloodmoon', '普隆德拉', 'publish', '今晚普隆德拉夜空將出現月全蝕，月亮逐漸轉為暗紅色。觀賞無需特殊設備，夜間外出請注意保暖與安全。', { when: 'tonight' }),
  line('bloodmoon', '夢羅克', 'soon', '夢羅克夜空出現血月，月面呈現暗紅色。氣象局提醒，夜間外出請注意安全。'),
  line('rainbow', '普隆德拉', 'soon', '普隆德拉雨勢停歇，陽光穿透水氣，天空出現彩虹，偶有雙虹同時可見。路面仍然濕滑，行車請減速慢行。'),
  line('rainbow', '斐揚', 'soon', '斐揚雨後放晴，天空出現雙彩虹。氣象局提醒，山路濕滑，行走請小心。'),
  line('fireflies', '斐揚森林', 'publish', '斐揚森林一帶今晚螢火蟲大量出現，低空閃爍。氣象局提醒，觀賞請勿捕捉，夜間山路請小心行走。', { when: 'tonight' }),
  line('fireflies', '汶巴拉溪邊', 'soon', '汶巴拉溪邊螢火蟲成群飛舞，綠色光點遍布草叢。觀賞請勿下水，注意腳下安全。'),
  line('mirage', '夢羅克沙漠', 'soon', '夢羅克沙漠遠方出現海市蜃樓景象，景物倒影浮於地表。氣象局說明，這是溫度差造成的光線折射，請民眾不要誤判距離。'),
  line('mirage', '夢羅克郊外', 'soon', '夢羅克郊外出現海市蜃樓，遠方綠洲倒影清晰可見。氣象局提醒，沙漠行進請攜帶充足飲水，不要偏離道路。'),
  line('heatwave', '夢羅克', 'publish', '氣象局發布高溫特報。夢羅克一帶氣溫上看四十二度，地面熱氣蒸騰。請民眾多補充水分，避免長時間曝曬。'),
  line('heatwave', '普隆德拉', 'publish', '普隆德拉今日高溫炎熱，氣溫上看三十八度。氣象局提醒，戶外工作請定時休息、補充水分。', { when: 'today' }),
  line('petals', '龍之城', 'soon', '龍之城一帶陣風吹起，櫻花瓣如雪飄落。氣象局提醒，落花路面濕滑，行走請注意腳下。'),
  line('leaves', '崑崙', 'soon', '崑崙一帶秋風漸強，落葉成團飛舞。行車請注意視線，保持安全距離。'),
  line('closer', null, 'clear', '以上是鬼島氣象台的最新播報，請民眾持續留意天氣變化，注意安全。'),
  line('closer', null, 'clear', '氣象局將持續監測，最新消息請鎖定鬼島氣象台。'),
]);
// 這種現象可以在哪些地方發生：有沒停用的台詞念到、而且有站得到的座標
export const placesOf = kind => [...new Set(LINES.filter(l => l.kind === kind && !l.off).map(l => l.place))].filter(p => PLACES[p]?.some(s => !s.todo));
