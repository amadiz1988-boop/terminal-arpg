// G8L-211 金色波利的聲音：全部是 RO 客戶端原音效，素材樹已經有的檔、沒有新增。連打時音高一路往上（speed），代幣一枚一枚落進上方也是。
// 三組給使用者挑；定案後把沒選的那兩組整段刪掉、DEFAULT 改掉就好。
// 每一列：[檔案（data/wav 底下）, 從第幾秒, 取幾秒, 播放速度, 音量]。音量用 g211-gold-poring/bin/loud.py 量過（300 Hz～4 kHz，一拳＝普攻打中一聲）。
// 播放方法同 odin-glass-splat-stage.mjs createSplatSound（那支只認自己的表）。
const WAV = '/ro/client/rbl/data/wav/'; // 同 odin-rbl-stage.mjs ASSET_ROOT
const row = (...rows) => Object.freeze(rows.map(r => Object.freeze(r)));
export const GOLD_SOUNDS = Object.freeze({
  // 甲「果凍」：波利自己的聲音當主角，拳頭與小鈸墊底
  a: Object.freeze({
    show: row(['effect/drop_yellow.wav', 0.05, 0.75, 1.3, 0.35], ['poring_move.wav', 0, 0.1, 1.25, 0.9]),
    punch: row(['poring_damage.wav', 0, 0.26, 1.1, 0.77], ['_hit_fist3.wav', 0, 0.2, 1.05, 0.77]),
    slash: row(['_attack_sword.wav', 0.04, 0.2, 1.2, 0.45], ['effect/ef_hit5.wav', 0, 0.2, 1.1, 0.5], ['poring_damage.wav', 0, 0.2, 1.3, 0.35]),
    token: row(['effect/ef_coin2.wav', 0, 0.13, 1, 0.5]),
    glass: row(['effect/ef_coin2.wav', 0, 0.13, 0.78, 0.6]),
    pop: row(['poring_die.wav', 0.02, 0.45, 0.95, 0.6], ['effect/itempokjuk.wav', 0.25, 0.4, 1.05, 0.45]),
    split: row(['_hit_sword.wav', 0.03, 0.45, 1, 0.75], ['poring_die.wav', 0.02, 0.35, 1.15, 0.45]),
    total: row(['effect/p_success.wav', 0.03, 1.1, 1, 0.72]),
    jackpot: row(['effect/bs_refinesuccess.wav', 0.18, 2, 1, 0.8]),
    away: row(['poring_move.wav', 0, 0.1, 1.4, 0.8]),
  }),
  // 乙「打鐵」：真的在敲一塊金子，拳重、刀利，代幣是一把硬幣
  b: Object.freeze({
    show: row(['effect/metalic.wav', 0.5, 0.7, 1.35, 0.4], ['poring_move.wav', 0, 0.1, 1.25, 0.9]),
    punch: row(['_hit_fist1.wav', 0.02, 0.22, 1, 0.9], ['effect/ef_hit3.wav', 0, 0.16, 1.25, 0.4]),
    slash: row(['_hit_sword.wav', 0.03, 0.32, 1.1, 1], ['effect/metalic.wav', 0.55, 0.3, 1.3, 0.38]),
    token: row(['effect/rog_steal coin.wav', 0, 0.16, 1.05, 0.68]),
    glass: row(['effect/ef_coin2.wav', 0, 0.13, 0.78, 0.6]),
    pop: row(['effect/ef_hit4.wav', 0.02, 0.3, 0.9, 0.55], ['effect/rog_steal coin.wav', 0, 1.3, 1, 0.38]),
    split: row(['_hit_sword.wav', 0.03, 0.5, 0.92, 1], ['effect/rog_steal coin.wav', 0, 1.3, 1.05, 0.5]),
    total: row(['effect/p_success.wav', 0.03, 1.1, 1, 0.72]),
    jackpot: row(['levelup.wav', 0.04, 1.85, 1, 0.8]),
    away: row(['poring_move.wav', 0, 0.1, 1.4, 0.8]),
  }),
  // 丙「鈴鐺」：最輕快，刀光和代幣都是清脆的亮音
  c: Object.freeze({
    show: row(['effect/drop_yellow.wav', 0.05, 1.1, 1.1, 0.4], ['monster_poring.wav', 0.01, 0.3, 1.2, 0.5]),
    punch: row(['poring_attack.wav', 0, 0.2, 1.15, 0.8], ['_hit_fist4.wav', 0.02, 0.16, 1.15, 0.92]),
    slash: row(['attack_sword.wav', 0.04, 0.16, 1.25, 0.9], ['effect/drop_yellow.wav', 0.05, 0.35, 1.5, 0.4]),
    token: row(['effect/drop_yellow.wav', 0.05, 0.24, 1, 0.75]),
    glass: row(['effect/ef_coin2.wav', 0, 0.13, 0.78, 0.6]),
    pop: row(['effect/itempokjuk.wav', 0.05, 0.6, 1, 0.68], ['poring_die.wav', 0.02, 0.35, 1.2, 0.45]),
    split: row(['attack_sword.wav', 0.04, 0.2, 0.95, 1], ['effect/itempokjuk.wav', 0.05, 0.6, 1.15, 0.7]),
    total: row(['effect/p_success.wav', 0.03, 1.1, 1, 0.72]),
    jackpot: row(['effect/bs_refinesuccess.wav', 0.18, 2, 1, 0.8]),
    away: row(['poring_move.wav', 0, 0.1, 1.4, 0.8]),
  }),
});
export const DEFAULT = 'a';
export const GOLD_FILES = Object.freeze([...new Set(Object.values(GOLD_SOUNDS).flatMap(set => Object.values(set).flat().map(([file]) => file)))]); // 素材樹的產生器照這份收（scripts/generate-odin-rbl-assets.mjs）

// context()：頁面已解鎖的 AudioContext；volume()：遊戲音效音量（關掉＝0）；onPlay：每一聲都說一次（樣片配音用）
export function createGoldSound({ context, volume, set = DEFAULT, get = url => fetch(url).then(r => { if (!r.ok) throw new Error(`${r.status} ${url}`); return r.arrayBuffer(); }), now = () => performance.now(), onPlay = () => {} }) {
  const clips = new Map(), table = GOLD_SOUNDS[set];
  const load = file => {
    if (!clips.has(file)) clips.set(file, get(WAV + file.split('/').map(encodeURIComponent).join('/')).then(b => context().decodeAudioData(b)).catch(error => { console.warn('[gold] sound', file, error); return null; }));
    return clips.get(file);
  };
  return {
    load: () => (context?.() && volume() > 0 ? Promise.all(Object.values(table).flat().map(([file]) => load(file))) : Promise.resolve()), // 全部解開才算好
    unload() { clips.clear(); }, // 正在響的不受影響
    // 太晚才載到（120 毫秒）寧可不響。speed：音高（連打往上走）；k：音量
    play(kind, speed = 1, k = 1) {
      const c = context?.(), v = Math.min(1, volume()) * k, asked = now(); onPlay(kind, speed, k); if (!c || c.state !== 'running' || !(v > 0)) return;
      for (const [file, from, take, rate, gain] of table[kind]) void load(file).then(buffer => {
        if (!buffer || c.state !== 'running' || now() - asked > 120) return;
        const s = c.createBufferSource(), g = c.createGain(), t = c.currentTime, len = take / (rate * speed), top = gain * v; s.buffer = buffer; s.playbackRate.value = rate * speed;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(top, t + 0.004); g.gain.setValueAtTime(top, t + Math.max(0.004, len - 0.034)); g.gain.linearRampToValueAtTime(0, t + len);
        s.connect(g).connect(c.destination); s.onended = () => g.disconnect(); s.start(t, from, take);
      });
    },
  };
}
