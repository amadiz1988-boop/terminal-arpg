import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  NATIVE_COMBAT_EVENT_TYPES,
  nativeLifeEventLine,
  projectFarmBlocker,
  projectNativeFarmStats,
} from '../../ops/ro-stack/web-observation.mjs';
import {
  dismissFarmNotice,
  farmNoticeFor,
  renderFarmNotice,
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
    renderFarmNotice(root, { eventId: 11, eventType: 'GOAL_BLOCKED', reason: 'STORAGE_FULL', line: 'native text' });
    expect(root.hidden).toBe(false);
    expect(root.dataset.tone).toBe('stop');
    expect(root.title.textContent).toBe('倉庫已滿');
    expect(root.body.textContent).toBe('倉庫已滿且角色超重，掛機已停止。請整理倉庫或背包後再重新開始掛機。');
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
