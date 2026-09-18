// AC3 — Persistent Agent execution boundary.
//
// The adapter NEVER calls rAthena directly and NEVER synchronously waits for the
// Life Director. It only talks to a `PersistentAgentPort`. Two implementations
// exist:
//
//   * SqlCommandQueuePort (this file) — the REAL transport: enqueue a row into
//     `persistent_agent_command` and observe `persistent_agent_state` /
//     `persistent_agent_command` until a terminal status is reached.
//   * a deterministic fake lives under tests/ and is test-only.
//
// The port owns transport only. Ownership, state transitions, revision CAS and
// gameplay stay in the rAthena server authority.

import type { PaCommandAction } from './capability-matrix';

export interface PersistentAgentExecutionRequest {
  readonly intentId: string;
  readonly characterId: string;
  /** Stable idempotency key at the PA command-queue boundary. */
  readonly commandId: string;
  readonly action: PaCommandAction;
  readonly payload: Readonly<Record<string, unknown>>;
  /** Optional CAS revision; required by ownership/task transitions. */
  readonly expectedRevision?: number;
}

export type PersistentAgentAdmissionStatus = 'ACCEPTED' | 'REJECTED' | 'UNAVAILABLE';

export interface PersistentAgentAdmission {
  readonly admitted: boolean;
  readonly commandId: string;
  readonly status: PersistentAgentAdmissionStatus;
  readonly reasonCode: string;
  /** PA revision after admission, when the transport can observe it. */
  readonly resultingRevision?: number;
}

export type PersistentAgentOutcomeStatus = 'COMPLETED' | 'FAILED' | 'INTERRUPTED';

export interface PersistentAgentWorldFact {
  readonly map?: string;
  readonly x?: number;
  readonly y?: number;
}

export interface PersistentAgentOutcome {
  readonly commandId: string;
  readonly characterId: string;
  readonly status: PersistentAgentOutcomeStatus;
  readonly reasonCode: string;
  readonly world?: PersistentAgentWorldFact;
  readonly facts?: Readonly<Record<string, unknown>>;
  readonly observedAt: string;
}

/** Authoritative live read model exported by PA (`persistent_agent_live_status`). */
export interface PersistentAgentObservation {
  readonly characterId: string;
  readonly resident: boolean;
  readonly hp: number;
  readonly maxHp: number;
  readonly sp: number;
  readonly maxSp: number;
  readonly zeny: number;
  readonly map: string;
  readonly x: number;
  readonly y: number;
  readonly controlOwner: string;
  readonly ownershipState: string;
  readonly runtimeState: string;
  readonly agentMode: string;
}

/**
 * One authoritative factual world event written by PA into its own Event Ledger
 * (`persistent_life_event`). These are REAL facts (a monster died, a map was
 * entered), unlike a command status which only means "directive installed".
 */
export interface PersistentAgentLifeFact {
  /** Global monotonic `persistent_life_event.event_id` (durable cursor). */
  readonly eventId: number;
  readonly characterId: string;
  /** Per-session sequence (resets each session; not a cursor). */
  readonly sequence: number;
  readonly eventType: string;
  readonly occurredAt: string;
  readonly map?: string;
  readonly facts: Readonly<Record<string, unknown>>;
}

export interface PersistentAgentPort {
  /** Enqueue/execute one high-level command. Must never throw for transport faults. */
  dispatch(request: PersistentAgentExecutionRequest): Promise<PersistentAgentAdmission>;
  /** Return the terminal command outcome once available, else null. Must never throw. */
  pollOutcome(commandId: string): Promise<PersistentAgentOutcome | null>;
  /** Read the authoritative live status, used for safety and idle detection. */
  observe(characterId: string): Promise<PersistentAgentObservation | null>;
  /**
   * Read authoritative PA life-ledger facts after `sinceSequence`. Used to feed
   * the AC2 reducer with REAL facts; a completed command must never be turned
   * into an invented world event.
   */
  readFacts(characterId: string, sinceEventId: number): Promise<readonly PersistentAgentLifeFact[]>;
}

// ---------------------------------------------------------------------------
// Real SQL command-queue transport
// ---------------------------------------------------------------------------

/** Minimal SQL surface so the module stays free of any DB driver dependency. */
export interface SqlExecutor {
  query(sql: string): Promise<readonly Readonly<Record<string, unknown>>[]>;
  execute(sql: string): Promise<{ readonly affectedRows: number }>;
}

export interface SqlCommandQueuePortOptions {
  readonly sql: SqlExecutor;
  /** Clock injection; never read a real clock inside the port. */
  readonly nowIso: () => string;
  /** Optional CAS revision provider. Return undefined to omit expected_revision. */
  readonly revisionFor?: (characterId: string) => number | undefined;
}

export const PA_TABLES = {
  state: 'persistent_agent_state',
  command: 'persistent_agent_command',
  liveStatus: 'persistent_agent_live_status',
  lifeEvent: 'persistent_life_event',
} as const;

export const PA_TERMINAL_COMMAND_STATUS = {
  CONFIRMED: 'CONFIRMED',
  REJECTED: 'REJECTED',
} as const;

/**
 * Parse `mysql --batch` tab-separated output into rows. Pure helper so the
 * isolated live-proof harness stays a thin transport shell. `\N` and `NULL`
 * both mean SQL NULL and become empty strings.
 */
export function parseTabSeparatedRows(stdout: string): readonly (readonly string[])[] {
  const text = stdout.replace(/\r\n/g, '\n').replace(/\n+$/, '');
  if (text.length === 0) return [];
  return text.split('\n').map((line) =>
    line.split('\t').map((cell) => (cell === 'NULL' || cell === '\\N' ? '' : cell)),
  );
}

function escapeSqlText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function hash32(input: string, seed: number): number {
  let hash = seed >>> 0;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Deterministic 36-char command id for the `persistent_agent_command.command_id
 * char(36)` column. The adapter's logical id (`intentId#stepN`) stays readable;
 * the transport maps it to a stable UUID-shaped key so duplicate delivery is
 * idempotent without truncation.
 */
export function toPaCommandId(logicalId: string): string {
  const hex = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35]
    .map((seed) => hash32(logicalId, seed).toString(16).padStart(8, '0'))
    .join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Convert an ISO-8601 instant to a MariaDB DATETIME(3) literal. */
export function toSqlDateTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toISOString().slice(0, 23).replace('T', ' ');
}

/** Deterministic 64-hex payload hash for the NOT NULL `payload_hash` column. */
export function toPayloadHash(payload: string): string {
  return [
    0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35,
    0x27d4eb2f, 0x165667b1, 0xd3a2646c, 0xfd7046c5,
  ]
    .map((seed) => hash32(payload, seed).toString(16).padStart(8, '0'))
    .join('');
}

function asNumber(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function asString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (value == null) return fallback;
  if (typeof value === 'number' || typeof value === 'boolean') return `${value}`;
  return fallback;
}

function parseFactsJson(value: string): Readonly<Record<string, unknown>> {
  if (value.length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed !== null && typeof parsed === 'object'
      ? (parsed as Readonly<Record<string, unknown>>)
      : {};
  } catch {
    return {};
  }
}

/**
 * REAL transport over the accepted PA command contract.
 *
 * `dispatch` inserts a QUEUED command; the map-server polls every
 * `PERSISTENT_AGENT_POLL_MS` (default 1000ms) and dispatches it. `pollOutcome`
 * maps the PA `command_status` + `reason_code` to an adapter outcome. Nothing
 * here blocks the map-server, and a transport failure becomes `UNAVAILABLE`
 * rather than an exception.
 */
export class SqlCommandQueuePort implements PersistentAgentPort {
  private readonly sql: SqlExecutor;
  private readonly nowIso: () => string;
  private readonly revisionFor?: (characterId: string) => number | undefined;

  constructor(options: SqlCommandQueuePortOptions) {
    this.sql = options.sql;
    this.nowIso = options.nowIso;
    this.revisionFor = options.revisionFor;
  }

  async dispatch(
    request: PersistentAgentExecutionRequest,
  ): Promise<PersistentAgentAdmission> {
    const numericCharacterId = Number(request.characterId);
    if (!Number.isFinite(numericCharacterId)) {
      return {
        admitted: false,
        commandId: request.commandId,
        status: 'REJECTED',
        reasonCode: 'INVALID_CHARACTER_ID',
      };
    }
    try {
      const revision = request.expectedRevision ?? this.revisionFor?.(request.characterId) ?? 0;
      const payload = JSON.stringify(request.payload);
      const commandId = toPaCommandId(request.commandId);
      const requestedAt = escapeSqlText(toSqlDateTime(this.nowIso()));
      // A duplicate command_id is the idempotent no-op path (PRIMARY KEY on
      // command_id). `affectedRows === 0` means an equivalent command already
      // exists and nothing new was enqueued.
      const result = await this.sql.execute(
        `INSERT INTO \`${PA_TABLES.command}\` ` +
          '(`command_id`,`char_id`,`action`,`payload`,`payload_hash`,`expected_revision`,`command_status`,`requested_at`) ' +
          `VALUES ('${commandId}',${numericCharacterId},` +
          `'${request.action}','${escapeSqlText(payload)}','${toPayloadHash(payload)}',` +
          `${revision},'QUEUED','${requestedAt}') ` +
          'ON DUPLICATE KEY UPDATE `command_id`=`command_id`',
      );
      return {
        admitted: true,
        commandId: request.commandId,
        status: 'ACCEPTED',
        reasonCode: result.affectedRows === 0 ? 'ACCEPTED_DUPLICATE_IDEMPOTENT' : 'ACCEPTED',
        resultingRevision: revision,
      };
    } catch (error) {
      return {
        admitted: false,
        commandId: request.commandId,
        status: 'UNAVAILABLE',
        reasonCode: error instanceof Error ? `PA_UNAVAILABLE:${error.name}` : 'PA_UNAVAILABLE',
      };
    }
  }

  async pollOutcome(commandId: string): Promise<PersistentAgentOutcome | null> {
    try {
      const rows = await this.sql.query(
        'SELECT `char_id`,`command_status`,`reason_code`,`resulting_revision` ' +
          `FROM \`${PA_TABLES.command}\` WHERE \`command_id\`='${toPaCommandId(commandId)}' LIMIT 1`,
      );
      const row = rows[0];
      if (!row) return null;
      const status = asString(row.command_status);
      if (status !== PA_TERMINAL_COMMAND_STATUS.CONFIRMED && status !== PA_TERMINAL_COMMAND_STATUS.REJECTED) {
        return null;
      }
      const characterId = asString(row.char_id);
      const reasonCode = asString(row.reason_code, status);
      if (status === PA_TERMINAL_COMMAND_STATUS.CONFIRMED) {
        return {
          commandId,
          characterId,
          status: 'COMPLETED',
          reasonCode: 'PA_COMMAND_COMPLETED',
          facts: { paReasonCode: reasonCode },
          observedAt: this.nowIso(),
        };
      }
      return {
        commandId,
        characterId,
        status: 'FAILED',
        reasonCode: 'PA_COMMAND_FAILED',
        facts: { paReasonCode: reasonCode },
        observedAt: this.nowIso(),
      };
    } catch {
      return null;
    }
  }

  async readFacts(
    characterId: string,
    sinceEventId: number,
  ): Promise<readonly PersistentAgentLifeFact[]> {
    const numericCharacterId = Number(characterId);
    if (!Number.isFinite(numericCharacterId)) return [];
    try {
      const rows = await this.sql.query(
        'SELECT `event_id`,`char_id`,`sequence`,`event_type`,`occurred_at`,`map`,`facts` ' +
          `FROM \`${PA_TABLES.lifeEvent}\` WHERE \`char_id\`=${numericCharacterId} ` +
          `AND \`event_id\` > ${Number(sinceEventId)} ORDER BY \`event_id\` ASC LIMIT 200`,
      );
      return rows.map((row) => ({
        eventId: asNumber(row.event_id),
        characterId: asString(row.char_id, characterId),
        sequence: asNumber(row.sequence),
        eventType: asString(row.event_type),
        occurredAt: asString(row.occurred_at),
        ...(row.map == null || row.map === '' ? {} : { map: asString(row.map) }),
        facts: parseFactsJson(asString(row.facts)),
      }));
    } catch {
      return [];
    }
  }

  async observe(characterId: string): Promise<PersistentAgentObservation | null> {
    try {
      const rows = await this.sql.query(
        'SELECT `char_id`,`resident`,`hp`,`max_hp`,`sp`,`max_sp`,`zeny`,`map`,`x`,`y`,' +
          '`control_owner`,`ownership_state`,`runtime_state`,`agent_mode` ' +
          `FROM \`${PA_TABLES.liveStatus}\` WHERE \`char_id\`=${Number(characterId)} LIMIT 1`,
      );
      const row = rows[0];
      if (!row) return null;
      return {
        characterId: asString(row.char_id, characterId),
        resident: Boolean(asNumber(row.resident)),
        hp: asNumber(row.hp),
        maxHp: asNumber(row.max_hp),
        sp: asNumber(row.sp),
        maxSp: asNumber(row.max_sp),
        zeny: asNumber(row.zeny),
        map: asString(row.map),
        x: asNumber(row.x),
        y: asNumber(row.y),
        controlOwner: asString(row.control_owner),
        ownershipState: asString(row.ownership_state),
        runtimeState: asString(row.runtime_state),
        agentMode: asString(row.agent_mode),
      };
    } catch {
      return null;
    }
  }
}
