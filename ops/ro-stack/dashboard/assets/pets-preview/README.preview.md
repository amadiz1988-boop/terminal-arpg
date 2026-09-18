# Pet Companion 動畫資產 Preview

本目錄只保存小火龍、傑尼龜與皮卡丘的獨立 Preview 資產，沒有接入 Dashboard renderer 或既有 Pet Companion 狀態機。

## 共用規格

- 96×96 logical cell
- 8 directions × 8 frames
- 768×768 lossless WebP
- authored：front、front-left、left、back-left、back
- mirrored：back-right、right、front-right
- idle：8f × 75ms
- walk：8f × 50ms
- happy：8f × 63ms
- shared 32-color palette per species
- true alpha，無 baked shadow、文字或 UI

## 驗收結果

三隻角色的 idle、walk、happy 均通過尺寸、Alpha、切格、方向、pivot 與非空幀檢查。`cross-character-72px.preview.png` 使用三隻正面 idle 第一幀，以相同 72px nearest-neighbor 顯示，供視覺重量核准。

目前動畫由單張靜態 turnaround 以克制的整體重心移動重構。正式接入前仍需人工檢視 walk 的肢體步態、右向鏡像造成的非對稱特徵反轉，並在妙蛙種子工作線完成後進行 runtime QA。
