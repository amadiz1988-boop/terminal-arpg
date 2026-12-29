// G8L-211 鬼島航空、鬼島海運的總開關：頁面、伺服器、地圖背景載入（打包檔）讀同一個。改了要重新產生打包檔。
export const FLIGHTS_ON = true; // 四座空港與甲板用我們自己的船（原廠畫死的那艘不載）。給不給搭看伺服器設定：{"ships": true} 全開；{"ships": "try"} 只有網址帶 ?ships=1 的看得到
export const BUMPS_ON = false; // 亂流、湧浪與那時候的廣播：使用者 12/30 擱置。平常微微的搖、起降那一下照舊
export const shipsSetting = v => (v === true || v === 'try' ? { ships: v } : {}); // 設定檔與狀態推送只認這兩個值，其他都當沒開
