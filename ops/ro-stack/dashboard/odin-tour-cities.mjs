// G8L-211 城鎮導覽沉浸：各城的鏡頭表（資料，靜態美術資料，和小地圖同性質；DESIGN-CINEMA §5.1「每座城的腳本只存地標與街道的鏡位座標」）。
// 導演（odin-tour-director.mjs）只讀這裡；換城＝加一筆 TOURS[map]。沒有資料的城不播導覽（§5.1：沒有通用模板）。
// 座標＝rAthena 地圖格（原點左下、y 往北）。鏡位：地面 { eye, eh, at, th, fov }（eh／th 離地高，ez／tz 絕對高）；空拍 { aim, th, pitch, yaw, zoom, fov }
// （Legacy 的四個量，俯仰 180 平視、>180 往下；轉角 0 北、−90 東）。'prev'＝接上一鏡的終點（連續鏡，不切）；'home'＝回主角。
// 對焦只准四種（FOCUS-RULES §0.1；CITY-prontera §5.2 四欄表為準，§1、§4 的舊說法無效）：deep 全清楚｜far 遠焦（只糊近）｜near 近焦（只糊遠）｜
// rack 推焦（同一 dir 推一次）。焦點：世界點 [x, y, 離地高]、{ ahead: n }（超焦距：n 格以遠全清楚，R2）、'person'（最近的已推送實體）。
// 現場人數（§8）：when：該點 r 格內有已推送的實體 → people，否則 empty（覆寫 moves／focus）。dodge：路徑 1.5 格內有實體（含主角）就平移（REVIEW-r2 N1）。

// 普隆德拉（g211-city-tour/CITY-prontera.md R3，12/07 PASS；REVIEW-r2 必修 N1～N3、小修 1～5 已落在下面，逐條見各鏡註解）。
const P = (eye, at, o = {}) => ({ eye, at, eh: 2, th: 1.5, fov: 30, ...o });
const KAFRA_S = { at: [151, 29], r: 2 }, KAFRA_N = { at: [152, 326], r: 2 };
const PRONTERA = Object.freeze({
  map: 'prontera', bgm: '08',
  shots: [
    // 起
    // 規劃的 zoom 1200→900、視野 15°：本機實錄眼距 450～600 格時整片被地圖的霧蓋白（sample/r1），改視野 30°、zoom 640→520，畫到的範圍相近。
    { id: 'P01', kind: '空拍', moves: [{ len: 4, curve: 'S', orbit: true, keys: [{ aim: [156, 200], pitch: 262, yaw: 0, zoom: 640, fov: 30 }, { aim: [156, 200], pitch: 250, yaw: 24, zoom: 520, fov: 30 }] }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R9：空拍看全城平面圖' }] },
    // N1：主角（或任何已推送的實體）在中線 1.5 格內時不穿過他：x 158 的路徑實錄會擦過門柱（sample/r1，審查預告的情況），改用審查的退路——
    // 停在主角身後約 6 格、不穿過（門外看卡普拉會被城門西牆擋住，sample/r2），推焦拱頂 → 拱下的主角；卡普拉交給下一鏡 P03。
    { id: 'P02', kind: '穿越', when: KAFRA_S,
      dodge: { moves: [{ len: 5.5, curve: 'T', keys: [P([156, 12], [156, 40], { th: 3, fov: 40 }), P([156, 19], [156, 40], { th: 2.6, fov: 40 })] }],
        focus: [{ at: 0, kind: 'rack', dir: 'far', a: [156, 22, 6], b: [156, 26, 1.2], rackAt: 3, ms: 800, strength: 0.6, label: '拱頂 → 拱下的主角', blur: '近：拱頂', rule: 'R4、R5 視線轉移（R14：40° 強度 ≤0.9）' }] },
      moves: [{ len: 5.5, curve: 'T', keys: [P([156, 12], [156, 30], { th: 3.6, fov: 40 }), P([156, 22], [156, 60], { th: 3.4, fov: 50 }), P([156, 30], [156, 90], { th: 3.2, fov: 30 })] }],
      people: { focus: [{ at: 0, kind: 'rack', dir: 'far', a: [156, 22, 6], b: [151, 29, 1.2], rackAt: 2.6, ms: 800, strength: 0.3, label: '拱頂 → 南門卡普拉', blur: '近：拱頂與門洞', rule: 'R4、R5 視線轉移（R14：50° 強度 ≤0.3）' }] },
      empty: { focus: [{ at: 0, kind: 'rack', dir: 'far', a: [156, 22, 6], b: { ahead: 14 }, rackAt: 2.6, ms: 800, strength: 0.3, label: '拱頂 → 遠處的旗（14 格以遠全清楚）', blur: '近：拱頂與門洞', rule: 'R4、R5 視線轉移' }] } },
    // 小修 1：視野 40°、看 (153.5,26)，門洞和卡普拉同時入鏡；空城 2 s。
    { id: 'P03', kind: '居民', when: KAFRA_S,
      people: { moves: [{ len: 3, curve: 'S', keys: [P([158, 53], [153.5, 26], { th: 3, fov: 40 }), P([159, 53], [153.5, 26], { th: 3, fov: 40 })] }] },
      empty: { moves: [{ len: 2, curve: 'S', keys: [P([158, 53], [156, 24], { th: 3, fov: 40 }), P([159, 53], [156, 24], { th: 3, fov: 40 })] }] },
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R9：卡普拉約 25 格，不開近焦' }] },
    { id: 'P04', kind: '行人', moves: [{ len: 6, curve: 'L', keys: [P([152, 60], [156, 110], { th: 3.5 }), P([154, 86], [156, 110], { th: 3.5 })] }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R10：步行' }] },
    // 升＋直推（P05→P06 連續：REVIEW-r2 另記的中間值由 'prev' 補上）。
    { id: 'P05', kind: '高俯', cont: true, moves: [{ len: 5, curve: 'T', orbit: true, keys: ['prev', { aim: [156, 160], pitch: 205, yaw: 12, zoom: 150, fov: 30 }] }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R9：一點透視的大道' }] },
    // N2：P05 結尾先帶 20° 方位（建議 b），P06 拆成降落 4 s＋繞到長椅 4 s，兩段都梯形（轉 ≤20°/s，建議 a 的做法）；
    // 小修 2：坐下先平視（俯仰約 178），再抬頭到約 172 推焦。
    { id: 'P06', kind: '中景', cont: true, when: { at: [156, 204], r: 12 },
      people: { moves: [
        { len: 4, curve: 'T', keys: ['prev', P([164, 192], [156, 204], { eh: 9, th: 3 })] },
        { len: 4.5, curve: 'T', orbit: true, keys: [P([164, 192], [156, 204], { eh: 9, th: 3 }), P([167, 205], [156, 204], { eh: 1.3, th: 0.9 })] },
        { len: 0.8, curve: 'H', keys: [P([167, 205], [156, 204], { eh: 1.3, th: 0.9 })] },
        { len: 0.9, curve: 'S', keys: [P([167, 205], [156, 204], { eh: 1.3, th: 0.9 }), P([167, 205], [156, 204], { eh: 1.3, th: 2.9 })] }],
        focus: [{ at: 0, kind: 'deep', rule: 'R1、R10：降落中' }, { at: 9.3, kind: 'rack', dir: 'far', a: [165.8, 204.9, 0.8], b: 'person', ms: 800, strength: 0.8, label: '椅背 → 最近站著的人', blur: '近：椅背', rule: 'R4、R5 視線轉移' }] },
      empty: { moves: [
        { len: 4, curve: 'T', keys: ['prev', P([164, 192], [156, 204], { eh: 9, th: 3 })] },
        { len: 4.5, curve: 'T', orbit: true, keys: [P([164, 192], [156, 204], { eh: 9, th: 3 }), P([167, 205], [156, 204], { eh: 1.3, th: 0.9 })] },
        { len: 0.5, curve: 'H', keys: [P([167, 205], [156, 204], { eh: 1.3, th: 0.9 })] },
        { len: 0.9, curve: 'S', keys: [P([167, 205], [156, 204], { eh: 1.3, th: 0.9 }), P([167, 205], [156, 204], { eh: 1.3, th: 2.9 })] }],
        focus: [{ at: 0, kind: 'deep', rule: 'R1、R10：降落中' }, { at: 9, kind: 'rack', dir: 'far', a: [165.8, 204.9, 0.8], b: [156, 204, 3], ms: 800, strength: 0.8, label: '椅背 → 騎馬像', blur: '近：椅背', rule: 'R4、R5 視線轉移' }] } },
    // 承
    { id: 'P07', kind: '行人', moves: [{ len: 4.5, curve: 'L', keys: [P([90, 84], [62, 120], { th: 3.3 }), P([84, 92], [62, 120], { th: 3.3 }), P([82, 95], [62, 120], { th: 3.3 })] }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R10、R12：步行；樹幹清楚蓋滿當遮擋接' }] },
    { id: 'P08', kind: '居民', when: { at: [73, 140], r: 2 },
      people: { moves: [{ len: 3.5, curve: 'S', keys: [P([76.5, 145], [64, 118], { th: 3.2 }), P([76, 145], [64, 118], { th: 3.2 })] }],
        focus: [{ at: 0, kind: 'far', a: [64, 118, 2], strength: 0.8, label: '12 格外的棚', blur: '近：左緣小販的肩膀', rule: 'R4：肩膀只是框' }] },
      empty: { moves: [{ len: 3, curve: 'S', keys: [P([76.5, 145], [64, 118], { th: 3.2 }), P([76, 145], [64, 118], { th: 3.2 })] }],
        focus: [{ at: 0, kind: 'deep', rule: 'R1、R2：沒有肩膀' }] } },
    { id: 'P09', kind: '中景', moves: [{ len: 4, curve: 'S', keys: [P([121, 117], [116.4, 111.2], { eh: 1.6, th: 1.6 }), P([120.3, 116.2], [116.4, 111.2], { eh: 1.6, th: 1.6 })] }],
      focus: [{ at: 0, kind: 'near', a: [116.4, 111.2, 1.6], strength: 0.8, label: '路標的綠色箭頭', blur: '遠：彩色棚與豬頭招牌', rule: 'R3：只看指路的箭頭' }] },
    { id: 'P10', kind: '高俯', cont: true, moves: [{ len: 4.5, curve: 'S', orbit: true, keys: ['prev', { aim: [100, 95], pitch: 225, yaw: 150, zoom: 160, fov: 22 }] }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R9：整片屋頂與炊煙' }] },
    { id: 'P11', kind: '穿越', moves: [{ len: 5.5, curve: 'L', keys: [P([60, 204], [100, 204], { th: 3 }), P([73, 204], [120, 204], { th: 2.5, fov: 40 }), P([86, 204], [140, 203], { th: 2 })] }],
      focus: [{ at: 0, kind: 'far', a: { ahead: 12 }, strength: 0.3, label: '噴水池騎馬像（12 格以遠全清楚）', blur: '近：兩側掠過的拱', rule: 'R4、R14：拱是框' }] },
    { id: 'P12', kind: '高俯', cont: true, moves: [{ len: 4, curve: 'S', keys: ['prev', P([89, 204], [150, 200], { eh: 16, th: 0 })] }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1：兩座鐘對看' }] },
    // 轉
    { id: 'P13', kind: '行人', moves: [
      { len: 4, curve: 'T', keys: [P([166, 186.3], [180, 184], { th: 2.5 }), P([170, 185.5], [180, 184], { th: 2.5 })] },
      { len: 1, curve: 'H', keys: [P([170, 185.5], [180, 184], { th: 2.5 })] },
      { len: 1.5, curve: 'S', keys: [P([170, 185.5], [180, 184], { th: 2.5 }), P([172.5, 185.3], [181, 181], { th: 2.8 })] }],
      sound: [{ at: 5, pick: [['effect/bs_refinesuccess.wav', 2], ['effect/bs_refinefailed.wav', 1]], volume: 0.35 }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1：停住那一拍靠聲音' }] },
    // 小修 4：眼往東北 1 格。
    { id: 'P14', kind: '行人', when: { at: [137, 223], r: 2 },
      people: { moves: [{ len: 2.5, curve: 'T', keys: [P([145, 218], [136.5, 222.7], { th: 2.2 }), P([142, 218.6], [135.6, 222.2], { th: 2.1 }), P([139, 219], [134, 221], { th: 2 })] }] },
      empty: { moves: [{ len: 2.5, curve: 'T', keys: [P([145, 218], [134, 221], { th: 1.2 }), P([142, 218.6], [134, 221], { th: 1.6 }), P([139, 219], [134, 221], { th: 2 })] }] },
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R10：推進到全黑靠運鏡' }] },
    { id: 'P15', kind: '高俯', moves: [{ len: 6, curve: 'S', orbit: true, keys: [P([182, 236], [164, 262], { eh: 22, th: 3 }), P([130, 236], [148, 266], { eh: 22, th: 3 })] }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R9：櫻花整片看' }] },
    { id: 'P16', kind: '居民', when: { at: [140, 304], r: 2 },
      people: { moves: [{ len: 4.5, curve: 'H', keys: [P([139, 303], [156, 300], { th: 2.8 })] }] },
      empty: { moves: [{ len: 4, curve: 'H', keys: [P([139, 303], [156, 300], { th: 2.8 })] }] },
      focus: [{ at: 0, kind: 'rack', dir: 'far', a: [143.9, 302.1, 2.5], b: [156, 300, 2.8], rackAt: 1.4, ms: 1200, strength: 0.8, label: '城牆 → 牆邊的白櫻', blur: '近：城牆', rule: 'R5 因果揭示' }] },
    { id: 'P17', kind: '穿越', moves: [
      { len: 2, curve: 'H', keys: [P([156, 250], [156, 280], { th: 3.3 })] },
      { len: 5, curve: 'T', keys: [P([156, 250], [156, 280], { th: 3.3 }), P([156, 272], [156, 320], { eh: 5.5, th: 4.5 }), P([156, 280], [156, 326], { eh: 4.6, th: 3.6 }), P([156, 284], [156, 330], { eh: 4, th: 3 })] }],
      focus: [{ at: 0, kind: 'rack', dir: 'far', a: [156, 277, 2], b: { ahead: 12 }, rackAt: 0.6, ms: 800, strength: 0.8, label: '握著的石手 → 城堡門（12 格以遠全清楚）', blur: '近：石手', rule: 'R4、R5 因果揭示' },
        { at: 2, kind: 'far', a: { ahead: 12 }, strength: 0.6, label: '城堡正門（12 格以遠全清楚）', blur: '近：掠過鏡頭下的石手', rule: 'R4、R10' }] },
    { id: 'P18', kind: '高俯', moves: [{ len: 4.5, curve: 'S', orbit: true, keys: [{ aim: [240, 322], pitch: 200, yaw: 10, zoom: 220, fov: 15 }, { aim: [243, 333], pitch: 240, yaw: -30, zoom: 420, fov: 15 }] }],
      sound: [{ at: 4.4, file: 'se_prtchbell_03.wav', volume: 0.6 }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R7、R9：立面到十字架' }] },
    // 合
    { id: 'P19', kind: '居民', when: { at: [260, 354], r: 2 },
      people: { moves: [{ len: 4.5, curve: 'H', keys: [P([264, 362], [262, 353], { eh: 1.8, th: 0.8 })] }] },
      empty: { moves: [{ len: 4, curve: 'H', keys: [P([264, 362], [262, 353], { eh: 1.8, th: 0.8 })] }] },
      focus: [{ at: 0, kind: 'near', a: [262, 353, 0.8], strength: 0.8, label: '十字墓碑', blur: '遠：教堂的尖窗', rule: 'R3：只看那座墳' }] },
    // 小修 5：橋下那一段俯仰抬到約 175（橋腹留在上緣）。河床 −6.4、眼在絕對 −3.2（橋面格不能用地面＋高）。
    { id: 'P20', kind: '穿越', moves: [{ len: 5, curve: 'L', keys: [{ eye: [142, 346], ez: -3.2, at: [166, 346], tz: -2.6, fov: 40 }, { eye: [150, 346], ez: -3.2, at: [174, 346], tz: -2.1, fov: 45 },
      { eye: [156, 346], ez: -3.2, at: [180, 346], tz: -1.1, fov: 50 }, { eye: [162, 346], ez: -3.2, at: [186, 346], tz: -2.6, fov: 40 }] }],
      sound: [{ at: 0, file: 'se_prtthewaterofabrook.wav', volume: 0.5 }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R10：貼水穿過橋下' }] },
    // 規劃的「最後 1 秒開始升」實錄撞到上方的木招牌（sample/r2），改由 P22 一開始就升。
    // N3：眼往西 1.2 格；(150.8,333) 實拍在柱後（審查預告），往前 2 格到 (150.8,331) 乾淨（sample/stills1），卡普拉 5 格、落在右緣；只遠焦拱門。
    { id: 'P21', kind: '居民', when: KAFRA_N,
      people: { moves: [{ len: 4.5, curve: 'H', keys: [P([150.8, 331], [156, 280], { th: 4.4 })] }],
        focus: [{ at: 0, kind: 'far', a: { ahead: 14 }, strength: 0.3, label: '太陽拱門背面（14 格以遠全清楚）', blur: '近：右前景卡普拉的背影', rule: 'R4、R14' }] },
      empty: { moves: [{ len: 3.5, curve: 'H', keys: [P([150.8, 331], [156, 280], { th: 4.4 })] }],
        focus: [{ at: 0, kind: 'deep', rule: 'R1、R2：前面沒有可糊的東西' }] } },
    // 先從衛兵正上方升起（中間點），才往南拉遠：直接內插會往北退、穿過城堡前的建物（sample/r1）；終點 zoom 600、視野 30°（900 會被霧蓋白）。
    { id: 'P22', kind: '空拍', cont: true, moves: [{ len: 7, curve: 'T', orbit: true, keys: ['prev', { aim: [156, 290], pitch: 230, yaw: 180, zoom: 100, fov: 30 }, { aim: [156, 220], pitch: 250, yaw: 180, zoom: 600, fov: 30 }] }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R9：整條線一次看完' }] },
    { id: 'P23', kind: '高俯', cont: true, home: true, moves: [{ len: 3, curve: 'S', orbit: true, keys: ['prev', 'home'] }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R10：降回主角' }] },
  ],
});

// 斐揚（g211-city-tour/CITY-payon.md R3，12/08 PASS；REVIEW-r2 必修 M1～M3、小修 1～6 落在下面，逐條見各鏡註解）。對焦只照 §5.2 四欄表＋FOCUS-RULES；
// §4 舊的「移軸／清楚帶／依深度」無效。地面鏡俯仰照小修 1 壓到 175～178：th 由眼到注視點的水平距離換算（地面高度取規劃實拍 placed 的 groundEye／groundAt）。
// 沒做（REPORT 列）：K8 字卡、K15→K16 霧白遮擋（導演沒有淡出入，改硬切）、環境音（規劃只給音源座標，沒有檔名；精煉聲照審查不用）。
const G = (eye, at, o = {}) => ({ eye, at, eh: 2, th: 1.5, fov: 30, ...o });
const KAFRA_P = { at: [181, 104], r: 2 }, REFINE = { at: [144, 173], r: 3 };
const PAYON = Object.freeze({
  map: 'payon', bgm: '14', // mp3nametable：payon.rsw#bgm\14.mp3
  shots: [
    // 起
    // 眼退 1 格、看 (89,77)：(87,72) 看 (90,77) 字牌切在左緣（sample/stills1 K01a），改後四個字完整在中央（stills2 K01_c）。
    { id: 'K01', kind: '仰角', moves: [{ len: 4, curve: 'S', keys: [G([86.5, 71], [89, 77], { eh: 1.2, th: 2 }), G([87.3, 72.2], [89, 77], { eh: 1.2, th: 2 })] }],
      focus: [{ at: 0, kind: 'near', a: [89, 77, 2], strength: 0.8, label: '長丞字牌「地下女將軍」', blur: '遠：背後的岩石與樹', rule: 'R3：只看這塊字，字牌前面沒有東西' }] },
    // 小修 3：K2→K3 連續，視野 15°→30° 在 K2 降落的 5 秒內線性變完；K2 停在橋頭上方 9 格（低空還在高速平移會暈，§4 地面 ≤9 格/s），K3 以 'prev' 接、邊降邊走上橋。
    // 規劃「距離 700→240」：普隆德拉實錄 zoom ≥640 被霧蓋白，起點用 zoom 600。
    { id: 'K02', kind: '空拍', moves: [{ len: 5, curve: 'S', orbit: true, keys: [{ aim: [122, 32], pitch: 235, yaw: 0, zoom: 600, fov: 15 }, G([122, 18], [122, 43], { eh: 9, th: 3.5 })] }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R9：空拍交代湖、橋、門的地理' }] },
    // 穿越 30 格 5 s（平均 6 格/s、峰值 7.1；含從 9 格高降到人眼）：穿越鏡是步行 3～5 的例外（審查逐鏡表 K3，照實寫）；門洞下視野 50°。
    // M2：主角或實體在橋上路徑 1.5 格內／眼前 3 格 → 不穿過，停在橋頭（門洞只准中線 ±0.5，§7.2-1，不能平移）。
    { id: 'K03', kind: '穿越', cont: true,
      moves: [{ len: 5, curve: 'T', keys: ['prev', G([122, 40], [122, 55], { th: 3, fov: 50 }), G([122, 48], [124, 62], { th: 2.5 })] }, { len: 1, curve: 'H', keys: [G([122, 48], [124, 62], { th: 2.5 })] }],
      focus: [{ at: 0, kind: 'rack', dir: 'far', a: [122, 40, 5.5], b: { ahead: 15 }, rackAt: 2, ms: 800, strength: 0.3, label: '匾額「建春門」→ 門後的村子（15 格以遠全清楚）', blur: '近：匾額與門洞', rule: 'R4、R5 視線轉移（R14：50° 強度 ≤0.3）' }],
      dodge: { moves: [{ len: 4, curve: 'H', keys: ['prev'] }], focus: [{ at: 0, kind: 'deep', rule: 'R1：停在橋頭看主角走過的門' }] } },
    // 承
    // 小修 1：俯仰 177（實拍 179.9）。
    { id: 'K04', kind: '居民', moves: [{ len: 3, curve: 'L', keys: [G([160, 63], [124, 46], { th: 5 }), G([160.8, 63.4], [124, 46], { th: 5 })] }],
      focus: [{ at: 0, kind: 'far', a: { ahead: 8 }, strength: 0.3, label: '轉角後的路與屋角（8 格以遠全清楚）', blur: '近：下緣的草葉', rule: 'R4：導覽員看的是轉過彎來的人，草葉當框（R14：≥20 格 ≤0.3）' }] },
    // 小修 2：起點 (143,69.5)；K6 的 1.5 s 減速併進這一鏡（兩鏡分開會在交界停一下再走），9 s 走 40 格＝平均 4.5、峰值 4.9 格/s。小修 1：俯仰 178。
    // M2：主角或實體在路徑 1.5 格內、或眼前 3 格的視線上 → 整條路往東南平移 1.9 格（審查 1.5～2；兩段路的垂直分量都 ≥1.8）。K6 以 'prev' 接，跟著平移。
    { id: 'K05', kind: '行人', dodge: [1, -1.6],
      moves: [{ len: 9, curve: 'T', keys: [G([143, 69.5], [160, 84], { th: 2.7 }), G([152, 80], [170, 100], { th: 2.7 }), G([166, 94], [181, 104], { th: 2.5 }), G([172, 97], [181, 104], { th: 2.4 })] }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R10：步行進村，兩旁都要清楚' }] },
    { id: 'K06', kind: '行人', cont: true, when: KAFRA_P,
      people: { moves: [{ len: 3.5, curve: 'H', keys: ['prev'] }],
        focus: [{ at: 0, kind: 'rack', dir: 'far', a: [181, 104, 1.2], b: [190, 109, 2.5], rackAt: 2, ms: 800, strength: 0.8, label: '卡普拉 → 身後的「酒」字牌', blur: '近：卡普拉', rule: 'R5 視線轉移：先找到她，再把視線交給第三塊字' }] },
      // 小修 6：0 人版縮到 3.5 s（K5 尾的 1.5 s 減速＋停 2 s）。
      empty: { moves: [{ len: 2, curve: 'H', keys: ['prev'] }], focus: [{ at: 0, kind: 'deep', rule: 'R1、R2：字牌前面沒有東西' }] } },
    { id: 'K07', kind: '居民', when: { at: [215, 127], r: 2 },
      people: { moves: [{ len: 4, curve: 'S', keys: [G([214, 131], [212, 108], { th: 3.2 }), G([214, 131], [209.6, 108.3], { th: 3.2 })] }],
        focus: [{ at: 0, kind: 'far', a: [212, 108, 1], strength: 0.3, label: '酒桌與白瓶（約 23 格）', blur: '近：右緣的碾米人', rule: 'R4：他只是框（R14：≥20 格 ≤0.3）' }] },
      empty: { moves: [{ len: 3.5, curve: 'S', keys: [G([214, 131], [212, 108], { th: 3.2 }), G([214, 131], [209.6, 108.3], { th: 3.2 })] }],
        focus: [{ at: 0, kind: 'deep', rule: 'R1、R2：沒有碾米人，前面沒有可糊的東西' }] } },
    // 小修 3：K7→K8 連續，視野 30°→15° 隨升起線性變；先在碾米人旁垂直升到離地 10（實拍 eh 6、10 沒有屋簷），再拉遠＋方位 20°，共 7.5 s（審查說這段最容易暈）。zoom 700（900 怕霧白）。
    { id: 'K08', kind: '高俯', cont: true, moves: [{ len: 7.5, curve: 'S', orbit: true, keys: ['prev', G([214, 131], [209.6, 108.3], { eh: 10, th: 3.2, fov: 24 }), { aim: [185, 115], pitch: 240, yaw: 149, zoom: 700, fov: 15 }] }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R9：升起看整圈茅草屋' }] },
    // 轉
    // M1：0 人版刪 K9（兩個小東西不連著出現；37.5～42.5 秒的 3 次切降成 2 次）。人數照精煉角算（K10 同一個判斷點）。
    { id: 'K09', kind: '中景', when: REFINE,
      people: { moves: [{ len: 3, curve: 'H', keys: [G([155, 110], [160, 113], { eh: 1.2, th: 0.7, fov: 22 })] }],
        focus: [{ at: 0, kind: 'near', a: [160, 113, 0.7], strength: 0.8, label: '席子上的酒葫蘆', blur: '遠：背後的茅草屋', rule: 'R3：只看誰剛放下的葫蘆' }] },
      empty: { drop: true } },
    // M1 有人版：視野 40°。審查建議的眼 (152,174)／(152,176.5) 試拍畫面正中都是柵欄柱（sample/stills1 K10p、stills2 K10_a），
    // 改眼 (150,175) 看 (140,173)：石牆、兩把掛斧、後面的屋子都乾淨（stills2 K10_d）；Antonio 站的那塊地在畫面內（規則表驗投影）；俯仰 178。
    // M2：眼前 3 格有人 → 眼往北 2 格（RE 版 Basta (148,174) 離眼約 2 格、在視線上；我們伺服器有沒有載入沒查）。
    // M1 0 人版：拍掛著的斧頭，視野 30°（22° 時斧頭被擠到右下角，stills1 K10e；30° 兩把斧頭在中央，stills2 K10_f）、3 s、近焦。「爐邊」「那一聲」改成畫面上有的：石牆下、等結果。精煉聲照審查不用。
    { id: 'K10', kind: '行人', when: REFINE,
      people: { dodge: [0, 2], moves: [{ len: 3.5, curve: 'S', keys: [G([150, 175], [140, 173], { th: 2.3, fov: 40 }), G([149.6, 175.1], [140, 173], { th: 2.3, fov: 40 })] }],
        focus: [{ at: 0, kind: 'far', a: [144, 173, 1.2], strength: 0.6, label: '鐵匠 Antonio 站的那塊地（約 8 格）', blur: '近：下緣近處的草地', rule: 'R4：要看的是石牆下等結果的空地（R14：40° 0.6～0.9）' }] },
      empty: { moves: [{ len: 3, curve: 'H', keys: [G([149, 177], [140, 174], { th: 2.3 })] }],
        focus: [{ at: 0, kind: 'near', a: [140.5, 174.2, 1.5], strength: 0.8, label: '石牆上掛著的斧頭', blur: '遠：斧頭後面的樹', rule: 'R3：人不在，斧頭還掛著' }] } },
    // 小修 5：最後 1 s 看點抬到匾額高度，「仁政殿」在畫面中央、黑門洞落到下三分之一。
    // M2：門洞只准中線（§7.2-1），有人擋就停在門外看穿過門洞的石道。
    { id: 'K11', kind: '穿越',
      moves: [{ len: 5, curve: 'L', keys: [G([156, 176], [156, 186], { th: 2.9 }), G([156, 184], [156, 215], { th: 3.2, fov: 50 }), G([156, 191], [156, 240], { th: 3.5 })] },
        { len: 1, curve: 'S', keys: [G([156, 191], [156, 240], { th: 3.5 }), G([156, 192], [156, 240], { th: 6.5 })] }],
      focus: [{ at: 0, kind: 'rack', dir: 'far', a: [156, 183, 3], b: [156, 240, 6.5], rackAt: 2, ms: 800, strength: 0.3, label: '門樓拱洞 →「仁政殿」匾額', blur: '近：拱洞', rule: 'R4、R5 視線轉移（R14：50° 強度 ≤0.3）' }],
      dodge: { moves: [{ len: 4, curve: 'S', keys: [G([156, 172], [156, 240], { th: 6.5 }), G([156, 173], [156, 240], { th: 6.5 })] }], focus: [{ at: 0, kind: 'deep', rule: 'R1：停在門外，不穿過擋路的人' }] } },
    { id: 'K12', kind: '居民', when: { at: [158, 246], r: 2 },
      people: { moves: [{ len: 4, curve: 'H', keys: [G([157, 243], [156, 200], { eh: 4, th: 2.5 })] }] },
      empty: { moves: [{ len: 3.5, curve: 'H', keys: [G([157, 243], [156, 200], { eh: 4, th: 2.5 })] }] },
      focus: [{ at: 0, kind: 'deep', rule: 'R1：路從腳下到門樓整條都是主體' }] },
    { id: 'K13', kind: '空拍', moves: [{ len: 6, curve: 'S', orbit: true, keys: [{ aim: [150, 250], pitch: 200, yaw: 0, zoom: 200, fov: 15 }, { aim: [137, 262], pitch: 205, yaw: 60, zoom: 520, fov: 15 }] }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R9：升起環繞看宮池、拱橋、武將像' }] },
    // 河床 0、水面約 3：眼用絕對高 4.2（水面上 1.2，§7.1）。
    { id: 'K14', kind: '仰角', moves: [{ len: 3.5, curve: 'L', keys: [{ eye: [70, 262], ez: 4.2, at: [86, 262], tz: 6, fov: 30 }, { eye: [72, 263], ez: 4.2, at: [92, 260], tz: 8, fov: 30 }] }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R10：貼水漂移，水、岩壁、宮牆、橋腹都清楚' }] },
    // 合
    // M3：停下時看點高度 4.2→5.5、往西 2 格（審查選項 b；選項 a 的 (215,301) 下半被樹葉蓋滿，stills2 K15_e2），匾額「中和門」三字完整在中央、
    // 樹枝不壓字、門板約兩成五寬（stills2 K15_e1）；視野 30°→22°。焦點從刻字石標 (216,302) 推到匾額。
    // 起點 (206,283)～(209,289) 眼睛在樹裡（stills2 K15_s1～s3），改從 (210,291) 走 8 格 3 s（峰值 3.6 格/s），停的時間加長。
    // M2：路徑或視線上有人 → 整條林道往東南平移（1.7 格）。
    { id: 'K15', kind: '行人', dodge: [1.5, -0.8],
      moves: [{ len: 3, curve: 'T', keys: [G([210, 291], [227, 330], { th: 3 }), G([214, 298], [227, 330], { th: 3 })] },
        { len: 1.2, curve: 'S', keys: [G([214, 298], [227, 330], { th: 3 }), G([214, 298], [226, 330], { th: 5.5, fov: 22 })] },
        { len: 3.3, curve: 'H', keys: [G([214, 298], [226, 330], { th: 5.5, fov: 22 })] }],
      focus: [{ at: 0, kind: 'far', a: [216, 302, 1], strength: 0.3, label: '刻字石標（以遠的中和門清楚）', blur: '近：上緣垂下的樹枝', rule: 'R4、R10：走路只糊擦過的樹枝（R14：≥20 格 ≤0.3）' },
        { at: 3, kind: 'rack', dir: 'far', a: [216, 302, 1], b: [226, 330, 5.5], rackAt: 3.8, ms: 800, strength: 0.3, label: '刻字石標 → 中和門匾額', blur: '近：石標', rule: 'R5 因果揭示：先讀去處，再看大家走出去的門' }] },
    // 小修 3：K16→K17 連續，視野 15° 在 K17 降回時變回 Legacy 平常值。zoom 450→700（1000 怕霧白）。
    { id: 'K16', kind: '空拍', moves: [{ len: 7, curve: 'T', orbit: true, keys: [{ aim: [160, 205], pitch: 205, yaw: 180, zoom: 450, fov: 15 }, { aim: [165, 150], pitch: 220, yaw: 180, zoom: 700, fov: 15 }] }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R9：回望森林、宮殿、村子、湖' }] },
    { id: 'K17', kind: '高俯', cont: true, home: true, moves: [{ len: 3, curve: 'S', orbit: true, keys: ['prev', 'home'] }],
      focus: [{ at: 0, kind: 'deep', rule: 'R1、R10：降回主角' }] },
  ],
});

export const TOURS = Object.freeze({ prontera: PRONTERA, payon: PAYON });
