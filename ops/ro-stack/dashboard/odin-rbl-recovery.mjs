// G8L-211 16 (treat / recover): Legacy's onRecovery (MapEngine/Main.js:689-717, packet ZC_RECOVERY) for the Odin eye.
// Main.js is a UI/Network engine module and is not in the vendored closure (gen-rbl-vendor ALLOW), so its handler is registered here under
// the same packet through the same hook registry Legacy's own handlers use. The two effect calls are Legacy's, argument for argument:
//   HP: a green number (Damage.TYPE.HEAL) and EF_HPTIME (natural HP regeneration, EffectTable 331, wav _heal_effect) on the hero;
//   SP: a blue number (HEAL | SP) and EF_SPTIME (332) on the hero.
// Left out on purpose: Session.Entity.life += amount and BasicInfo.update (Main.js:699-701,712-716). Sight's `hp` event already carries the
// absolute value, so adding the amount here would count it twice; there is no UI window in the eye.
// The vendor tree is browser-only: its modules are given, never imported (as odin-rbl-feed.mjs).
// StatusProperty.js:17,19; sight-contract §6.2 rec.kind.
export const STATUS = Object.freeze({ HP: 0x05, SP: 0x07 });

export function createRecoveryHandler({ Damage, EffectManager, EffectConst, Session, Renderer }) {
  return function onRecovery(pkt) {
    const hero = Session.Entity;
    if (!hero) return; // rec belongs to the watched character only (contract); nothing to attach to before the stage made it
    if (pkt.varID === STATUS.HP) {
      Damage.add(pkt.amount, hero, Renderer.tick, null, Damage.TYPE.HEAL);
      EffectManager.spam({ effectId: EffectConst.EF_HPTIME, ownerAID: hero.GID });
    } else if (pkt.varID === STATUS.SP) {
      Damage.add(pkt.amount, hero, Renderer.tick, null, Damage.TYPE.HEAL | Damage.TYPE.SP);
      EffectManager.spam({ effectId: EffectConst.EF_SPTIME, ownerAID: hero.GID });
    }
  };
}

// The stage's one call: Legacy's registry gets the handler for ZC_RECOVERY.
export function installRecovery({ hooks, PACKET, ...deps }) {
  hooks.set(PACKET.ZC.RECOVERY, createRecoveryHandler(deps));
}
