// Register unchanged admission-cache cases with the real shared fixture.
export function registerAdmissionCacheCases({test, assert, setup, input, account, HttpError}) {
test('same UUID/payload, including simultaneous duplicates, executes once and returns original result', async () => {
  const f = setup(), body = input();
  const replies = await Promise.all(Array.from({ length: 20 }, () => f.submit(account, body)));
  assert.equal(f.calls(), 1);
  for (const reply of replies) assert.equal(reply, replies[0]);
  assert.equal(await f.submit(account, body), replies[0]);
});
test('same UUID with a different payload conflicts before any second execution', async () => {
  const f = setup(), body = input();
  const first = f.submit(account, body);
  await assert.rejects(f.submit(account, { ...body, inventoryIndex: 3 }), { status: 409, message: 'idempotency_conflict' });
  await first;
  await assert.rejects(f.submit(account, { ...body, expectedRevision: 8 }), { status: 409 });
  assert.equal(f.calls(), 1);
});
test('object key order and UUID case do not change identity', async () => {
  const f = setup(), body = input();
  const first = await f.submit(account, body);
  assert.equal(await f.submit(account, { commandId: body.commandId.toUpperCase(), inventoryGeneration: 7,
    inventoryIndex: 2, action: 'use' }), first);
});
test('missing commandId is rejected without executing', async () => {
  const f = setup(), { commandId, ...body } = input();
  await assert.rejects(f.submit(account, body), { status: 422, message: 'invalid_command_id' });
  assert.equal(f.calls(), 0);
});

test('malformed explicit UUID is rejected without executing', async () => {
  const f = setup();
  for (const commandId of ['', 'not-uuid', 1, {}])
    await assert.rejects(f.submit(account, { ...input(), commandId }), { status: 422 });
  assert.equal(f.calls(), 0);
});
test('duplicate result is resolved before inventory changes can invalidate the original action', async () => {
  let present = true, calls = 0;
  const f = setup({ queueItemAction: async () => { calls++; if (!present) throw Error('gone'); present = false; return { used: true }; } });
  const body = input(), first = await f.submit(account, body);
  assert.equal(await f.submit(account, body), first); assert.equal(calls, 1);
});
test('ambiguous operation failure is retained, never repeated', async () => {
  let calls = 0;
  const f = setup({ queueItemAction: async () => { calls++; throw new HttpError(503, 'confirmation_unknown'); } });
  const body = input();
  await assert.rejects(f.submit(account, body), { status: 503 });
  await assert.rejects(f.submit(account, body), { status: 503 });
  assert.equal(calls, 1);
});
test('account and character identities isolate cached replies', async () => {
  const f = setup(), body = input();
  await f.submit(account, body);
  await f.submit({ ...account, characterId: 31 }, body);
  await f.submit({ ...account, accountId: 21 }, body);
  assert.equal(f.calls(), 3);
});
test('bounded store retains active and unexpired requests, then reclaims expired entries', async () => {
  let now = 0, release;
  const f = setup({ maxEntries: 1, now: () => now, retentionMs: 100,
    queueItemAction: () => new Promise(resolve => { release = resolve; }) });
  const body = input(), first = f.submit(account, body);
  await Promise.resolve(); now = 1000;
  await assert.rejects(f.submit(account, input()), { status: 503 });
  release({ accepted: true }); await first;
  await assert.rejects(f.submit(account, input()), { status: 503 });
  now += 100;
  assert.deepEqual(await f.submit(account, input(), async () => ({ next: true })), { next: true });
});
test('all command endpoint namespaces share payload-conflict semantics', async () => {
  const f = setup(), body = input();
  const result = await f.submit(account, body, async (_a, b) => ({ status: 202, data: b }), '/api/skill-point');
  assert.equal(await f.submit(account, body, () => { throw Error('duplicate'); }, '/api/skill-point'), result);
  await assert.rejects(f.submit(account, body, async () => ({}), '/api/npc-dialog'), { status: 409 });
});


}
