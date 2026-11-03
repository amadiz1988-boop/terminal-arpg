// R8: private media checks follow the admitted stack pin without an environment override.
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {it} from 'vitest';

it('an explicit auction asset root wins even without a config or an existing directory', async () => {
  const temp = mkdtempSync(resolve('..', 'auction-root-'));
  try {
    const {resolveAuctionAssetRoot} = await import('../../scripts/lib/auction-asset-root.mjs');
    assert.equal(resolveAuctionAssetRoot({env: {G8L_AUCTION_ASSET_ROOT: 'explicit-root'}, configFile: join(temp, 'absent.psd1'), privateAssetsRoot: temp}), 'explicit-root');
  } finally { rmSync(temp, {recursive: true, force: true}); }
});
