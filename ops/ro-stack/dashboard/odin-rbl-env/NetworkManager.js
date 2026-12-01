// G8L-211 B1 hand shell for Network/NetworkManager.js: only the hookPacket registry survives. Legacy's own handlers register
// themselves (EntityEngine / SkillEngine), and the adapter calls them directly with a packet object (no binary encoding).
export const hooks = new Map();
const Network = {
  hookPacket(packet, callback) { hooks.set(packet, callback); },
  sendPacket() {},
  send() {},
  setPing() {},
  close() {},
};
export default Network;
