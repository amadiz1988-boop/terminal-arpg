// G8L-211 進場不卡（12/25）：舞台開機要用的大支著色器，開機前先一起送去編（驅動程式的背景執行緒，頁面不等），全好了才開機（odin-rbl-stage.mjs prepareStage）。
// 以前一支一支建好就問「編好沒」，全新的瀏覽器（Windows）整頁卡 7～8 秒，進場請求跟著逾時。最大的那支（雨雪沙碰到人）自己在背景編，不等它（odin-gfx-touch.mjs buildLater）。
// 加了新的大支著色器：放進這張表，或照 buildLater。沒放：test-g211-entry-stall.mjs 會紅。
import { LAY_FS, LAY_VS, MASK_FS, MASK_VS } from './odin-actor-shadow.mjs';
import { BLUR_FS, EMIT_FS, EMIT_LATE_FS, PARTICLE_FS, PARTICLE_VS, QUAD_VS, SHADOW_FS, SHADOW_VS, SPILL_FS } from './odin-gfx-glsl.mjs';
import { PRINT_FS, PRINT_VS } from './odin-gfx-prints.mjs';
import { RAIN_FS, RAIN_VS } from './odin-gfx-rain.mjs';
import { THUNDER_FS, THUNDER_VS } from './odin-gfx-thunder.mjs';
import { FIREWORK_FS, FIREWORK_VS, FLAKE_FS, FLAKE_VS } from './odin-gfx-weather.mjs';
import { COMP_FS, COMP_VS, DIRT_FS, GLASS_VS, LAYER_FS, LITE_FS, MOTE_FS } from './odin-glass-glsl.mjs';
import { BEAD_FS, BEAD_VS, DROP_FS, DROP_VS, GLOW_FS, HAZE_FS, SHADE_FS, SHADE_VS, SMALL_FS } from './odin-glass-water-gl.mjs';

export const EARLY = Object.freeze([
  [MASK_VS, MASK_FS], [LAY_VS, LAY_FS], [SHADOW_VS, SHADOW_FS], [PARTICLE_VS, PARTICLE_FS], ...[EMIT_FS, EMIT_LATE_FS, BLUR_FS, SPILL_FS].map(fs => [QUAD_VS, fs]),
  [RAIN_VS, RAIN_FS], [FLAKE_VS, FLAKE_FS], [FIREWORK_VS, FIREWORK_FS], [THUNDER_VS, THUNDER_FS], [PRINT_VS, PRINT_FS],
  [COMP_VS, COMP_FS], [COMP_VS, MOTE_FS], ...[DIRT_FS, LAYER_FS, LITE_FS.wet, LITE_FS.dry, LITE_FS.all, SMALL_FS, GLOW_FS, HAZE_FS].map(fs => [GLASS_VS, fs]),
  [BEAD_VS, BEAD_FS], [DROP_VS, DROP_FS], [SHADE_VS, SHADE_FS],
]);
