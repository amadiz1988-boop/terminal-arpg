// 測試頁用的小算式：直接用互動模組自己的那一份，算法才不會兩邊不同
export { facingUp, lampAt, mix, skyDir, unitOf } from '../../ops/ro-stack/dashboard/odin-sky-touch.mjs';
import { unit } from '../../ops/ro-stack/dashboard/odin-sky-touch.mjs';
export const hashless = (...p) => unit('lab', ...p); // 0～1，每次開頁都一樣
