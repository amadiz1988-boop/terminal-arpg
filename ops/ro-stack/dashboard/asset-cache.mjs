// G8L-211 asset-cache（使用者 12/08）：頁面這邊的遊戲快取。註冊 asset-sw.js（素材存本機、版本相同不再問伺服器）、要求瀏覽器不要自動清
// （navigator.storage.persist）、設定「介面／主題」裡的「清除遊戲快取」（顯示目前占用）。開場預載用 cachedAsset 跳過已在本機的檔。
// 借鏡：roBrowserLegacy 的本機存放由玩家選擇與清除（src/Core/FileSystem.js:395 cleanup、:437 init(files, save, quota)）。
export const ASSET_CACHES = ['g8-assets-1', 'g8-asset-versions-1'];

// 這個網址的素材已經在本機（asset-sw.js 存的，key 是不含查詢字串的路徑）。
export async function cachedAsset(url, storage = globalThis.caches) {
  try {
    if (!storage) return false;
    const cache = await storage.open(ASSET_CACHES[0]);
    return Boolean(await cache.match(new URL(url, globalThis.location?.href ?? 'http://localhost/').pathname));
  } catch { return false; }
}

// G8L-211 讀取優化 ③（C）：把這次要載的網址交給 SW，讓它先併發取用得到的版本片（asset-sw.js warm）。沒有 SW 或失敗：什麼都不做。
export function warmVersions(urls, navigator = globalThis.navigator, base = globalThis.location?.href ?? 'http://localhost/') {
  const paths = [...new Set(urls.map(url => { try { return new URL(url, base).pathname; } catch { return null; } }).filter(Boolean))];
  if (!paths.length || !navigator?.serviceWorker?.ready) return Promise.resolve(false);
  return navigator.serviceWorker.ready.then(registration => { registration.active?.postMessage({ type: 'warm-versions', paths }); return Boolean(registration.active); }).catch(() => false);
}

// 目前占用（MB，一位小數；量不到回 null）。
export async function assetCacheUsageMb(storage = globalThis.navigator?.storage) {
  try { const { usage } = await storage.estimate(); return Number.isFinite(usage) ? Math.round(usage / 1048576 * 10) / 10 : null; } catch { return null; }
}

export async function clearAssetCache(storage = globalThis.caches) {
  if (!storage) return;
  await Promise.all(ASSET_CACHES.map(name => storage.delete(name)));
}

export function registerAssetCache(navigator = globalThis.navigator) {
  if (!navigator?.serviceWorker) return null;
  void navigator.storage?.persist?.().catch(() => false);
  return navigator.serviceWorker.register('/asset-sw.js').catch(error => { console.warn('asset cache unavailable', error); return null; });
}

// 設定頁：顯示占用、按鈕清除。打開「介面／主題」時才量（不在背景計時）。
function mountSettings(document) {
  const status = document.getElementById('assetCacheStatus'), button = document.getElementById('assetCacheClear');
  if (!status || !button) return;
  const show = async () => { const mb = await assetCacheUsageMb(); status.textContent = mb === null ? '目前占用：無法量測' : `目前占用：${mb} MB`; };
  document.querySelector('[data-subtab="interface"]')?.addEventListener('click', () => void show());
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await clearAssetCache(); await show(); status.textContent += '（已清除，之後用到的素材會重新下載）'; } finally { button.disabled = false; }
  });
}

if (globalThis.document && globalThis.navigator) {
  void registerAssetCache();
  globalThis.roAssetWarm = urls => warmVersions(urls);
  globalThis.roAssetCached = cachedAsset; // opening-preload.mjs（不 import：它的測試以 data: URL 載入原始碼）
  if (globalThis.document.readyState === 'loading') globalThis.document.addEventListener('DOMContentLoaded', () => mountSettings(globalThis.document), { once: true });
  else mountSettings(globalThis.document);
}
