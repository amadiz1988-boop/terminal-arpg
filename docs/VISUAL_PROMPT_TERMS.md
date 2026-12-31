# 很有學習價值的指示詞（2026-12-31 用戶提供記錄）

你需要的 prompt（英文是改善的 prompt）

## 畫面問題 → 改善關鍵詞
- 植被過度鮮綠 → Albedo Calibration
- 石頭像塑膠 → Roughness Variation
- 地面貼圖重複 → Stochastic Texture Sampling
- 草與地面有分離感 → Terrain Blending
- 樹葉看起來很厚 → Foliage Translucency
- 陰影死黑 → Indirect Lighting
- 遠景過於清晰 → Atmospheric Scattering
- 物件像浮在地面 → Contact Shadows、AO
- 畫面過度油亮 → Specular Control
- 整體有遊戲感 → Filmic Tonemapping

## 技術組合
Unity URP + PBR + Baked GI + HLOD + GPU Instancing + Asynchronous World Streaming + Impostors + FSR + Atmospheric Perspective

- Atmospheric Perspective（大氣透視）
- Height Fog（高度霧）
- Aerial Perspective（空氣遠近效果）
- Color Grading（電影級調色）
- PBR Material Workflow（物理材質）
- Photogrammetry（攝影測量建模）
- Decal Projection（局部污漬、裂痕投射）

## 大世界串流／效能
- Chunk-Based Streaming — 地圖分區載入
- Additive Scene Loading — 動態疊加場景
- Asynchronous Loading — 非同步載入資源
- Floating Origin — 解決大世界浮點精度問題
- Object Pooling — 重複利用物件
- Distance-Based Activation — 根據距離啟停物件
- Spatial Partitioning — 空間分割管理物件
- Quadtree — 四叉樹管理地形與物件
