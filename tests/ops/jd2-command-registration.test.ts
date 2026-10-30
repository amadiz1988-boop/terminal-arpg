import {describe, it, expect} from 'vitest';
import {COMMAND_TABLE, writeActionsOf, nativeActionsOf} from '../../ops/ro-stack/command-table.mjs';
import {createCommandResultPush, buildCommandView, commandViewSql} from '../../ops/ro-stack/command-result-push.mjs';

import {COMMAND_EXAMPLES} from '../../scripts/g211-tt/command-examples.mjs';
import {entryFactoryFor} from '../../scripts/g211-tt/entries.mjs';
import {runRow, checkA2, checkA3, checkA4, createRealEnv} from '../../scripts/lib/g211-tt/runner.mjs';

type WebRow = {id: keyof typeof COMMAND_EXAMPLES; path: string; kind: string; status: string;
  protocol: string; cells: string[]; webActions: string[]; webReasons: string[]};
type Settled = ReturnType<typeof settled>;
type Frame = {t: string; command: {receipt: unknown; commandId: string}};
type Push = {
  register(charId: number, commandId: string, action: string): boolean;
  publishSettled(row: Settled, rawResultJson?: string): void;
  publishAbandoned(row: Omit<Settled, 'reasonCode'> & {reasonCode: string}): void;
  size(): number;
  metrics: {sourceMatched: number; sourceMismatch: number; webOnly: number; nativeOnly: number; frames: number};
};
const createPush = createCommandResultPush as unknown as (options: Record<string, unknown>) => Push;
const webRows = (COMMAND_TABLE as unknown as WebRow[]).filter(row => row.protocol === 'web-own');
type EntryFactory = (context: {db: {sql(text: string): Promise<string>}; native?: unknown}) =>
  ReturnType<NonNullable<ReturnType<typeof entryFactoryFor>>>;
const registeredEntry = (row: WebRow): EntryFactory => {
  const entry = entryFactoryFor(row);
  if (!entry) throw Error(`missing registered entry: ${row.id}`);
  return entry as unknown as EntryFactory;
};
const actions = ['web_mail_read', 'web_mail_star', 'web_mail_delete', 'web_watch_add', 'web_watch_remove'];
const id = '10000000-0000-4000-8000-000000000001';
const receipt = {mailId: 9, isRead: true, unread: 2};
const settled = (action = actions[0], status = 'CONFIRMED') => ({commandId: id, charId: 7, action, status,
  reasonCode: null, expectedRevision: 0, resultingRevision: null, confirmedAt: 42});
function fixture(commandSource = 'web', watched = true) {
  const frames: Frame[] = [], completed: unknown[] = [];
  const broker = {settings: {commandSource}, byCharacter: new Map(watched ? [[7, [{delta: true, closed: false, accountId: 3}]]] : []),
    relay: {position: () => ({epoch: 'e1'})}, publish: (frame: unknown) => frames.push(frame as Frame)};
  const push = createPush({sql: () => {throw Error('push must not read');}, broker, clock: () => 42,
    onSettled: (row: unknown) => completed.push(row)});
  return {push, frames, completed, broker};
}

describe('J-D2 S1 precise TT admission and results (D31)', () => {
  const rows = webRows;
  it.each(rows)('$id passes the real A1–A4 paths without weakening Native checks', async row => {
    expect(await runRow(row, COMMAND_EXAMPLES[row.id], createRealEnv(), registeredEntry(row))).toEqual([]);
  }, 120_000);
  it('does not grant arbitrary Web rows or forged actions permission to queue commands', async () => {
    const row = rows[0], entry = registeredEntry(row), ex = COMMAND_EXAMPLES[row.id];
    for (const forged of [{...row, id: 'web.unregistered'}, {...row, webActions: ['web_unregistered']}, {...row, protocol: 'unknown'}]) {
      const failures = await checkA2(forged, ex, entry);
      expect(failures.some((line: string) => line.startsWith('A2_ACTION:'))).toBe(true);
    }
  });
  it('rejects an unregistered write, ACCEPTED, a second write, or any admission read', async () => {
    const row = rows[0], ex = COMMAND_EXAMPLES[row.id], factory = registeredEntry(row);
    for (const change of ['action', 'status', 'write', 'read']) {
      const entry = ({db, native}: Parameters<typeof factory>[0]) => factory({native, db: {...db, sql: async (text: string) => {
        if (change === 'action') text = text.replace("'web_mail_read'", "'web_unregistered'");
        if (change === 'status') text = text.replace("'QUEUED'", "'ACCEPTED'");
        if (change === 'read') await db.sql('SELECT command_id FROM persistent_agent_command LIMIT 1');
        const result = await db.sql(text);
        if (change === 'write') await db.sql(text);
        return result;
      }}});
      expect((await checkA2(row, ex, entry)).some((line: string) => line.startsWith('A2_ACTION:'))).toBe(true);
    }
  });
  it('requires every registered Web refusal to have Chinese text', async () => {
    const row = rows[0];
    const failures = await checkA3(row, COMMAND_EXAMPLES[row.id], createRealEnv({pageOptions: {text: (command: {reasonCode: string}) => command.reasonCode}}));
    expect(failures.some((line: string) => line.startsWith('A3_TEXT:'))).toBe(true);
  });
  it('keeps A4 zero-read and result-seen checks active for Web-owned rows', async () => {
    const row = rows[0];
    const env = createRealEnv({commandPage: async () => ({resultSeen: false,
      afterResult: [{method: 'GET', path: '/api/auction/mail'}], violations: []})});
    const failures = await checkA4(row, COMMAND_EXAMPLES[row.id], env);
    expect(failures.some((line: string) => line.startsWith('A4_REFRESH:'))).toBe(true);
    expect(failures.some((line: string) => line.startsWith('A4_RESULT:'))).toBe(true);
  });
});

describe('J-D2 S1 command registration (DESIGN §2.1, §2.5)', () => {
  it('registers exactly the five wired Web-owned actions, never Native commands', () => {
    const rows = webRows;
    expect(rows.flatMap(writeActionsOf)).toEqual(actions);
    for (const row of rows) {
      expect(row.kind).toBe('web'); expect(row.status).toBe('wired'); expect(nativeActionsOf(row)).toEqual([]);
      expect(row.cells).toEqual([row.path.endsWith('/watch') ? 'watchMeta' : 'mailMeta']);
      expect(row.webReasons).toContain('WEB_COMMAND_EXPIRED');
    }
  });
  it('exposes stored Web-owned receipts through the existing view and GET projection', () => {
    for (const action of actions) {
      expect(buildCommandView(settled(action), JSON.stringify(receipt)).receipt).toEqual(receipt);
      expect(commandViewSql({ids: [id]})).toContain(`'${action}'`);
    }
  });
  it.each(['web', 'both', 'native'])('publishes and settles Web-owned results in %s mode without Native comparison', mode => {
    const {push, frames, completed} = fixture(mode);
    expect(push.register(7, id, actions[0])).toBe(true);
    push.publishSettled(settled(), JSON.stringify(receipt));
    expect(frames).toHaveLength(1); expect(frames[0].t).toBe('command');
    expect(frames[0].command.receipt).toEqual(receipt); expect(frames[0].command.commandId).toBe(id);
    expect(completed).toHaveLength(1); expect(push.size()).toBe(0);
    expect(push.metrics.sourceMatched + push.metrics.sourceMismatch + push.metrics.webOnly + push.metrics.nativeOnly).toBe(0);
  });
  it('allows only registered terminal Web-owned results and the exact abandon tombstone', () => {
    const {push, frames} = fixture();
    for (const action of ['web_unregistered', 'allocate_stat_point']) expect(() => push.publishSettled(settled(action))).toThrow();
    for (const status of ['QUEUED', 'ACCEPTED', 'ABANDONED', 'UNCERTAIN']) expect(() => push.publishSettled(settled(actions[0], status))).toThrow();
    expect(() => push.publishAbandoned({...settled('abandon', 'ABANDONED'), reasonCode: 'other'})).toThrow('invalid_abandon_result');
    push.publishAbandoned({...settled('abandon', 'ABANDONED'), reasonCode: 'COMMAND_NOT_DELIVERED'});
    expect(frames).toHaveLength(1);
  });
  it('keeps delivery bookkeeping settled when the broker fails after the database commit', () => {
    const {push, completed, broker} = fixture();
    // A publish failure must never leave memory admission capacity held indefinitely.
    const row = settled();
    broker.publish = () => {throw Error('broker boundary failure');};
    push.register(7, id, actions[0]);
    expect(() => push.publishSettled(row)).toThrow('broker boundary failure');
    expect(push.size()).toBe(0); expect(completed).toHaveLength(1);
  });
  it('settles with no viewers and does not pack or publish a frame', () => {
    const {push, frames, completed} = fixture('native', false);
    const row = settled();
    Object.defineProperty(row, 'expectedRevision', {get() {throw Error('no viewer must not build the view');}});
    push.publishSettled(row, JSON.stringify(receipt));
    expect(frames).toHaveLength(0); expect(push.metrics.frames).toBe(0); expect(completed).toHaveLength(1);
  });
});
