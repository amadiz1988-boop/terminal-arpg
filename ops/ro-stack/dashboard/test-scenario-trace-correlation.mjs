import assert from 'node:assert/strict';
import { createScenarioTraceCorrelation, scenarioTraceIdFrom } from './scenario-trace-correlation.mjs';

let checks = 0;
const check = (fn) => { fn(); checks += 1; };
const commandA = '11111111-1111-4111-8111-111111111111';
const commandB = '22222222-2222-4222-8222-222222222222';
const commandC = '33333333-3333-4333-8333-333333333333';

check(() => assert.equal(scenarioTraceIdFrom({ headers: { 'x-scenario-trace-id': 'scenario-merchant-buy-abc12345' } }), 'scenario-merchant-buy-abc12345'));
check(() => assert.equal(scenarioTraceIdFrom({ headers: { 'x-scenario-trace-id': 'bad id with spaces' } }), null));
check(() => assert.equal(scenarioTraceIdFrom({ headers: {} }), null));

let clock = 1_000;
const lines = [];
const store = createScenarioTraceCorrelation({ maxEntries: 2, ttlMs: 500, now: () => clock, log: (line) => lines.push(line) });
check(() => assert.equal(store.record({ traceId: 'scenario-a-12345678', commandId: commandA.toUpperCase(), charId: 7, action: 'service_shop_buy' }), 'scenario-a-12345678'));
check(() => assert.equal(store.lookup(commandA).traceId, 'scenario-a-12345678'));
check(() => assert.match(lines[0], /SCENARIO_TRACE_COMMAND trace=scenario-a-12345678 command=11111111/));
check(() => assert.equal(store.record({ traceId: null, commandId: commandB }), null));
check(() => assert.equal(store.record({ traceId: 'scenario-b-12345678', commandId: 'not-a-uuid' }), null));
store.record({ traceId: 'scenario-b-12345678', commandId: commandB });
store.record({ traceId: 'scenario-c-12345678', commandId: commandC });
check(() => assert.equal(store.lookup(commandA), null, 'oldest entry evicted at maxEntries'));
check(() => assert.equal(store.size(), 2));
clock += 600;
check(() => assert.equal(store.lookup(commandB), null, 'entries expire after ttl'));
check(() => assert.equal(store.size(), 0));
console.log('SCENARIO_TRACE_CORRELATION_TEST_PASS checks=' + checks);
