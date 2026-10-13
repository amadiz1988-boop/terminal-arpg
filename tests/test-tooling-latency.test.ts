import { describe, it, expect } from 'vitest';
import { actionSegments, percentiles, latencyReport, latencyTrend, plainSummary } from '../scripts/lib/test-tooling/latency.mjs';

const sample = (total = 100) => ({ actionId: 'item', name: '使用道具', result: 'SOURCE_PROTOCOL_PASS', evidence: 'SOURCE_CLIENT_MOCK_SERVER',
  marks: { client_send: 0, server_receive: 5, server_response: 60, transport: 61, client_parse: 65, state_update: total } });

describe('G8L-184 segmented latency and deploy-independent trend', () => {
  it('measures the full action and locates an over-budget server stage', () => {
    const report = latencyReport(Array.from({ length: 20 }, (_, index) => sample(index === 19 ? 500 : 100)),
      { thresholds: { serverProcessing: { p95Ms: 50 }, total: { p95Ms: 120 } } });
    expect(report.actions[0].segments.total.p95Ms).toBe(100);
    expect(report.actions[0].segments.total.maxMs).toBe(500);
    expect(report.warnings[0]).toMatchObject({ name: '使用道具', stage: 'serverProcessing', excessMs: 5 });
    expect(actionSegments(sample()).sendToReceive).toBe(5);
  });
  it('never invents server receive/processing timestamps for live HTTP', () => {
    const record = { ...sample(), marks: { client_send: 0, server_receive: null, server_response: null, client_parse: 10, state_update: 15 } };
    const report = latencyReport([record], { mode: 'live' });
    expect(report.actions[0].segments.serverProcessing.p95Ms).toBeNull();
    expect(report.actions[0].notMeasured).toContain('serverProcessing');
    expect(report.actions[0].segments.total.p95Ms).toBe(15);
  });
  it('keeps command confirmation and readback out of the client state-update segment', () => {
    const segments = actionSegments({ ...sample(), marks: { ...sample().marks, command_confirm: 80, authoritative_readback: 90 } });
    expect(segments.commandConfirmation).toBe(15);
    expect(segments.authoritativeReadback).toBe(10);
    expect(segments.stateUpdate).toBe(10);
    expect(segments.total).toBe(100);
  });
  it('warns on regression but keeps mock and live evidence incomparable', () => {
    const previous = latencyReport([sample(100)]), current = latencyReport([sample(160)]);
    const trend = latencyTrend(current, previous);
    expect(trend.result).toBe('REGRESSION_WARNING');
    expect(trend.warnings).toContainEqual(expect.objectContaining({ name: '使用道具', stage: 'total', slowerByMs: 60 }));
    expect(latencyTrend({ ...current, mode: 'live' }, previous).result).toBe('NOT_COMPARABLE');
    expect(latencyTrend(current, { ...previous, timingVersion: 1 }).notComparable)
      .toContainEqual({ name: '使用道具', stage: 'stateUpdate', reason: 'TIMING_BOUNDARY_CHANGED' });
  });
  it('does not turn failed actions or missing measurements into zero latency', () => {
    const report = latencyReport([{ actionId: 'bad', name: '聊天', result: 'FAIL', firstBrokenTransition: 'server_receive', reason: 'not received' }], { thresholds: {} });
    expect(report.result).toBe('FAIL'); expect(report.actions[0].sampleCount).toBe(0);
    expect(percentiles([]).p95Ms).toBeNull();
    expect(() => percentiles([-1])).toThrow('INVALID');
    expect(() => actionSegments({ marks: { client_send: 10, server_receive: 1 } })).toThrow('NON_MONOTONIC');
  });
  it('makes a bounded plain-language page with action, failed stage and slowdown', () => {
    const previous = latencyReport([sample(100)]), current = latencyReport([sample(160)], { thresholds: { total: { p95Ms: 150 } } });
    const protocol = { result: 'INCOMPLETE_COVERAGE', coverage: { covered: 1, total: 4, uncovered: [1, 2, 3] }, productionWrites: 0 };
    const summary = plainSummary(protocol, current, latencyTrend(current, previous));
    expect(summary).toContain('使用道具'); expect(summary).toContain('1／4'); expect(summary).toContain('慢 60.00 ms');
    expect(summary).toContain('源碼測試耗時不代表玩家真實延遲'); expect(summary.split('\n').length).toBeLessThan(30);
  });
  it('shows a failed action beyond the first fifteen instead of hiding it behind passing actions', () => {
    const records = Array.from({ length: 15 }, (_, index) => ({ ...sample(), actionId: String(index), name: `通過${index}` }));
    const report = latencyReport([...records, { actionId: 'last', name: '補給返程失敗', result: 'FAIL',
      firstBrokenTransition: 'state_update', reason: 'route not restored' }]);
    const summary = plainSummary({}, report);
    expect(summary).toContain('補給返程失敗'); expect(summary).toContain('state_update: route not restored');
    expect(summary).toContain('其餘 1 個動作');
  });
});
