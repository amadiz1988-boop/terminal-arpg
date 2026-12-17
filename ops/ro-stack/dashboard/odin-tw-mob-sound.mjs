// G8L-211 R3/R5 天翼怪受擊音效。原作（TalesWeaver）怪物被命中時只播通用命中音 game_hit_1..11（Config/audio/sfx.json:112-122；
// world_damage.gd:54-59、216-234；game_audio.gd:45-50）；d2a 裡的怪物音效記錄客戶端不播（d2a_parser.gd:74-76、117-123），所以不拿別的聲音冒充。
// 播放照 RO 原廠的路：音效掛在怪物 ACT 受擊動作的事件上（素材工具 ghost-island-rathena tools/tw-monsters/twconv.py finish_act），
// Legacy EntityRender.js:810-811 → EntitySound → SoundManager 播；同音 100 ms、同時 10 個的上限是 SoundManager.js:22-23 的。
// 本檔只負責「進場就備好」，不播任何聲音：
//  - 第一隻天翼怪進場（EntityManager.add）就把 11 個命中音交給 Client.loadFile，讀進 MemoryManager；第一次被打時
//    SoundManager.getBuffer → Client.loadFile 直接命中，不會在那時才下載。
//  - MemoryManager 30 秒沒用就釋放（MemoryManager.js:27、111-160；用到時 MemoryItem.data 會更新 lastTimeUsed）。
//    場上還有天翼怪時每 10 秒碰一次，讓它照原規則「還在用」；天翼怪都離開後就不碰，30 秒後照原規則釋放。
//  - 換圖時 SoundManager.stop() 會清掉所有 wav（SoundManager.js:205-222），下一張圖有天翼怪進場時再載入。
//  - 11 個檔所有天翼怪共用；沒有天翼怪的地圖什麼都不做。
export const TW_HIT_WAVS = Object.freeze(['tw_sfx_0140.wav', 'tw_sfx_0015.wav', 'tw_sfx_0016.wav', 'tw_sfx_0017.wav', 'tw_sfx_0018.wav', 'tw_sfx_0019.wav',
  'tw_sfx_0020.wav', 'tw_sfx_0144.wav', 'tw_sfx_0145.wav', 'tw_sfx_0146.wav', 'tw_sfx_0147.wav']);
export const TW_SOUND_TOUCH_MS = 10000; // MemoryManager 的清理間隔（_cleanUpInterval），小於 30 秒的保留時間

// EntityManager.add 包一層（同 odin-tw-damage.mjs installTwDamage）；frame(tick) 由舞台每格呼叫。each(cb)：場上每個 entity。
export function installTwMobSound({ EntityManager, Client, each, isTw, touchMs = TW_SOUND_TOUCH_MS }) {
  let due = false, last = -Infinity;
  const stats = { loads: 0 };
  const entityAdd = EntityManager.add;
  EntityManager.add = function (entity, ...rest) {
    if (isTw(entity)) due = true;
    return entityAdd.call(this, entity, ...rest);
  };
  const anyTw = () => { let found = false; each(entity => { if (!found && isTw(entity)) found = true; }); return found; };
  return {
    frame(tick) {
      if (!due && tick - last < touchMs) return;
      last = tick;
      if (!due && !anyTw()) return;
      due = false;
      stats.loads++;
      for (const name of TW_HIT_WAVS) Client.loadFile(`data/wav/${name}`);
    },
    stats: () => ({ ...stats }),
    uninstall() { EntityManager.add = entityAdd; },
  };
}
