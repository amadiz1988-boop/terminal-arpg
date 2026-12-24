// 轉蛋、拍賣的舊網址（/poc/…/live.html?machine=3、?day=2、?tab=mail）轉到 /?service=gacha&machine=3：進到遊戲後替玩家按一次那張卡片。
const SERVICES = ['gacha', 'auction'], FIELDS = ['machine', 'page', 'day', 'tab'];
const params = new URLSearchParams(globalThis.location?.search ?? '');
let linked = SERVICES.includes(params.get('service')) ? params.get('service') : null;
const query = new URLSearchParams(FIELDS.filter(name => params.has(name)).map(name => [name, params.get(name)])).toString();
if (linked) {
  for (const name of ['service', ...FIELDS]) params.delete(name);
  history.replaceState(history.state, '', location.pathname + (params.size ? '?' + params : '') + location.hash);
  const service = linked;
  window.addEventListener('native:state', () => document.querySelector(`[data-world-tree-service="${service}"]`)?.click(), {once: true}); // 角色的第一份狀態到了，才有身分可以開服務
}
// 那張卡片要用的參數，用一次；null：不是從舊網址來的。
export function takeLink(service) {
  if (linked !== service) return null;
  linked = null; return query;
}
