import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';

// Independent expectations: roBrowserLegacy EntityAction.js:159-174 (ACT index = action * 8: READYFIGHT 4, ATTACK1 5, ATTACK2 10, ATTACK3 11)
// and DB/Jobs/WeaponAction.js:17-45 (NOVICE female SHORTSWORD 2, male SHORTSWORD 1, male SWORD 2; NONE 0).
const READYFIGHT = 32, ATTACK1 = 40, ATTACK2 = 80, ATTACK3 = 88;
const SHORTSWORD = 1, SWORD = 2, NONE = 0;

describe('attack plays Legacy ATTACK1/2/3, never READYFIGHT', () => {
  it('all three pack contracts map attack to ATTACK1 and carry ATTACK2/3 groups', async () => {
    const browser = await import('../../ops/ro-stack/dashboard/appearance-pack.mjs');
    const builder = await import('../../scripts/lib/ro-appearance-pack.mjs');
    for (const groups of [browser.PROFILE.groups, builder.PROFILE.groups, builder.GROUPS]) {
      expect(groups.attack).not.toBe(READYFIGHT);
      expect(groups).toMatchObject({ attack: ATTACK1, attack2: ATTACK2, attack3: ATTACK3 });
    }
  });

  it.each([
    ['novice female shortsword', { job: 0, sex: 0, weaponType: SHORTSWORD }, 'attack3'],
    ['novice male shortsword', { job: 0, sex: 1, weaponType: SHORTSWORD }, 'attack2'],
    ['novice male sword', { job: 0, sex: 1, weaponType: SWORD }, 'attack3'],
    ['novice bare hands', { job: 0, sex: 1, weaponType: NONE }, 'attack'],
    ['unknown job', { job: 99999, sex: 1, weaponType: SWORD }, 'attack'],
    ['unlisted weapon type', { job: 0, sex: 1, weaponType: 99 }, 'attack'],
    ['unknown sex', { job: 0, sex: undefined, weaponType: SWORD }, 'attack'],
  ])('%s', async (_name, input, group) => {
    const { attackGroupFor } = await import('../../ops/ro-stack/dashboard/appearance-attack-group.mjs');
    expect(attackGroupFor(input as never)).toBe(group);
  });

  it('appearanceAction only rewrites attack and follows the equipped weapon', async () => {
    const { appearanceAction } = await import('../../ops/ro-stack/dashboard/appearance-paperdoll.mjs');
    const lookApi = { lookAsset: (kind: string, value: number) => (kind === 'weapon' ? { weaponType: SHORTSWORD } : { spriteId: value }) };
    const look = (weapon: number, sex: number) => ({ job: 0, hair: 0, weapon, shield: 0, headBottom: 0, headTop: 0, headMid: 0, hairColor: 0, clothesColor: 0, robe: 0, sex, body: 0 });
    expect(appearanceAction(look(1201, 1), lookApi, 'attack')).toBe('attack2');
    expect(appearanceAction(look(1201, 0), lookApi, 'attack')).toBe('attack3');
    expect(appearanceAction(look(0, 1), lookApi, 'attack')).toBe('attack');
    for (const action of ['stand', 'walk', 'sit']) expect(appearanceAction(look(1201, 1), lookApi, action)).toBe(action);
  });

  it('the generated table matches docs/ro-asset-index/weapon-action.json', () => {
    expect(() => execFileSync(process.execPath, ['scripts/generate-appearance-attack-group.mjs', '--check'], { stdio: 'pipe' })).not.toThrow();
  });
});
