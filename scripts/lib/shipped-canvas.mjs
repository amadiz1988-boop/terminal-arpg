// 出貨的遊戲畫布設定：直接從 odin-rbl-context.mjs（手機）與 Legacy Utils/WebGL.js（電腦：contextOptions 回 undefined 時用的預設）讀出來，測試不要另寫一份。
// 12/29 的教訓：測試畫布寫死 antialias: false、帶 alpha，和出貨的不一樣，兩個錯都沒抓到。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = f => readFileSync(new URL(`../../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8');
const take = (file, re) => { const m = re.exec(read(file)); assert.ok(m, `${file} 改寫過，這裡讀不到畫布設定`); return new Function(`return ${m[1]}`)(); }; // 整支模組一載入就要瀏覽器，只取那一段原文
export const contextOptions = take('odin-rbl-context.mjs', /contextOptions = (\(dpr[\s\S]*?undefined\));/);
const VENDOR = take('vendor/rbl/Utils/WebGL.js', /parameters = (\{[\s\S]*?\});/);
export const shippedCanvas = (dpr, deep = true) => contextOptions(dpr, deep) ?? { ...VENDOR }; // deep：沒選過畫法時兩種裝置都是直接疊（odin-glass.mjs planChoice、laid）
