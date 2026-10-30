import { expect, it } from 'vitest';
import { COMMAND_TABLE } from '../../ops/ro-stack/command-table.mjs';
import { COMMAND_EXAMPLES } from '../../scripts/g211-tt/command-examples.mjs';
import { entryFactoryFor } from '../../scripts/g211-tt/entries.mjs';
import { checkA1, checkA2, ACCOUNT } from '../../scripts/lib/g211-tt/runner.mjs';
import { createMemoryDb } from '../../scripts/lib/g211-tt/memory-db.mjs';
import * as admission from '../../ops/ro-stack/command-admission.mjs';

it('T2: the shared pure allocation validator normalizes intent without deciding the world', () => {
  expect(admission).toHaveProperty('allocationPayload');
  const validate = admission.allocationPayload;
  for (const stat of ['str', 'agi', 'vit', 'int', 'dex', 'luk']) {
    expect(validate('allocate_stat_point', { stat: stat.toUpperCase(), points: 0 })).toEqual({ stat });
  }
  for (const stat of ['', ' str', 'pow', null]) expect(validate('allocate_stat_point', { stat })).toBeNull();
  for (const skillId of [1, '28', 65535]) expect(validate('allocate_skill_point', { skillId, upgradable: false })).toEqual({ skillId: Number(skillId) });
  for (const skillId of [0, 65536, 1.5, 'x', null]) expect(validate('allocate_skill_point', { skillId })).toBeNull();
});

// G1-A-READINESS T1/T4: probe real entries without promoting either legacy row
// to wired. A1/A2 already own invalid-body, INSERT, immediate ACK and replay checks.
it.each(['stat.allocate', 'skill.allocate'] as const)('%s admits through its real TT entry while remaining legacy', async id => {
  const row = COMMAND_TABLE.find(candidate => candidate.id === id);
  expect(row).toBeDefined();
  expect(row?.status).toBe('legacy');
  const factory = entryFactoryFor(row);
  expect(factory, `${id}: real HTTP/ADM/queue entry is required independently of wired`).toBeTypeOf('function');
  expect(await checkA1(row, COMMAND_EXAMPLES[id], factory)).toEqual([]);
  expect(await checkA2(row, COMMAND_EXAMPLES[id], factory)).toEqual([]);
}, 30_000);

it.each(['stat.allocate', 'skill.allocate'] as const)('T4 %s rejects revoked session control after the route check and before INSERT', async id => {
  const row = COMMAND_TABLE.find(candidate => candidate.id === id);
  const factory = entryFactoryFor(row);
  expect(factory).toBeTypeOf('function');
  if (!row || !factory) throw new Error('allocation entry is required');
  const db = createMemoryDb();
  const entry = factory({ db, native: null, boundary: {
    assertCurrent(_relay: unknown, capabilities: { accept: (event: unknown) => void }) {
      capabilities.accept({ type: 'delta', cid: ACCOUNT.characterId, f: { owner: 'SERVER_AGENT', own: 'TRANSITION' } });
    },
  } });
  const reply = await entry.submit({ account: ACCOUNT, method: row.method, path: row.path, body: COMMAND_EXAMPLES[id].valid[0], resend: false });
  expect(reply.status).toBe(409);
  expect(reply.data.code).toBe('SERVER_AGENT_REQUIRED');
  expect(db.log).toEqual([]);
  const observed = entry as typeof entry & { events: string[] };
  expect(observed.events.filter(event => ['watch', 'insert', 'wake'].includes(event))).toEqual([]);
}, 30_000);
