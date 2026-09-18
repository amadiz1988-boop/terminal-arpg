import { describe, expect, it } from 'vitest';
import {
  parseTabSeparatedRows,
  SqlCommandQueuePort,
  toPaCommandId,
  toPayloadHash,
} from '../../../game/autonomous-character/intent/port';
import type { SqlExecutor } from '../../../game/autonomous-character/intent/port';

interface Call {
  readonly kind: 'query' | 'execute';
  readonly sql: string;
}

class FakeSql implements SqlExecutor {
  readonly calls: Call[] = [];
  rows: readonly Readonly<Record<string, unknown>>[] = [];
  affectedRows = 1;
  fail = false;

  async query(sql: string): Promise<readonly Readonly<Record<string, unknown>>[]> {
    this.calls.push({ kind: 'query', sql });
    if (this.fail) throw new Error('db down');
    return this.rows;
  }

  async execute(sql: string): Promise<{ affectedRows: number }> {
    this.calls.push({ kind: 'execute', sql });
    if (this.fail) throw new Error('db down');
    return { affectedRows: this.affectedRows };
  }
}

const NOW = '2026-09-18T00:00:00.000Z';

function portWith(sql: FakeSql): SqlCommandQueuePort {
  return new SqlCommandQueuePort({ sql, nowIso: () => NOW });
}

describe('AC3 real Persistent Agent SQL transport', () => {
  it('enqueues a QUEUED command with the PA contract action and payload', async () => {
    const sql = new FakeSql();
    const port = portWith(sql);
    const admission = await port.dispatch({
      intentId: 'i1',
      characterId: '150001',
      commandId: 'i1#step0',
      action: 'start_farm',
      payload: { targetMap: 'prt_fild08', mobId: 1002 },
    });
    expect(admission.admitted).toBe(true);
    expect(admission.status).toBe('ACCEPTED');
    const insert = sql.calls[0].sql;
    expect(insert).toContain('INSERT INTO `persistent_agent_command`');
    expect(insert).toContain("'start_farm'");
    expect(insert).toContain('"targetMap"');
    expect(insert).toContain("'QUEUED'");
    expect(insert).toContain('ON DUPLICATE KEY UPDATE');
  });

  it('maps a logical command id to a stable 36-char PA command id', () => {
    const a = toPaCommandId('intent-1#step0');
    expect(a).toHaveLength(36);
    expect(a).toBe(toPaCommandId('intent-1#step0'));
    expect(a).not.toBe(toPaCommandId('intent-1#step1'));
    expect(toPayloadHash('{"a":1}')).toHaveLength(64);
    expect(toPayloadHash('{"a":1}')).toBe(toPayloadHash('{"a":1}'));
  });

  it('always supplies the NOT NULL payload_hash and expected_revision', async () => {
    const sql = new FakeSql();
    const port = portWith(sql);
    await port.dispatch({
      intentId: 'i1',
      characterId: '150032',
      commandId: 'i1#step0',
      action: 'stop',
      payload: {},
    });
    const insert = sql.calls[0].sql;
    expect(insert).toContain('`payload_hash`');
    expect(insert).toContain('`expected_revision`');
    expect(insert).not.toContain('NULL');
  });

  it('treats a duplicate command_id as an idempotent no-op', async () => {
    const sql = new FakeSql();
    sql.affectedRows = 0;
    const port = portWith(sql);
    const admission = await port.dispatch({
      intentId: 'i1',
      characterId: '150001',
      commandId: 'i1#step0',
      action: 'stop',
      payload: {},
    });
    expect(admission.admitted).toBe(true);
    expect(admission.reasonCode).toBe('ACCEPTED_DUPLICATE_IDEMPOTENT');
  });

  it('returns UNAVAILABLE instead of throwing when the DB fails', async () => {
    const sql = new FakeSql();
    sql.fail = true;
    const port = portWith(sql);
    const admission = await port.dispatch({
      intentId: 'i1',
      characterId: '150001',
      commandId: 'i1#step0',
      action: 'stop',
      payload: {},
    });
    expect(admission.admitted).toBe(false);
    expect(admission.status).toBe('UNAVAILABLE');
  });

  it('rejects a non-numeric character id before building SQL', async () => {
    const sql = new FakeSql();
    const port = portWith(sql);
    const admission = await port.dispatch({
      intentId: 'i1',
      characterId: 'char-1',
      commandId: 'i1#step0',
      action: 'stop',
      payload: {},
    });
    expect(admission.admitted).toBe(false);
    expect(admission.reasonCode).toBe('INVALID_CHARACTER_ID');
    expect(sql.calls).toHaveLength(0);
  });

  it('maps PA command_status to adapter outcomes', async () => {
    const sql = new FakeSql();
    const port = portWith(sql);

    sql.rows = [{ char_id: '150001', command_status: 'QUEUED', reason_code: null }];
    expect(await port.pollOutcome('i1#step0')).toBeNull();

    sql.rows = [{ char_id: '150001', command_status: 'CONFIRMED', reason_code: null }];
    const completed = await port.pollOutcome('i1#step0');
    expect(completed?.status).toBe('COMPLETED');
    expect(completed?.reasonCode).toBe('PA_COMMAND_COMPLETED');

    sql.rows = [
      { char_id: '150001', command_status: 'REJECTED', reason_code: 'invalid_transition' },
    ];
    const failed = await port.pollOutcome('i1#step0');
    expect(failed?.status).toBe('FAILED');
    expect(failed?.facts?.paReasonCode).toBe('invalid_transition');
  });

  it('parses mysql --batch tab rows including SQL NULL', () => {
    expect(parseTabSeparatedRows('')).toEqual([]);
    expect(parseTabSeparatedRows('1\ta\tNULL\n')).toEqual([['1', 'a', '']]);
    expect(parseTabSeparatedRows('150032\tSERVER_AGENT\t\\N\r\n')).toEqual([
      ['150032', 'SERVER_AGENT', ''],
    ]);
  });

  it('reads authoritative PA life facts after a sequence cursor', async () => {
    const sql = new FakeSql();
    sql.rows = [
      {
        event_id: '5',
        char_id: '150032',
        sequence: '2',
        event_type: 'MONSTER_KILL',
        occurred_at: '2026-09-18T00:00:00.000Z',
        map: 'prontera',
        facts: '{"mobId":1002}',
      },
    ];
    const port = portWith(sql);
    const facts = await port.readFacts('150032', 4);
    expect(facts).toHaveLength(1);
    expect(facts[0].eventId).toBe(5);
    expect(facts[0].eventType).toBe('MONSTER_KILL');
    expect(facts[0].facts.mobId).toBe(1002);
    expect(sql.calls[0].sql).toContain('`persistent_life_event`');
    expect(sql.calls[0].sql).toContain('`event_id` > 4');
  });

  it('reads the authoritative live status read model', async () => {
    const sql = new FakeSql();
    sql.rows = [
      {
        char_id: '150001',
        resident: 1,
        hp: 800,
        max_hp: 1000,
        sp: 50,
        max_sp: 100,
        zeny: 1234,
        map: 'prt_fild08',
        x: 100,
        y: 200,
        control_owner: 'SERVER_AGENT',
        ownership_state: 'SERVER_AGENT',
        runtime_state: 'ACTIVE',
        agent_mode: 'AUTO_FARM',
      },
    ];
    const port = portWith(sql);
    const observation = await port.observe('150001');
    expect(observation?.agentMode).toBe('AUTO_FARM');
    expect(observation?.hp).toBe(800);
    expect(observation?.map).toBe('prt_fild08');
  });
});
