#!/usr/bin/env node
// Life Director process loop (G8L-78). Source only; not deployed.
//
// Environment: LIFE_DIRECTOR_DB_HOST, LIFE_DIRECTOR_DB_PORT, LIFE_DIRECTOR_DB_USER,
// LIFE_DIRECTOR_DB_PASSWORD, LIFE_DIRECTOR_DB_NAME, LIFE_DIRECTOR_RATHENA_ROOT,
// LIFE_DIRECTOR_TICK_MS (default 5000), DEEPSEEK_API_KEY (optional).
// Flags: --once runs a single pass and exits.
// Production is refused until a governed release exists: port 3307 and the
// Production database name exit with PRODUCTION_REFUSED.

import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDashboardDatabase } from '../ro-stack/dashboard-db.mjs';
import { createDeepSeekProvider } from './providers/deepseek.mjs';
import { createMariaDbIo } from './mariadb-io.mjs';
import { createWorld } from './world.mjs';
import { runTick } from './worker.mjs';

export const PRODUCTION_PORTS = new Set([3307]);
export const PRODUCTION_DATABASES = new Set(['ragnarok']);

export function refuseProduction({ port, database }) {
  if (PRODUCTION_PORTS.has(Number(port))) return 'PRODUCTION_PORT';
  if (PRODUCTION_DATABASES.has(String(database))) return 'PRODUCTION_DATABASE';
  return null;
}

async function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const env = process.env;
  const port = Number(env.LIFE_DIRECTOR_DB_PORT ?? 3308);
  const database = env.LIFE_DIRECTOR_DB_NAME ?? '';
  const refused = refuseProduction({ port, database });
  if (refused || !database || !env.LIFE_DIRECTOR_RATHENA_ROOT) {
    console.error(`LIFE_DIRECTOR_START_REFUSED ${refused ?? 'CONFIG_MISSING'}`);
    process.exit(2);
  }
  const db = createDashboardDatabase({ host: env.LIFE_DIRECTOR_DB_HOST ?? '127.0.0.1', port, user: env.LIFE_DIRECTOR_DB_USER,
    password: env.LIFE_DIRECTOR_DB_PASSWORD, database, poolSize: 2 });
  const world = await createWorld({ root, rathenaRoot: env.LIFE_DIRECTOR_RATHENA_ROOT });
  const io = createMariaDbIo({ db, world });
  const provider = createDeepSeekProvider({ maxTokens: 80 });
  const reflectionProvider = createDeepSeekProvider({ maxTokens: 400 });
  const tickMs = Math.max(1000, Number(env.LIFE_DIRECTOR_TICK_MS ?? 5000));
  let stopping = false;
  process.on('SIGINT', () => { stopping = true; });
  process.on('SIGTERM', () => { stopping = true; });
  console.log(`LIFE_DIRECTOR_STARTED db=${database}:${port} farmMaps=${world.farmMapCount} llm=${provider ? 'on' : 'off'}`);
  do {
    try {
      const out = await runTick({ io, now: Date.now(), provider, reflectionProvider });
      for (const d of out.decisions ?? []) console.log(`LD char=${d.charId} ${d.outcome} ${d.goal ?? '-'} ${d.commandAction ?? '-'} ${(d.reasons ?? []).join(',')}`);
      if (out.stopped) console.log(`LD stopped ${out.reason}`);
    } catch (error) {
      console.error(`LD_TICK_ERROR ${error?.code ?? ''} ${error?.message ?? error}`);
    }
    if (process.argv.includes('--once')) break;
    await new Promise((resolve) => setTimeout(resolve, tickMs));
  } while (!stopping);
  await db.close();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
