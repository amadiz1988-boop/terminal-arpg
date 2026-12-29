// G8L-211 水（海面、海底洞窟）掛進畫面增強（odin-gfx.mjs）的共用接點。一張圖最多一種水；都沒裝＝null，接點全部不做事，著色器與每格的呼叫和以前一樣。
// 每一種水是一個物件，除了 kind、covers 都可以不寫：
//   kind 名字、covers(地圖) 這張圖歸不歸它
//   ahead(地圖) 目的地剛確定：先抓素材；enter(地圖, 原廠地面檔) 進圖，編著色器之前；leave() 離圖：全部放掉；lost() WebGL 環境換了新的：每一種都叫（人物的著色器整頁共用，陸地上也要還原）
//   shaders(種類, 頂點, 片段) → [頂點, 片段]；compiled(程式, 種類) 編好：取樣格要在這裡就指好（不同種貼圖都停在第 0 格的話整片不畫）
//     種類：ground、models、anim 只問這張圖的那一種水（別的圖用原本那份）；sprite、null（特效、影子、雨…）整頁共用一份，每一種都問，要自己用參數關掉
//   step({ modelView, projection, fog, env, state, level, t, wind, programs }) 每格畫地面之前；lamps(選項) → 選項 改點光源（odin-gfx.mjs pickLights 的參數）；keeps(燈) 有光影包時地面照樣即時算這一盞（沒烘進去的）
//   busy() 素材還沒到齊（畫面先不揭露）；scene 清單外的圖用的場景清單；diagnostics()
export let ownSky = false; export const takeSky = on => { ownSky = on; }; // 水裡自己畫天空：星雲、照片天空不用先畫一次（odin-cinema-stage.mjs）
const OWN = new Set(['ground', 'models', 'anim']);
export function createWaters(list) {
  const all = list.filter(Boolean); if (!all.length) return null;
  let now = null; const find = name => all.find(w => w.covers(name)) ?? null, asked = kind => (OWN.has(kind) ? (now ? [now] : []) : all);
  const leave = () => { const w = now; now = null; w?.leave?.(); };
  return {
    get now() { return now; }, get kind() { return now?.kind ?? ''; }, leave,
    ahead(name) { find(name)?.ahead?.(name); },
    enter(name, ground) { leave(); now = find(name); now?.enter?.(name, ground); },
    shaders(kind, v, f) { for (const w of asked(kind)) [v, f] = w.shaders?.(kind, v, f) ?? [v, f]; return [v, f]; },
    lost() { for (const w of all) w.lost?.(); },
    compiled(p, kind) { for (const w of asked(kind)) w.compiled?.(p, kind); },
  };
}
