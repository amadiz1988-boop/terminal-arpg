import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  NATIVE_COMBAT_EVENT_TYPES,
  nativeLifeEventLine,
  projectFarmBlocker,
  projectNativeFarmStats,
  resolveFarmSessionStop,
} from '../../ops/ro-stack/web-observation.mjs';
import {
  dismissFarmNotice,
  farmNoticeFor,
  renderFarmNotice,
  startWithFarmNotice,
} from '../../ops/ro-stack/dashboard/farm-notice.mjs';

const cases = [
  ['STORAGE_FULL', 'STORAGE_FULL', '倉庫已滿，暫停存倉，請整理倉庫'],
  ['GOAL_BLOCKED', 'STORAGE_FULL', '倉庫已滿，掛機已停止，請整理倉庫'],
  ['GOAL_BLOCKED', 'SUPPLY_RETRY_EXHAUSTED', '補給重試已用盡，掛機已停止，請檢查補給設定'],
  ['GOAL_BLOCKED', 'STORAGE_ITEM_REJECTED', '有物品無法存入倉庫，掛機已停止，請檢查背包物品'],
] as const;

function fakeRoot() {
  const title = { textContent: '' };
  const body = { textContent: '' };
  return {
    hidden: true,
    dataset: {} as Record<string, string>,
    title,
    body,
    querySelector: (s: string) => (s === '.farm-notice-title' ? title : body),
  };
}

const farm = (blocker: unknown, active: boolean) => ({
  available: true, active, baseExp: 0, jobExp: 0, kills: 0, deaths: 0, items: [], blocker,
});

describe('G8L-193 Native farm blocker projection', () => {
  it.each(cases)('projects %s/%s to the Native log line', (eventType, reason, message) => {
    expect(NATIVE_COMBAT_EVENT_TYPES).toContain(eventType);
    expect(nativeLifeEventLine({ eventType, facts: { reason, message } })).toBe(message);
    // Fallback text when Native omits facts.message.
    expect(nativeLifeEventLine({ eventType, facts: { reason } })).toBe(message);
    const projected = projectFarmBlocker({ eventId: 7, eventType, facts: JSON.stringify({ reason, message }) }, true);
    expect(projected).toEqual({ eventId: 7, eventType, reason, line: message });
  });

  it('drops unknown reasons and STORAGE_FULL once the farm session ended', () => {
    expect(projectFarmBlocker({ eventId: 1, eventType: 'GOAL_BLOCKED', facts: { reason: 'OTHER' } }, false)).toBeNull();
    expect(projectFarmBlocker({ eventId: 1, eventType: 'STORAGE_FULL', facts: { reason: 'STORAGE_FULL' } }, false)).toBeNull();
    expect(projectFarmBlocker({ eventId: 1, eventType: 'GOAL_BLOCKED', facts: { reason: 'STORAGE_FULL' } }, false)?.reason).toBe('STORAGE_FULL');
  });

  it('always emits farmBlocker (null when clear) so merged client state drops stale hints', () => {
    const blocked = projectNativeFarmStats({}, farm({ eventId: 9, eventType: 'GOAL_BLOCKED', facts: { reason: 'STORAGE_FULL' } }, false), {});
    expect(blocked.farmBlocker?.eventType).toBe('GOAL_BLOCKED');
    // A new FARM_SESSION_STARTED makes the server query return no blocker.
    const restarted = projectNativeFarmStats({}, farm(null, true), {});
    expect(Object.hasOwn(restarted, 'farmBlocker')).toBe(true);
    expect(restarted.farmBlocker).toBeNull();
  });
});

describe('G8L-193 farm notice UI state', () => {
  it('shows the explicit storage-full stop hint on GOAL_BLOCKED STORAGE_FULL', () => {
    const root = fakeRoot();
    renderFarmNotice(root, { eventId: 11, eventType: 'GOAL_BLOCKED', reason: 'STORAGE_FULL', cause: 'OVERWEIGHT', line: 'native text' });
    expect(root.hidden).toBe(false);
    expect(root.dataset.tone).toBe('stop');
    expect(root.title.textContent).toBe('倉庫已滿');
    expect(root.body.textContent).toBe('倉庫已滿且角色超重，掛機已停止。請整理倉庫或背包後再重新開始掛機。');
  });

  it('L1: says bag full, not overweight, when Native reports BAG_FULL', () => {
    const blocker = projectFarmBlocker(
      { eventId: 21, eventType: 'GOAL_BLOCKED', facts: { reason: 'STORAGE_FULL', cause: 'BAG_FULL' } },
      false,
    );
    expect(blocker?.cause).toBe('BAG_FULL');
    const notice = farmNoticeFor(blocker);
    expect(notice?.body).toBe('倉庫已滿且背包已滿，掛機已停止。請整理倉庫或背包後再重新開始掛機。');
    expect(notice?.body).not.toContain('超重');
  });

  it('L1: falls back to neutral text without a known cause (older Native)', () => {
    for (const facts of [{ reason: 'STORAGE_FULL' }, { reason: 'STORAGE_FULL', cause: 'OTHER' }]) {
      const blocker = projectFarmBlocker({ eventId: 22, eventType: 'GOAL_BLOCKED', facts }, false);
      expect(blocker && 'cause' in blocker).toBe(false);
      expect(farmNoticeFor(blocker)?.body).toBe('倉庫已滿，掛機已停止。請整理倉庫或背包後再重新開始掛機。');
    }
  });

  it('shows a light notice on STORAGE_FULL while still farming', () => {
    const root = fakeRoot();
    renderFarmNotice(root, { eventId: 12, eventType: 'STORAGE_FULL', reason: 'STORAGE_FULL' });
    expect(root.hidden).toBe(false);
    expect(root.dataset.tone).toBe('light');
    expect(root.body.textContent).toBe('倉庫已滿，暫停存倉，角色繼續掛機。');
  });

  it('maps STORAGE_ITEM_REJECTED to its own text, not the retry-exhausted text', () => {
    const n = farmNoticeFor({ eventType: 'GOAL_BLOCKED', reason: 'STORAGE_ITEM_REJECTED' });
    expect(n?.title).toBe('物品無法存倉');
    expect(n?.body).not.toContain('補給重試已用盡');
  });

  it('maps SUPPLY_RETRY_EXHAUSTED to its own text', () => {
    expect(farmNoticeFor({ eventType: 'GOAL_BLOCKED', reason: 'SUPPLY_RETRY_EXHAUSTED' })?.title).toBe('補給失敗');
  });

  it('clears on restart: immediate dismiss, then null blocker from the next poll', () => {
    const root = fakeRoot();
    const blocker = { eventId: 13, eventType: 'GOAL_BLOCKED', reason: 'STORAGE_FULL' };
    renderFarmNotice(root, blocker);
    dismissFarmNotice(root, blocker);
    expect(root.hidden).toBe(true);
    renderFarmNotice(root, blocker);
    expect(root.hidden).toBe(true);
    renderFarmNotice(root, null);
    expect(root.hidden).toBe(true);
    // A new Native blocker after the restart shows again.
    renderFarmNotice(root, { ...blocker, eventId: 14 });
    expect(root.hidden).toBe(false);
  });

  it('M2: a rejected start keeps the stop hint; only an accepted start hides it', async () => {
    const root = fakeRoot();
    const blocker = { eventId: 31, eventType: 'GOAL_BLOCKED', reason: 'STORAGE_FULL' };
    renderFarmNotice(root, blocker);
    let hiddenDuringRequest: boolean | null = null;
    // e.g. 409 ownership_conflict: act() resolves false.
    expect(await startWithFarmNotice(root, blocker, async () => ((hiddenDuringRequest = root.hidden), false))).toBe(false);
    expect(hiddenDuringRequest).toBe(false);
    expect(root.hidden).toBe(false);
    renderFarmNotice(root, blocker);
    expect(root.hidden).toBe(false);
    expect(await startWithFarmNotice(root, blocker, async () => true)).toBe(true);
    expect(root.hidden).toBe(true);
    renderFarmNotice(root, blocker);
    expect(root.hidden).toBe(true);
  });

  it('M2: the Start button routes through the success-gated helper', () => {
    const app = readFileSync('ops/ro-stack/dashboard/app.js', 'utf8');
    expect(app).toMatch(/GhostFarmNotice\.start\(\$\('#farmNotice'\), lastState\?\.farmBlocker, \(\) => act\('start'\)\)/);
    expect(app).not.toMatch(/GhostFarmNotice\?\.dismiss\(/);
    const act = app.slice(app.indexOf('async function act(action) {'), app.indexOf('async function resumeOnboarding('));
    expect(act).toContain('return accepted;');
    expect(act.indexOf('accepted = true;')).toBeGreaterThan(act.indexOf('await postAutomation();'));
  });

  it('is wired into the game UI and leaves frozen stylesheets untouched', () => {
    const html = readFileSync('ops/ro-stack/dashboard/index.html', 'utf8');
    expect(html).toContain('id="farmNotice"');
    expect(html).toContain('/farm-notice.css?v=');
    expect(html).toContain('/farm-notice.mjs?v=');
    const changed = execFileSync('git', ['status', '--porcelain', '--', 'ops/ro-stack/dashboard/styles.css', 'ops/ro-stack/dashboard/ro-ui-kit.css'], { encoding: 'utf8' });
    expect(changed.trim()).toBe('');
    const diffVsHead = execFileSync('git', ['diff', '--name-only', 'HEAD', '--', '*styles.css', '*ro-ui-kit.css'], { encoding: 'utf8' });
    expect(diffVsHead.trim()).toBe('');
  });
});

describe('G8L-193 M1 farm session ends on a stopping GOAL_BLOCKED', () => {
  const blocked = (eventId: number, reason: string, occurredAt = 5000) => ({
    eventId: String(eventId), occurredAt: String(occurredAt), eventType: 'GOAL_BLOCKED',
    facts: JSON.stringify({ reason }),
  });
  const stopped = (eventId: number, reason: string, occurredAt = 5001) => ({
    eventId: String(eventId), occurredAt: String(occurredAt), eventType: 'FARM_SESSION_STOPPED',
    facts: JSON.stringify({ baseExp: 700, jobExp: 80, reason }),
  });

  it.each(['STORAGE_FULL', 'STORAGE_ITEM_REJECTED', 'SUPPLY_RETRY_EXHAUSTED'])(
    'older Native: GOAL_BLOCKED %s alone ends the session with end time and reason',
    (reason) => {
      expect(resolveFarmSessionStop([blocked(40, reason)])).toEqual({
        eventId: 40, endedAt: 5000, reason, baseExp: undefined, jobExp: undefined,
      });
    },
  );

  it('newer Native: GOAL_BLOCKED then FARM_SESSION_STOPPED with the same reason is one stop', () => {
    expect(resolveFarmSessionStop([blocked(40, 'STORAGE_FULL'), stopped(41, 'STORAGE_FULL')])).toEqual({
      eventId: 41, endedAt: 5001, reason: 'STORAGE_FULL', baseExp: 700, jobExp: 80,
    });
  });

  it('a later manual stop does not move the end of a blocked session', () => {
    const stop = resolveFarmSessionStop([blocked(40, 'STORAGE_FULL'), stopped(55, 'STOP_COMMAND', 9000)]);
    expect(stop).toMatchObject({ eventId: 40, endedAt: 5000, reason: 'STORAGE_FULL' });
  });

  it('keeps the existing STOP_FARM boundary and ignores non-stopping blocks', () => {
    expect(resolveFarmSessionStop([stopped(50, 'STOP_COMMAND')])).toMatchObject({ eventId: 50, reason: 'STOP_COMMAND' });
    expect(resolveFarmSessionStop([blocked(40, 'SUPPLY_SERVICE_UNAVAILABLE')])).toBeNull();
    expect(resolveFarmSessionStop([])).toBeNull();
  });

  it('readNativeFarmStats reads stopping GOAL_BLOCKED rows as the session end', () => {
    const dashboard = readFileSync('ops/ro-stack/dashboard.mjs', 'utf8');
    const body = dashboard.slice(dashboard.indexOf('async function readNativeFarmStats('), dashboard.indexOf('// --- SERVER_AGENT authoritative read model'));
    expect(body).toContain("(event_type='GOAL_BLOCKED' AND JSON_UNQUOTE(JSON_EXTRACT(facts,'$.reason')) IN ");
    expect(body).toContain('FARM_STOP_BLOCK_REASONS.map(');
    expect(body).toContain('const stop = resolveFarmSessionStop(');
    expect(body).toContain("const active = sessionStatus === 'ACTIVE' && !stopId;");
    expect(body).toContain('stopReason: stop?.reason ?? null,');
  });
});
