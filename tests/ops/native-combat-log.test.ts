import { describe, expect, it } from 'vitest';
import {
  NATIVE_COMBAT_EVENT_TYPES,
  nativeLifeEventLine,
  parseLifeEventFacts,
} from '../../ops/ro-stack/web-observation.mjs';

describe('native SERVER_AGENT combat log projection', () => {
  it('only lists event types the native Event Ledger actually persists', () => {
    expect([...NATIVE_COMBAT_EVENT_TYPES].sort()).toEqual(
      [
        'FLY_WING_RELOCATED',
        'LOOT_ACQUIRED',
        'MAP_CHANGED',
        'MONSTER_ATTACK',
        'MONSTER_HIT',
        'MONSTER_KILL',
        'MONSTER_TARGET',
        'MONSTER_ZENY',
        'NPC_INTERACTION',
        'SESSION_ENDED',
        'SESSION_STARTED',
      ].sort(),
    );
  });

  it('parses JSON facts defensively', () => {
    expect(parseLifeEventFacts('{"mobId":1002}')).toEqual({ mobId: 1002 });
    expect(parseLifeEventFacts('')).toEqual({});
    expect(parseLifeEventFacts('not json')).toEqual({});
    expect(parseLifeEventFacts({ itemId: 501 })).toEqual({ itemId: 501 });
  });

  it('renders a native MONSTER_KILL into the existing terminal grammar', () => {
    const line = nativeLifeEventLine({
      eventType: 'MONSTER_KILL',
      map: 'prt_fild08',
      facts: { mobId: 1002 },
      mobName: '波利',
    });
    expect(line).toBe('擊倒 波利 (1002)');
    // The Chinese renderer keeps the same monster name and entity identity.
    expect(/^擊倒 (.+?)(?:\s+\(\d+\))?$/.exec(line ?? '')?.[1]).toBe(
      '波利',
    );
  });

  it('falls back to the mob id when no localized name is available', () => {
    expect(
      nativeLifeEventLine({
        eventType: 'MONSTER_KILL',
        facts: { mobId: 1002 },
      }),
    ).toBe('擊倒 怪物 #1002 (1002)');
  });

  it('renders native LOOT_ACQUIRED into the inventory grammar', () => {
    const line = nativeLifeEventLine({
      eventType: 'LOOT_ACQUIRED',
      facts: { itemId: 909, amount: 3 },
      itemName: '傑勒比結晶',
    });
    expect(line).toBe('拾取 傑勒比結晶 (909) × 3');
    expect(
      /^拾取 (.+?) \(\d+\) × (\d+)$/.exec(line ?? '')?.slice(1),
    ).toEqual(['傑勒比結晶', '3']);
  });

  it('renders map and npc facts and ignores unknown event types', () => {
    expect(
      nativeLifeEventLine({ eventType: 'MAP_CHANGED', map: 'prt_fild08' }),
    ).toBe('切換地圖：prt_fild08');
    expect(
      nativeLifeEventLine({
        eventType: 'NPC_INTERACTION',
        facts: { npc: '卡普拉' },
      }),
    ).toBe('與 卡普拉 互動');
    expect(nativeLifeEventLine({ eventType: 'SOMETHING_ELSE' })).toBeNull();
  });

  it('renders native TARGET/ATTACK into the targeting grammar', () => {
    expect(
      nativeLifeEventLine({
        eventType: 'MONSTER_TARGET',
        facts: { mobId: 1002, entityId: 4567, distance: 3 },
        mobName: '波利',
      }),
    ).toBe('鎖定 波利 (4567)');
    expect(
      nativeLifeEventLine({
        eventType: 'MONSTER_ATTACK',
        facts: { mobId: 1002, entityId: 4567 },
        mobName: '波利',
      }),
    ).toBe('攻擊 波利 (4567)');
  });

  it('renders native HIT with entity identity and damage for the float path', () => {
    const line = nativeLifeEventLine({
      eventType: 'MONSTER_HIT',
      facts: {
        mobId: 1002,
        entityId: 4567,
        damage: 42,
        hpBefore: 90,
        hpAfter: 48,
      },
      mobName: '波利',
    });
    expect(line).toBe('攻擊 波利 (4567) 造成 42 傷害');
    // Damage floats keep the native entity identity and damage.
    expect(/^攻擊 (.+?) \((\d+)\)/.exec(line ?? '')?.slice(1)).toEqual([
      '波利',
      '4567',
    ]);
    expect(/造成 (.+) 傷害$/.exec(line ?? '')?.[1]).toBe('42');
  });
});
