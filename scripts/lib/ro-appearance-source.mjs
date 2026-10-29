import { join } from 'node:path';

// Second client root (kRO). An inventory variant may carry origin:'kr'; no origin means the primary (TW) root.
// Original client reader order (DATA.INI: lower index wins, a path found in an earlier source is never replaced
// by a later one): primary root first, the second root only supplies paths the primary root does not have.
// Within one origin the inventory's declared archive order is kept (G1: variants[0] wins).
const ORIGINS = ['primary', 'kr'];
const originOf = variant => variant.origin ?? 'primary';

export function chooseVariant(path, row) {
  if (!Array.isArray(row?.variants) || !row.variants.length) throw new Error(`Inventory source has no variants: ${path}`);
  let best;
  for (const variant of row.variants) {
    const rank = ORIGINS.indexOf(originOf(variant));
    if (rank < 0) throw new Error(`Unknown source origin ${JSON.stringify(variant.origin)}: ${path}`);
    if (!best || rank < best.rank) best = { variant, rank };
  }
  return best.variant;
}

export function variantFile(roots, path, variant) {
  const parts = variant.safePath.split(/[\\/]/);
  if (originOf(variant) === 'primary') {
    if (!roots.raw) throw new Error(`--raw required for primary source: ${path}`);
    return join(roots.raw, variant.source.replace(/\.grf$/, ''), ...parts);
  }
  if (!roots.rawKr) throw new Error(`--raw-kr required for ${originOf(variant)} source: ${path}`);
  return join(roots.rawKr, ...parts);
}

export function sourceRecord(path, variant) {
  return { path, origin: originOf(variant), source: variant.source, safePath: variant.safePath, sha256: variant.sha256 };
}

// Checkpoint parts carry sourceOrigins:[[path, origin]]; the assembled report counts distinct paths per origin.
export function sourceOriginCounts(parts) {
  const seen = new Map();
  for (const part of parts) for (const [path, origin] of part.sourceOrigins ?? []) seen.set(path, origin);
  const counts = {};
  for (const origin of seen.values()) counts[origin] = (counts[origin] ?? 0) + 1;
  return counts;
}
