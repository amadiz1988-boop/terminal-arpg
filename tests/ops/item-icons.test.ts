import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { expect, test, vi } from 'vitest';
import { getItemIconFiles, getRoAssetPublicSnapshot, resolveItemIcon } from '../../ops/ro-stack/ro-asset-resolver.mjs';
import { createRblClientStatic } from '../../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { locateIcon } from '../../scripts/build-ro-item-icons.mjs';

// Legacy EquipmentCommon.js:562 uses the numeric item's identifiedResourceName, not a View or Aegis key.
test('裝備圖示不依賴手寫目錄，錯誤的識別碼不借用其他道具圖', async () => {
  const window = { roAssetResolver: { load: async () => {}, resolveItemIcon: (_id: unknown) => null as string | null } };
  const runtime = vm.createContext({ window, console, CommandTracking: {
    boundedAsset: (read: (signal: AbortSignal) => unknown) => read(new AbortController().signal),
  }, fetch: () => Response.json(getRoAssetPublicSnapshot()) });
  vm.runInContext(readFileSync(new URL('../../ops/ro-stack/dashboard/ro-asset-resolver.js', import.meta.url), 'utf8'), runtime);
  await window.roAssetResolver.load();
  const ids = [18730, 1264, 15038, 2577, 2477, 2886];
  for (const itemId of ids) expect(window.roAssetResolver.resolveItemIcon(itemId)).toMatch(/^\/ro\/client\/rbl\//);
  for (const itemId of [null, undefined, '', 0, false, 'toString', '__proto__', 'constructor', 999999999]) {
    expect(window.roAssetResolver.resolveItemIcon(itemId)).toBeNull();
  }
});

test('台服資源優先，台服缺檔改找韓版；分開記錄缺表及缺圖', () => {
  const id = 77;
  const row = (name: string) => ({ table: new Map([[id, new Map([['identifiedResourceName', name]])]]), decode: new TextDecoder() });
  const tables = [row('tw'), row('kr')];
  const prefix = [...getItemIconFiles().assets.keys()][0].split('/').slice(0, -1).join('/');
  const tw = `${prefix}/tw.bmp`, kr = `${prefix}/kr.bmp`;
  const files = new Map([[tw, true], [kr, true]]);
  expect(locateIcon(id, tables, files)).toEqual({ key: tw });
  files.delete(tw);
  expect(locateIcon(id, tables, files)).toEqual({ key: kr });
  files.delete(kr);
  expect(locateIcon(id, tables, files)).toEqual({ reason: 'client-bmp-missing' });
  expect(locateIcon(id + 1, tables, files)).toEqual({ reason: 'client-iteminfo-missing' });
});

test('同一索引服務道具編號、原廠鍵與 PNG 雜湊，缺件不冒用其他圖', async () => {
  const root = mkdtempSync(join(tmpdir(), 'item-icons-'));
  try {
    const icons = getItemIconFiles(), itemId = 18730;
    const hashed = resolveItemIcon(itemId)!;
    const numeric = `/ro/client/rbl/item/${itemId}.png`;
    const sha = hashed.split('/').at(-1)!.slice(0, -4);
    const [key, asset] = [...icons.assets].find(([, a]) => a.png.sha256 === sha)!;
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jY9sAAAAASUVORK5CYII=', 'base64');
    const bmp = Buffer.from('BM test');
    for (const [hash, bytes] of [[sha, png], [asset.bmpSha, bmp]] as const) {
      const file = join(root, 'ro/client/rbl/obj', `${hash}.bin`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    }
    const serve = createRblClientStatic({ publicRoot: root, itemIcons: getItemIconFiles });
    const request = async (path: string, method = 'GET', headers = {}) => {
      const response = { writeHead: vi.fn(), end: vi.fn() };
      const handled = await serve(path, response, { method, headers }, {});
      return { handled, response };
    };
    for (const path of [numeric, hashed]) {
      const get = await request(path);
      expect(get.handled).toBe(true);
      expect(get.response.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({ 'content-type': 'image/png', etag: `"${sha}"` }));
      expect(get.response.end).toHaveBeenCalledWith(png);
    }
    const head = await request(numeric, 'HEAD');
    expect(head.response.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({ 'content-length': png.length }));
    expect(head.response.end).toHaveBeenCalledWith(undefined);
    expect((await request(numeric, 'GET', { 'if-none-match': `"${sha}"` })).response.writeHead).toHaveBeenCalledWith(304, expect.anything());
    expect((await request(`/ro/client/rbl/${key.split('/').map(encodeURIComponent).join('/')}`)).response.end).toHaveBeenCalledWith(bmp);
    expect((await request('/ro/client/rbl/item/999999999.png')).handled).toBe(false);
    const custom = [...icons.paths].find(([, path]) => path.startsWith('/api/gacha/assets/'))!;
    const redirect = await request(`/ro/client/rbl/item/${custom[0]}.png`);
    expect(redirect.response.writeHead).toHaveBeenCalledWith(302, expect.objectContaining({ 'cache-control': 'private, max-age=86400' }));
    // G8L-211 C18: the private picture is asked by the hash of its bytes (the record's), so the browser keeps it.
    const row = (JSON.parse(readFileSync(new URL('../../docs/project-control/world-tree-gacha-v1-private-assets.json', import.meta.url), 'utf8')).files as Array<{ path: string; sha256: string }>).find(f => custom[1] === '/api/gacha/assets/' + f.path)!;
    expect(redirect.response.writeHead.mock.calls[0][1].location).toBe(`${custom[1]}?v=${row.sha256.slice(0, 16)}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
