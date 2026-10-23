import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);

export function dashboardAssetUrl(name) {
  const bytes = readFileSync(new URL(name, dashboard));
  const token = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  return `/${name}?v=${token}`;
}
