// AC3 Part I — isolated live execution proof driver.
//
// Drives the REAL AC3 adapter through the REAL Persistent Agent SQL command
// queue against a dedicated isolated rAthena stack, and observes authoritative
// PA state + PA life-ledger facts. It does NOT use a fake port.
//
// Preconditions (started by the operator, see docs 05):
//   - isolated login/char/map running for the target runtime dir + DB
//   - map-server launched with PERSISTENT_AGENT_ENABLED/ALLOWLIST/CID_ALLOWLIST
//     and PERSISTENT_AGENT_FARM_MAPS containing the farm map
//
// Run: bundle with esbuild then `node tmp/ac3-live-proof.mjs`.

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHumanAutonomyGrant } from '../../game/autonomous-character/autonomy';
import { createNeeds } from '../../game/autonomous-character/needs';
import { LifeIntentAdapter } from '../../game/autonomous-character/intent/adapter';
import type { IntentFactInput } from '../../game/autonomous-character/intent/ledger-bridge';
import type { AdapterSubmitContext } from '../../game/autonomous-character/intent/adapter';
import { StaticDestinationCatalog } from '../../game/autonomous-character/intent/destinations';
import type { LifeIntent } from '../../game/autonomous-character/intent/contract';
import type { IntentFactSink } from '../../game/autonomous-character/intent/ledger-bridge';
import {
  parseTabSeparatedRows,
  SqlCommandQueuePort,
  type SqlExecutor,
} from '../../game/autonomous-character/intent/port';
import type { AffectVector } from '../../game/autonomous-character/affect/types';
import { LifeEventLedger } from '../../game/autonomous-character/persistence/ledger';
import type { LedgerEventInput } from '../../game/autonomous-character/persistence/ledger';
import { reduceLedgerEvent } from '../../game/autonomous-character/persistence/reducer';
import { LifeStateStore } from '../../game/autonomous-character/persistence/store';
import { CURRENT_MODEL_VERSIONS } from '../../game/autonomous-character/persistence/versions';

interface Config {
  readonly mysql: string;
  readonly host: string;
  readonly port: string;
  readonly user: string;
  readonly password: string;
  readonly database: string;
  readonly charId: string;
  readonly accountId: string;
  readonly farmMap: string;
  readonly farmMob: number;
  readonly holdMs: number;
  readonly reportPath: string;
}

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value.length === 0) throw new Error(`MISSING_ENV ${name}`);
  return value;
}

function loadConfig(): Config {
  return {
    mysql: process.env.AC3_MYSQL ?? 'C:\\Program Files\\MariaDB 12.3\\bin\\mysql.exe',
    host: process.env.AC3_DB_HOST ?? '127.0.0.1',
    port: process.env.AC3_DB_PORT ?? '3307',
    user: process.env.AC3_DB_USER ?? 'rathena_local',
    password: required('AC3_DB_PASSWORD'),
    database: process.env.AC3_DB_NAME ?? 'test_p2b_isolated',
    charId: process.env.AC3_CHAR_ID ?? '150032',
    accountId: process.env.AC3_ACCOUNT_ID ?? '2000032',
    farmMap: process.env.AC3_FARM_MAP ?? 'prt_fild05',
    farmMob: Number(process.env.AC3_FARM_MOB ?? '1004'),
    holdMs: Number(process.env.AC3_HOLD_MS ?? '90000'),
    reportPath: process.env.AC3_REPORT ?? 'tmp/ac2a-affect-proof.json',
  };
}

class MysqlCliExecutor implements SqlExecutor {
  constructor(private readonly config: Config) {}

  private run(flags: readonly string[], sql: string): string {
    return execFileSync(
      this.config.mysql,
      [
        '--ssl=OFF',
        '--protocol=tcp',
        '-h',
        this.config.host,
        '-P',
        this.config.port,
        '-u',
        this.config.user,
        ...flags,
        this.config.database,
        '-e',
        sql,
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, MYSQL_PWD: this.config.password },
      },
    );
  }

  async query(sql: string): Promise<readonly Readonly<Record<string, unknown>>[]> {
    const rows = parseTabSeparatedRows(this.run(['-B'], sql));
    if (rows.length === 0) return [];
    const header = rows[0];
    return rows.slice(1).map((cells) => {
      const record: Record<string, unknown> = {};
      header.forEach((column, index) => {
        record[column] = cells[index] ?? '';
      });
      return record;
    });
  }

  async execute(sql: string): Promise<{ readonly affectedRows: number }> {
    const statement = sql.trim().replace(/;+\s*$/, '');
    const rows = parseTabSeparatedRows(this.run(['-N', '-B'], `${statement}; SELECT ROW_COUNT();`));
    const last = rows.length > 0 ? rows[rows.length - 1] : [];
    return { affectedRows: Number(last[0] ?? 0) };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nowIso(): string {
  return new Date().toISOString();
}

export interface Ac2aKillEvidence {
  readonly paEventId: string;
  readonly paEventType: string;
  readonly ac2EventType: string;
  readonly eventId: string;
  readonly controlSource: string;
  readonly affectBefore: AffectVector;
  readonly affectAfter: AffectVector;
  readonly delta: AffectVector;
  readonly reasonCodes: readonly string[];
  readonly magnitudeMultiplier: number;
}

function createLedgerSink(): {
  readonly sink: IntentFactSink;
  readonly ledger: LifeEventLedger;
  readonly store: LifeStateStore;
  readonly killEvidence: readonly Ac2aKillEvidence[];
} {
  const ledger = new LifeEventLedger();
  const store = new LifeStateStore();
  const sequences = new Map<string, number>();
  const kills: Ac2aKillEvidence[] = [];
  const sink: IntentFactSink = {
    emit(input: IntentFactInput): string | undefined {
      const sequence = (sequences.get(input.characterId) ?? 0) + 1;
      sequences.set(input.characterId, sequence);
      const event: LedgerEventInput = {
        eventId: `${input.intentId}:${input.eventType}:${String(input.facts.paEventId ?? '')}`,
        sessionId: input.characterId,
        sequence,
        actorId: input.characterId,
        eventType: input.eventType,
        occurredAt: input.occurredAt,
        inGameDay: 0,
        tick: sequence,
        world: input.map === undefined ? {} : { map: input.map },
        facts: { ...input.facts, controlSource: 'AUTONOMOUS_LIFE' },
        importance: input.importance,
        source: 'AC3_ADAPTER',
        controlSource: 'AUTONOMOUS_LIFE',
      };
      const affectBefore = { ...store.ensureAffect(input.characterId, input.occurredAt, sequence).values };
      const appended = ledger.append(event);
      if (!appended.inserted) return appended.record.eventId;
      const reduced = reduceLedgerEvent(store, appended.record, CURRENT_MODEL_VERSIONS);
      if (reduced.applied) {
        store.ensureNeeds(input.characterId, input.occurredAt, sequence);
      }
      const affectAfter = { ...store.getAffect(input.characterId)!.values };
      if (String(input.facts.paEventType ?? '') === 'MONSTER_KILL' && reduced.affect) {
        kills.push({
          paEventId: String(input.facts.paEventId ?? ''),
          paEventType: String(input.facts.paEventType ?? ''),
          ac2EventType: input.eventType,
          eventId: appended.record.eventId,
          controlSource: reduced.affect.controlSource,
          affectBefore,
          affectAfter,
          delta: reduced.affect.delta,
          reasonCodes: reduced.affect.reasonCodes,
          magnitudeMultiplier: reduced.affect.factors.magnitudeMultiplier,
        });
      }
      return appended.record.eventId;
    },
  };
  return { ledger, store, sink, killEvidence: kills };
}

function seedNeeds(store: LifeStateStore, characterId: string): void {
  store.setNeeds({
    characterId,
    values: createNeeds(),
    modelVersion: CURRENT_MODEL_VERSIONS.needModelVersion,
    lastEvaluatedAt: nowIso(),
    lastEvaluatedTick: 0,
  });
}

async function waitFor(
  predicate: () => Promise<boolean>,
  timeoutMs: number,
  label: string,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await sleep(500);
  }
  process.stderr.write(`TIMEOUT ${label}\n`);
  return false;
}

export async function main(): Promise<void> {
  const config = loadConfig();
  const sql = new MysqlCliExecutor(config);
  const evidence: Record<string, unknown> = { charId: config.charId, database: config.database };

  const scalar = async (query: string): Promise<string> => {
    const rows = await sql.query(query);
    const first = rows[0];
    return first ? String(Object.values(first)[0] ?? '') : '';
  };

  // --- preconditions -------------------------------------------------------
  const schemaOk = await scalar(
    "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() " +
      "AND table_name IN ('persistent_agent_state','persistent_agent_command','persistent_agent_live_status','persistent_life_event');",
  );
  evidence['schemaTables'] = schemaOk;
  await sql.execute(
    'UPDATE persistent_agent_rollout_policy SET global_enabled=1, emergency_disabled=0 WHERE policy_id=1;',
  );
  await sql.execute(
    `INSERT IGNORE INTO persistent_agent_rollout_allowlist (account_id,char_id,course_key,enabled) ` +
      `VALUES (${Number(config.accountId)},${Number(config.charId)},'eden_course_a_v1',1);`,
  );

  // --- claim (ownership is a session concern, not an intent) --------------
  let ownership = await scalar(
    `SELECT ownership_state FROM persistent_agent_state WHERE char_id=${Number(config.charId)};`,
  );
  if (ownership !== 'SERVER_AGENT') {
    const revision = Number(
      await scalar(`SELECT COALESCE(revision,0) FROM persistent_agent_state WHERE char_id=${Number(config.charId)};`),
    );
    // Canonical path: enqueue claim_agent and WAIT for its terminal CONFIRMED
    // (not just a mid-transition ownership_state), so the CAS revision used by
    // the next command is the post-claim revision.
    const claimId = randomUUID();
    await sql.execute(
      'INSERT INTO persistent_agent_command ' +
        '(command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at) VALUES ' +
        `('${claimId}',${Number(config.charId)},'claim_agent','{"account_id":${Number(config.accountId)}}',` +
        `'${'0'.repeat(64)}',${revision},'QUEUED',CURRENT_TIMESTAMP(3));`,
    );
    const claimConfirmed = await waitFor(
      async () =>
        (await scalar(
          `SELECT command_status FROM persistent_agent_command WHERE command_id='${claimId}';`,
        )) === 'CONFIRMED',
      60000,
      'CLAIM_CONFIRMED',
    );
    evidence['claim'] = claimConfirmed ? 'PASS' : 'FAIL';
    evidence['claimCommandId'] = claimId;
    if (!claimConfirmed) throw new Error('CLAIM_FAIL');
  } else {
    evidence['claim'] = 'ALREADY_OWNED';
  }
  ownership = 'SERVER_AGENT';
  evidence['ownership'] = ownership;

  await waitFor(
    async () =>
      (await scalar(
        `SELECT runtime_state FROM persistent_agent_state WHERE char_id=${Number(config.charId)};`,
      )) === 'ACTIVE',
    30000,
    'RUNTIME_ACTIVE',
  );

  let cachedRevision = Number(
    await scalar(`SELECT COALESCE(revision,0) FROM persistent_agent_state WHERE char_id=${Number(config.charId)};`),
  );
  const port = new SqlCommandQueuePort({
    sql,
    nowIso,
    revisionFor: () => cachedRevision,
  });

  const liveStatus = await port.observe(config.charId);
  const charMap = (await scalar(
    `SELECT last_map FROM \`char\` WHERE char_id=${Number(config.charId)};`,
  )) || config.farmMap;
  // The live-status map can be empty immediately after ownership transfer; the
  // authoritative char row is the fallback so planning is never guessed.
  const observation = {
    characterId: config.charId,
    resident: liveStatus?.resident ?? true,
    hp: liveStatus?.hp ?? 0,
    maxHp: liveStatus?.maxHp ?? 0,
    sp: liveStatus?.sp ?? 0,
    maxSp: liveStatus?.maxSp ?? 0,
    zeny: liveStatus?.zeny ?? 0,
    map: liveStatus?.map && liveStatus.map.length > 0 ? liveStatus.map : charMap,
    x: liveStatus?.x ?? 0,
    y: liveStatus?.y ?? 0,
    controlOwner: liveStatus?.controlOwner ?? 'SERVER_AGENT',
    ownershipState: liveStatus?.ownershipState ?? 'SERVER_AGENT',
    runtimeState: liveStatus?.runtimeState ?? 'ACTIVE',
    agentMode: liveStatus?.agentMode ?? 'PERSISTENT_IDLE',
  };
  evidence['liveStatusMap'] = liveStatus?.map ?? null;
  evidence['charMap'] = charMap;
  evidence['observedMap'] = observation.map;
  evidence['observedMode'] = observation.agentMode;

  const ledgerBundle = createLedgerSink();
  seedNeeds(ledgerBundle.store, config.charId);
  const catalog = new StaticDestinationCatalog({
    farmTargets: {
      'zone:live': { zoneId: 'zone:live', targetMap: config.farmMap, mobId: config.farmMob },
    },
    towns: { 'town:live': { townId: 'town:live', targetMap: config.farmMap, route: [] } },
  });
  const adapter = new LifeIntentAdapter({
    port,
    catalog,
    factSink: ledgerBundle.sink,
    nowIso,
  });

  const grant = createHumanAutonomyGrant({
    characterId: config.charId,
    level: 'LEVEL_3_OFFLINE_LIFE_AUTONOMY',
    grantedBy: 'PLAYER',
    grantedAtTick: 0,
    offlineLifeOptIn: true,
  });
  const context = (intent: LifeIntent, observed: Awaited<ReturnType<typeof port.observe>>): AdapterSubmitContext => ({
    nowMs: Date.now(),
    nowIso: nowIso(),
    characterKind: 'AUTONOMOUS_CHARACTER',
    autonomyGrant: grant,
    runtime: { controlOwner: 'SERVER_AGENT', runtimeState: 'ONLINE' },
    playerConnected: false,
    currentLifeStateRevision: intent.lifeStateRevision,
    currentLifeDirectorGeneration: intent.generation,
    safety: {
      survivalEmergency: false,
      hpRatio: 1,
      supplyOk: true,
      dead: false,
    },
    observation: observed,
    expectedPaRevision: cachedRevision,
  });

  const refreshRevision = async (): Promise<void> => {
    cachedRevision = Number(
      await scalar(`SELECT COALESCE(revision,0) FROM persistent_agent_state WHERE char_id=${Number(config.charId)};`),
    );
  };

  const baseIntent = (overrides: Partial<LifeIntent>): LifeIntent => ({
    intentId: `ac3-live-${Date.now()}`,
    characterId: config.charId,
    intentType: 'SOLO_FARM',
    intentVersion: 1,
    createdAt: nowIso(),
    expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    priority: 1,
    reasonCode: 'LIFE_DIRECTOR_SELECTED',
    logicalDestination: 'zone:live',
    goalConstraints: { maxDurationMs: config.holdMs },
    permissionSnapshot: {
      autonomyLevel: 'LEVEL_3_OFFLINE_LIFE_AUTONOMY',
      offlineLifeOptIn: true,
      grantRevision: 1,
      allowedActions: ['SOLO_FARM', 'IDLE_PERSONAL_TIME'],
      capturedAtTick: 0,
    },
    decisionTraceRef: 'trace:ac3-live',
    lifeStateVersion: 1,
    generation: 1,
    lifeStateRevision: 1,
    ...overrides,
  });

  // --- SOLO_FARM: standing directive over the real PA ---------------------
  const farmIntent = baseIntent({ intentId: `ac3-live-farm-${Date.now()}` });
  await refreshRevision();
  const submitted = adapter.submit(farmIntent, context(farmIntent, observation));
  evidence['farmSubmit'] = submitted.admitted ? 'ADMITTED' : `REJECTED:${submitted.reasonCode}`;
  await adapter.drain(Date.now());

  const farmStarted = await waitFor(
    async () =>
      (await scalar(`SELECT agent_mode FROM persistent_agent_state WHERE char_id=${Number(config.charId)};`)) ===
      'AUTO_FARM',
    30000,
    'AUTO_FARM',
  );
  evidence['farmMode'] = farmStarted ? 'AUTO_FARM' : 'NOT_OBSERVED';

  // Hold the directive for its declared window, driving reconcile like the AC2
  // scheduler would (adaptive, not per-tick).
  const endAt = Date.now() + config.holdMs + 4_000;
  while (Date.now() < endAt) {
    await adapter.reconcile(Date.now());
    await sleep(500);
  }
  await adapter.collectFacts(config.charId);
  evidence['farmLifecycle'] = adapter.lifecycleOf(farmIntent.intentId)?.state ?? 'UNKNOWN';
  evidence['farmLedgerRef'] = adapter.eventLedgerRef(farmIntent.intentId) ?? null;

  const kills = await scalar(
    `SELECT COUNT(*) FROM persistent_life_event WHERE char_id=${Number(config.charId)} AND event_type='MONSTER_KILL';`,
  );
  evidence['paMonsterKillRows'] = kills;
  evidence['ac2LedgerEvents'] = ledgerBundle.ledger.all().map((event) => event.eventType);
  evidence['ac2HabitSoloFarm'] = ledgerBundle.store.getHabits(config.charId).SOLO_FARM;

  const latestPaKill = await sql.query(
    `SELECT event_id, event_type, map, occurred_at FROM persistent_life_event ` +
      `WHERE char_id=${Number(config.charId)} AND event_type='MONSTER_KILL' ` +
      `ORDER BY sequence DESC LIMIT 1;`,
  );
  const liveKill = ledgerBundle.killEvidence[ledgerBundle.killEvidence.length - 1];
  evidence['livePaMonsterKillFact'] = latestPaKill[0] ?? null;
  evidence['ac2aKill'] = liveKill ?? null;

  // Restart/reload verification WITHOUT a second stack restart: serialize the
  // AC2A life state, restore it, and confirm the kill's affect survived.
  const reloaded = LifeStateStore.fromJSON(ledgerBundle.store.toJSON());
  const reloadedAffect = reloaded.getAffect(config.charId)?.values ?? null;
  evidence['LIFE_STATE_PERSISTED'] =
    liveKill !== undefined &&
    reloadedAffect !== null &&
    JSON.stringify(reloadedAffect) === JSON.stringify(liveKill.affectAfter);

  if (liveKill) {
    evidence['EVENT_ID'] = liveKill.eventId;
    evidence['CONTROL_SOURCE'] = liveKill.controlSource;
    evidence['CHAR_ID'] = config.charId;
    evidence['MOB_ID'] = config.farmMob;
    evidence['AFFECT_BEFORE'] = liveKill.affectBefore;
    evidence['AFFECT_AFTER'] = liveKill.affectAfter;
    evidence['APPRAISAL_REASON'] = liveKill.reasonCodes;
    evidence['APPRAISAL_DELTA'] = liveKill.delta;
    evidence['APPRAISAL_MAGNITUDE_MULTIPLIER'] = liveKill.magnitudeMultiplier;
  }

  // --- IDLE_PERSONAL_TIME ------------------------------------------------
  const idleObservation = await port.observe(config.charId);
  const idleIntent = baseIntent({
    intentId: `ac3-live-idle-${Date.now()}`,
    intentType: 'IDLE_PERSONAL_TIME',
    logicalDestination: undefined,
    priority: 5,
    generation: 2,
    goalConstraints: {},
  });
  await refreshRevision();
  const idleResult = adapter.submit(idleIntent, context(idleIntent, idleObservation));
  evidence['idleSubmit'] = idleResult.admitted ? 'ADMITTED' : `REJECTED:${idleResult.reasonCode}`;
  await adapter.drain(Date.now());
  const idleOk = await waitFor(
    async () =>
      (await scalar(`SELECT agent_mode FROM persistent_agent_state WHERE char_id=${Number(config.charId)};`)) ===
      'PERSISTENT_IDLE',
    30000,
    'PERSISTENT_IDLE',
  );
  evidence['idleMode'] = idleOk ? 'PERSISTENT_IDLE' : 'NOT_OBSERVED';
  await adapter.reconcile(Date.now());
  evidence['idleLifecycle'] = adapter.lifecycleOf(idleIntent.intentId)?.state ?? 'UNKNOWN';

  // --- release ------------------------------------------------------------
  const releaseRevision = Number(
    await scalar(`SELECT COALESCE(revision,0) FROM persistent_agent_state WHERE char_id=${Number(config.charId)};`),
  );
  await sql.execute(
    'INSERT INTO persistent_agent_command ' +
      '(command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at) VALUES ' +
      `(UUID(),${Number(config.charId)},'release_agent','{}','${'0'.repeat(64)}',${releaseRevision},'QUEUED',CURRENT_TIMESTAMP(3));`,
  );
  const released = await waitFor(
    async () =>
      (await scalar(
        `SELECT ownership_state FROM persistent_agent_state WHERE char_id=${Number(config.charId)};`,
      )) === 'OPENKORE',
    45000,
    'RELEASE',
  );
  evidence['release'] = released ? 'PASS' : 'FAIL';
  evidence['finalOwnership'] = await scalar(
    `SELECT ownership_state FROM persistent_agent_state WHERE char_id=${Number(config.charId)};`,
  );

  mkdirSync('tmp', { recursive: true });
  writeFileSync(config.reportPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  process.stdout.write(`${JSON.stringify(evidence)}\n`);
}

void main().catch((error: unknown) => {
  process.stderr.write(`AC3_LIVE_PROOF_ERROR ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
