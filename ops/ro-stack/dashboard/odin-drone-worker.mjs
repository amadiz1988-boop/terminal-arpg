// G8L-211 城鎮空拍機第 1 包（g211-drone-cam PLAN §2.1、§2.2）：碰撞柱高圖在 Worker 裡建（主城估 100～400 ms／4× 降速，不放主執行緒；零卡頓鐵律）。
// 原廠對照：Legacy 的地圖也在 Worker 裡解析與合併頂點（Core/Thread.js:109 → Loaders/MapLoader.js:473-604），主執行緒只收結果；這裡照同一條路。
// 收 { id, buffer（合併頂點複本）, W, H, ground（每格地面高） }，回 { id, topR, topMax, cover, ms }（陣列轉移回去，不複製；cover 給抬頭看天空的鏡頭臂）。
import { buildTop, coverOf, dilate, topMaxOf, DRONE } from './odin-drone.mjs';

globalThis.onmessage = event => {
  const { id, buffer, W, H, ground } = event.data ?? {};
  try {
    const t0 = performance.now(), top = buildTop(buffer, W, H, ground), topMax = topMaxOf(top), topR = dilate(top, W * DRONE.per, H * DRONE.per), cover = coverOf(buffer, W, H, ground);
    globalThis.postMessage({ id, topR, topMax, cover, ms: Math.round(performance.now() - t0) }, [topR.buffer, cover.cap.buffer, cover.gap.buffer]);
  } catch (error) { globalThis.postMessage({ id, error: String(error?.message ?? error) }); }
};
