// Local verification follows the deployed stack's pin; an explicit override still wins.
import {readFileSync, statSync} from 'node:fs';
import {join} from 'node:path';

const CONFIG = new URL('../../ops/ro-stack/stack.config.psd1', import.meta.url);
const PRIVATE_ROOT = 'C:/Users/Administrator/.codex/private-assets/auction';
const FALLBACK_ROOT = 'C:/Users/Administrator/Pictures/ROIMG/auction-sins';

/** @param {{env?: Record<string, string | undefined>, configFile?: string | URL, privateAssetsRoot?: string}} [options] */
export function resolveAuctionAssetRoot({env = process.env, configFile = CONFIG, privateAssetsRoot = PRIVATE_ROOT} = {}) {
  if (env.G8L_AUCTION_ASSET_ROOT) return env.G8L_AUCTION_ASSET_ROOT;
  let config;
  try { config = readFileSync(configFile, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return FALLBACK_ROOT; throw error; }
  const relative = /^\s*AuctionAssetRootRelative\s*=\s*'([^'\r\n]+)'/m.exec(config)?.[1];
  const sha = /[\\/]auction[\\/]([a-f0-9]{64})[\\/]?$/.exec(relative ?? '')?.[1];
  const tree = sha && join(privateAssetsRoot, sha);
  if (tree && statSync(tree, {throwIfNoEntry: false})?.isDirectory()) return tree;
  return FALLBACK_ROOT;
}
