import { expect, it } from 'vitest';
import { COMMAND_TABLE } from '../../ops/ro-stack/command-table.mjs';
import { COMMAND_EXAMPLES } from '../../scripts/g211-tt/command-examples.mjs';
import { entryFactoryFor } from '../../scripts/g211-tt/entries.mjs';
import { checkA1, checkA2 } from '../../scripts/lib/g211-tt/runner.mjs';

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
