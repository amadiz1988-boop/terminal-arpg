# 鬼島傳說｜氣象災害真實參考與業界呈現研究

> 目的：給後續開發者的實作素材庫。每個現象都有真實紀錄來源（NASA／NOAA／USGS／國家地理等專業單位）、真實樣貌細節、業界成熟呈現方式、套用到本專案（WebGL2、roBrowser、手機平衡器）的做法與效能評估。不是幻想清單；做不到或太貴的會明說。
>
> 授權提醒：NASA、NOAA、USGS 的影像多為 public domain，可公開使用，但仍須保留出處標示；個別影像若標示第三方攝影者則不一定。國家地理的圖文僅供參考觀摩，不可直接取用素材。開發者取用任何影像前，逐張確認該頁的授權標示。

## 0. 通用技術基底（先讀這節）

所有現象共用同一套省效能原則，業界成熟做法高度一致：

1. **離線烘焙、執行期查表**：雲端 GPU 先算好高度／法線／泡沫／噪聲體積／遮罩，壓成 ASTC 貼圖包；手機只捲動、混合、查表。延續本專案已驗證的貼圖清洗＋光影烘焙產線。
2. **GPU instancing 粒子**：雨、雪、沙、灰、螢火蟲、碎屑全部一筆 draw call，位置在 vertex shader 用時間＋噪聲算，CPU 不逐顆更新。
3. **低解析度體積＋時間累積**：霧、雲、沙牆這種「一團東西」用 1/4～1/2 解析度渲染再放大，藍噪聲抖動藏顆粒，跨幀累積去噪。Horizon Zero Dawn 的雲就是 2ms、20MB、8～16 步 raymarch＋時間重用做到 60fps（SIGGRAPH 2015）。
4. **軟粒子**：粒子讀深度，碰到地面建築自然淡出，避免穿幫硬邊。
5. **一次一個主特效**：颱風浪開時關景深與細玻璃；平衡器五級照舊，降級先收粒子數與體積解析度。
6. **效能預算**：iPhone 14 Pro／16e 狩獵沉浸，單一災害新增 ≤2ms、draw call ≤5、貼圖 ≤16MB（ASTC 後）。進 phone-lab 量過才上線。

參考：
- Horizon 雲 SIGGRAPH 2015 簡報（2ms／20MB／時間重用）：https://advances.realtimerendering.com/s2015/The Real-time Volumetric Cloudscapes of Horizon - Zero Dawn - ARTR.pdf
- 體積霧 froxel 業界做法整理（Wronski 2014、Last of Us Part II SIGGRAPH 2020）：https://dl.acm.org/doi/fullHtml/10.1145/3388767.3407393
- 海洋 Gerstner／FFT／Jacobian 泡沫原理：https://breakender.com/post/ocean-waves-gerstner-and-fft

---

## 1. 夜光海（生物發光）

**真實樣貌**：兩種。一種是夜光藻（Noctiluca scintillans）「藍眼淚」：水被擾動才發藍光，浪頭、船尾、腳踩處亮起，靜止水面不亮。另一種是「乳海」（milky sea）：整片海面均勻持續發白光，延伸到地平線，衛星都看得到，2019 年爪哇外海事件達 10 萬平方公里。遊戲做第一種比較有互動感，第二種適合奇觀夜。

**細節**：光是藍色（約 470nm），不是綠色；亮度跟擾動強度成正比；浪花邊緣最亮；月光太強時看不見，要配無月夜。

**來源**：
- NASA 追蹤藍眼淚藻華：https://science.nasa.gov/earth/earth-observatory/tracking-blue-tear-blooms-145687
- NASA 衛星獵乳海：https://science.nasa.gov/earth/earth-observatory/hunting-milky-seas-by-satellite-149017
- NASA 波多黎各生物發光灣：https://science.nasa.gov/earth/earth-observatory/reefs-of-la-parguera-152883

**業界呈現／本專案做法**：海面 shader 加一層發光項：亮度 = 泡沫遮罩（Jacobian）× 擾動噪聲 × 夜晚係數。浪頭本來就有泡沫遮罩，直接複用，幾乎零新增成本。角色／怪物走過水邊的擾動可用現有 touch 系統的漣漪位置加亮。**可行性：高，成本極低。**

## 2. 海霧／港口濃霧

**真實樣貌**：霧不是均勻白牆，是成團流動的；從海上往陸地「蛇行」灌進海峽，碰到山體產生波紋結構；霧頂是平的，山頭和燈塔頂會露出來；霧裡光源有光暈，燈塔光束可見。

**細節**：霧層高度有明確上限（逆溫層）；邊緣是捲動的（Kelvin-Helmholtz 不穩定）；清晨最濃，太陽出來後從上往下消散。

**來源**：
- NASA／NOAA GOES 衛星看霧灌進胡安德富卡海峽（有動畫）：https://science.nasa.gov/earth/earth-observatory/fog-fills-the-strait-of-juan-de-fuca-90356

**業界呈現／本專案做法**：不要全螢幕均勻霧。做法：高度霧（霧密度隨高度指數衰減）＋ 2D 噪聲貼圖捲動調製密度＋低解析度體積層。燈塔光束用錐形 mesh 加法混合。現有 gfx 已有霧與玻璃，新增的是噪聲調製與高度上限。**可行性：高。**

## 3. 颱風浪／瘋狗浪

**真實樣貌**：瘋狗浪（rogue wave）定義是超過周圍浪高兩倍、來向常跟主風向不同、前面有異常深的波谷，像一面水牆。1995 年北海 Draupner 平台實測 25.6 米浪，周圍浪高約 12 米。颱風浪則是整體浪高加大、浪頭白沫密布、風吹浪花橫飛（spindrift）。

**細節**：浪不是正弦波：波峰尖、波谷平（Gerstner 圓周運動）；泡沫出現在波峰被擠壓處（Jacobian 低處），不是隨機；浪花被風吹成條紋狀。

**來源**：
- NOAA 瘋狗浪科學：https://oceanservice.noaa.gov/facts/roguewaves.html
- NOAA 波浪總論：https://www.noaa.gov/jetstream/ocean/waves

**業界呈現／本專案做法**：業界兩條路：Gerstner 波（4～6 個波疊加，vertex shader 幾行 sin/cos）或 FFT 海洋（頻譜＋每幀 FFT，桌面級成本）。**本專案用 Gerstner＋離線烘焙法線／泡沫**，FFT 留在雲端烘焙時算，不在手機即時跑。瘋狗浪 = 一個額外的大振幅 Gerstner 波包，排程觸發、來向偏離主浪向，前面挖深波谷。現有 sea shader 已有基礎。**可行性：高。**

## 4. 水龍捲／龍捲風／塵捲風

**真實樣貌**：水龍捲平均直徑約 50 米、風速約 80 km/h、壽命 5～10 分鐘；形成五階段：水面暗斑→螺旋紋→噴霧環（cascade）→成熟漏斗→消散。漏斗是中空的，底部有噴霧環。陸地龍捲風消散期變成細長繩狀（rope stage）扭曲。塵捲風在晴天熱地面出現，沒有雲。

**來源**：
- 國家地理水龍捲（五階段、尺寸數據；僅參考）：https://education.nationalgeographic.org/resource/waterspout/
- NOAA 天氣現象分類（龍捲／水龍捲／沙暴定義）：https://www.noaa.gov/jetstream/synoptic/types-of-weather-phenomena

**業界呈現／本專案做法**：業界標準是**漏斗 mesh＋UV 捲動 shader＋底部粒子**，不是 raymarch（raymarch 版業界明說是為美觀非效能）。漏斗用錐形 mesh，噪聲貼圖沿圓周與高度捲動，軟邊深度淡出；底部噴霧／塵土用 instancing 粒子繞圈；碎屑少量繞行粒子。WebGL2 可行，成本低。**可行性：高。**

參考：Unity Tornado Shader（mesh＋shader 混合、WebGL2）：https://assetstore.unity.com/packages/vfx/shaders/tornado-shader-319196?aid=1100lJ2z

## 5. 沙塵暴（haboob）

**真實樣貌**：不是整片黃霧，是**一面推進的牆**：2011 年鳳凰城 haboob 近 100 英里寬、約 1 英里高，能見度降到近零，牆頭捲動如波浪，牆後是均勻塵霧，太陽變暗紅圓盤。顏色灰米色到橙色，依土壤而定。

**來源**：
- NASA 鳳凰城沙塵暴衛星圖：https://science.nasa.gov/earth/earth-observatory/dust-storm-in-phoenix-51285/
- NASA Terra 追蹤塵埃：https://terra.nasa.gov/citizen-science/air-quality/part-ii-track-pollution-from-space

**業界呈現／本專案做法**：推進牆 = 大型 billboard／弧面 mesh＋噪聲 shader（牆頭捲動、底部最濃）＋全域霧色與曝光隨牆接近而變＋近處沙粒 instancing。牆是單一 mesh，成本極低；重點在顏色與光線變化。**可行性：高。**

## 6. 火山灰

**真實樣貌**：灰柱是深灰色，蒸氣柱是白色，兩者分明；灰落下像灰色的雪，地面積灰；天空變暗、太陽變紅；灰雲邊緣捲動如花椰菜（對流柱）。

**來源**：
- USGS Kīlauea 灰柱與熔岩噴泉（public domain）：https://www.USGS.gov/media/images/lava-fountains-and-ash-plume-kilaueas-southwest-rift-zone-fissure-eruption-june-3
- USGS Parícutin 灰柱（public domain）：https://www.usgs.gov/media/images/ash-plume-paracutin-volcano-mexico-sometime-during-1946-1948
- NASA Cleveland 火山灰柱衛星圖：https://science.nasa.gov/earth/earth-observatory/ash-plume-from-the-cleveland-volcano-1205

**業界呈現／本專案做法**：灰柱用 billboard 粒子串（上升＋擴散＋風偏），落灰用 instancing 粒子（比雪慢、帶橫移），全域曝光降低＋太陽變紅。**可行性：高。**

## 7. 極光／流星雨／日蝕／血月

**真實樣貌**：極光是簾幕狀光帶，下緣銳利、上緣消散，綠色為主、頂端偶有紅紫，整體緩慢波動，偶爾快速跳動。流星是短暫光痕，頭亮尾淡，偶有火流星爆閃。日蝕全食時天空變暮色、星星出現、日冕是白色放射狀。血月是暗紅色，不是鮮紅。

**來源**：
- NASA 極光衛星拼圖：https://svs.gsfc.nasa.gov/31374/
- NASA 英仙座流星雨（public domain）：https://commons.wikimedia.org/wiki/File:Perseid_Meteor_Shower_(NHQ202108110001).jpg

**業界呈現／本專案做法**：極光 = 天空 shader 裡的簾幕函數（噪聲條紋＋垂直漸層），一筆全螢幕或天空穹頂，成本低。流星 = instancing 線段粒子，隨機出生。日蝕／血月 = 全域光照參數動畫（太陽遮蔽比例、曝光、色溫），幾乎零成本。**可行性：高。**

## 8. 彩虹／雙彩虹

**真實樣貌**：主虹紅外紫內，約 42 度角；副虹在外側、顏色相反、較淡，約 50 度；兩虹之間天空較暗（Alexander 暗帶）；彩虹中心在太陽正對面，太陽越低虹越高；虹內側天空較亮。

**來源**：
- NOAA／NWS 彩虹形成：https://www.weather.gov/fgz/Rainbow

**業界呈現／本專案做法**：天空 shader 解析計算：以反太陽點為中心，角度 40.6～42.4 度畫主虹光譜、50～53.6 度畫副虹（顏色反轉、亮度低），兩者之間壓暗。純數學，零貼圖、零粒子。**可行性：極高，成本近乎零。**

## 9. 其他現象速查

| 現象 | 真實關鍵細節 | 呈現方式 | 成本 |
|---|---|---|---|
| 雷暴閃電 | 先閃光照亮雲與地面，雷聲延遲；閃電有分支 | 折線 mesh＋全域曝光閃爍＋雲內光 | 低 |
| 暴雪 | 雪橫飛、能見度低、地面積雪被風吹成條紋 | instancing 粒子＋霧色 | 低 |
| 鑽石塵 | 晴空冰晶閃爍，太陽附近最亮 | 微小亮點粒子＋閃爍 | 極低 |
| 螢火蟲 | 閃爍有節奏、綠黃色、低空漂移 | instancing 亮點＋正弦閃爍 | 極低 |
| 海市蜃樓 | 倒影在下方、邊緣抖動、只在遠處 | 遠景複製＋折射扭曲 shader | 中 |
| 熱浪扭曲 | 地面上方空氣抖動 | 螢幕空間扭曲（局部） | 低 |
| 冰雹 | 白色顆粒彈跳、地面積白 | instancing 粒子＋彈跳 | 低 |
| 櫻吹雪／落葉 | 花瓣旋轉飄落、陣風成團 | instancing 面片＋旋轉 | 低 |

## 10. 不建議做的（效能或可行性不符）

- **手機即時 FFT 海洋**：桌面級成本，改離線烘焙。
- **全解析度 raymarch 雲／霧／龍捲**：業界都用低解析度＋時間累積或 mesh 假裝。
- **真流體模擬**（SPH／Navier-Stokes 即時）：手機 WebGL 不現實；用噪聲＋流向圖假裝。
- **全場景真反射**：只做海面與濕地面螢幕空間反射。

## 11. 建議實作順序（依成本效益）

1. 彩虹、日蝕／血月、極光、流星雨（天空 shader，近乎零成本，先有奇觀）
2. 夜光海（複用泡沫遮罩）
3. 沙塵暴牆、火山灰（單 mesh＋粒子）
4. 水龍捲／龍捲風（漏斗 mesh＋粒子）
5. 颱風浪／瘋狗浪（Gerstner 波包）
6. 海霧體積層（低解析度＋時間累積，最後做）
