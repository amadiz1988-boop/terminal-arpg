// Life Director: action permissions by control authority (user decision
// 2026-09-29).
//
// - AUTONOMOUS (a player switched autonomy on): equipment stays the owner's.
//   Life Director never equips, unequips, inserts cards or refines, and may
//   sell, store or withdraw only items explicitly known to be non-equipment.
//   Unknown item kinds are refused (fail closed).
// - WORLD_OWNED (native resident): may manage its own equipment later; until
//   that executor exists the same actions are refused as not implemented.
// This is the Life Director side. The Native control authority fence remains
// the final authority for issuer and epoch; an equipment rule there is tracked
// separately.

export const EQUIPMENT_ACTIONS = new Set(['equip_item', 'unequip_item', 'card_insert', 'service_refine_item']);
export const ITEM_MOVE_ACTIONS = new Set(['service_shop_sell', 'service_storage_deposit', 'service_storage_withdraw']);
export const NON_EQUIPMENT_KINDS = new Set(['CONSUMABLE', 'ETC']);
export const WORLD_OWNED_EQUIPMENT_ENABLED = false;

export function checkAction(authority, command, { worldOwnedEquipment = WORLD_OWNED_EQUIPMENT_ENABLED } = {}) {
  const action = command?.action;
  if (!['AUTONOMOUS', 'WORLD_OWNED'].includes(authority)) return { ok: false, reason: 'AUTHORITY_NOT_OWNED' };
  if (typeof action !== 'string' || !action) return { ok: false, reason: 'ACTION_MISSING' };
  const equipmentTouch = EQUIPMENT_ACTIONS.has(action) ||
    (ITEM_MOVE_ACTIONS.has(action) && !NON_EQUIPMENT_KINDS.has(command.payload?.itemKind));
  if (!equipmentTouch) return { ok: true, reason: null };
  if (authority === 'AUTONOMOUS') return { ok: false, reason: 'EQUIPMENT_RESERVED_FOR_OWNER' };
  return worldOwnedEquipment ? { ok: true, reason: null } : { ok: false, reason: 'WORLD_OWNED_EQUIPMENT_NOT_IMPLEMENTED' };
}
