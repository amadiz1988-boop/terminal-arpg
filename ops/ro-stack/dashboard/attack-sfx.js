// G8L-226: choose the weapon attack/hit sound profile for the player's normal attacks.
// Order: asset-index weaponType -> item name hint -> remembered profile -> job fallback -> bare hand.
(function (global) {
  'use strict';
  // Katar/Spear/Whip/Book/Knuckle/Revolver/Musical/Huuma: no confirmed sound table or wav in repo data; they use the fallback order.
  const TYPE_PROFILE = Object.freeze({
    dagger: 'dagger', '1hsword': 'sword', '2hsword': 'sword', mace: 'mace', staff: 'rod',
    bow: 'bow', '1haxe': 'axe', '2haxe': 'axe',
  });
  // Novice-line job ids only; second-class jobs have no confirmed default weapon sound.
  const JOB_PROFILE = Object.freeze({ 1: 'sword', 2: 'rod', 3: 'bow', 4: 'mace', 5: 'axe', 6: 'dagger' });
  const NAME_HINTS = Object.freeze([
    [/bow|弓/i, 'bow'], [/axe|斧/i, 'axe'], [/dagger|knife|短劍|匕首/i, 'dagger'],
    [/mace|club|錘|棍/i, 'mace'], [/rod|staff|杖/i, 'rod'], [/sword|falchion|劍/i, 'sword'],
  ]);
  function createWeaponSfxResolver(resolveAsset) {
    let remembered = null;
    return function resolveWeaponProfile(equipment, classId) {
      const items = Array.isArray(equipment) ? equipment : [];
      // An empty list is a transient state (not loaded yet), not proof of bare hands.
      if (!items.length) return remembered ?? JOB_PROFILE[Number(classId)] ?? 'fist';
      const weapon = items.find((item) => item.slot === 'rightHand');
      if (!weapon) return (remembered = 'fist');
      const type = String(weapon.weaponType || resolveAsset?.(weapon)?.weaponType || '').toLowerCase();
      const identity = `${weapon.aegisName ?? ''} ${weapon.name ?? ''}`;
      const key = TYPE_PROFILE[type]
        ?? NAME_HINTS.find(([pattern]) => pattern.test(identity))?.[1]
        ?? remembered ?? JOB_PROFILE[Number(classId)] ?? 'fist';
      return (remembered = key);
    };
  }
  global.GhostIslandAttackSfx = Object.freeze({ createWeaponSfxResolver, TYPE_PROFILE, JOB_PROFILE });
})(globalThis);
