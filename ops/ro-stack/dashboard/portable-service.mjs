/* eslint-disable no-undef -- lastState 是 app.js 的共用變數（畫面目前的狀態） */
// 隨身倉庫、隨身商店的視窗：道具頁的「倉庫」「商店」鈕、世界樹首頁的「整理背包」呼叫 openPortableService('KAFRA' | 'MERCHANT', 'sell'＝先開販賣)。蓋在原本那一頁上，不換頁、不傳送、不停掛機、沒有影片；
// × 、上一頁、完成都回到原本那一頁，按別的分頁就關掉。資料與交易在 portable-session.mjs。
import {PortableStorage, PortableShop, say} from './portable-session.mjs';
import {kafraSurface} from './kafra-surface.mjs';
import {merchantSurface} from './merchant-frozen-ui.mjs';
import {create, openSurface, closeSurface} from './krm-frozen-shared.mjs';
import {holdBack, dropBack} from './service-back.mjs';

const REDRAW_MS = 2000; // a hunting character's bag changes with every kill; the rows on screen follow at this pace, a trade always uses the bag of now
let open = null;

export function openPortableService(kind, mode = 'buy') {
  const game = document.querySelector('#game'), live = () => (typeof lastState === 'undefined' ? null : lastState), charId = Number(live()?.character?.charId);
  if (!game || !Number.isSafeInteger(charId) || charId <= 0 || kind !== 'KAFRA' && kind !== 'MERCHANT') return;
  open?.();
  const life = new AbortController(), {signal} = life, on = (target, type, fn, options) => target.addEventListener(type, fn, {signal, ...options});
  const host = create('div', 'service-entry-host'), hint = create('p', 'svc-note portable-hint'), more = create('div', 'kafra-state portable-more'), moreText = create('p', 'town-service-notice'), again = create('button', 'lg-rim', '更新');
  again.type = 'button'; more.append(moreText, again);
  let scene = null, timer = 0, pressed = false;
  const draw = () => {
    if (!scene) return;
    scene.render(controller.state, controller.snapshot, controller.detail);
    const failed = kind === 'MERCHANT' && controller.staleSnapshot && !controller.busy;
    moreText.textContent = failed ? controller.staleSnapshot.reason : `有 ${controller.missing} 件新撿到的裝備還沒列出來`;
    more.hidden = !failed && !(controller.missing && controller.snapshot?.consistent); again.disabled = controller.busy || Boolean(controller.pending);
  };
  const controller = new (kind === 'KAFRA' ? PortableStorage : PortableShop)({charId, live, update: draw});
  const close = () => {
    if (open !== close) return;
    open = null; life.abort(); clearTimeout(timer); controller.close(); scene = null;
    if (host.contains(document.querySelector('.svc-quiet'))) closeSurface();
    host.remove(); dropBack();
  };
  const own = scope => scope.signal.addEventListener('abort', close, {once: true});
  open = close; game.append(host);
  const options = {quiet: true, leave: close};
  const surface = kind === 'KAFRA' ? kafraSurface(controller, null, {...options, title: '隨身倉庫', say}) : merchantSurface(controller, {...options, mode, title: '隨身商店'});
  const body = surface.querySelector('.svc-body');
  if (kind === 'KAFRA') { hint.textContent = '掛機中拿出來的道具可能會被自動賣掉或存回，要留在身上請上鎖。'; body.prepend(hint); }
  body.prepend(more); scene = surface; openSurface(surface, host); draw();

  // Never redrawn under a finger or while a number is being typed.
  const later = (wait = REDRAW_MS) => { timer ||= setTimeout(() => { timer = 0; if (pressed || surface.contains(document.activeElement) && document.activeElement.matches('input')) later(300); else draw(); }, wait); };
  on(window, 'inventory-state', () => { if (kind === 'KAFRA') controller.applyInventory(); later(); } /* the shop's frame does it itself */);
  on(window, 'native:service', event => controller.flow.notice(event.detail));
  on(surface, 'pointerdown', () => { pressed = true; });
  for (const type of ['pointerup', 'pointercancel']) on(window, type, () => { pressed = false; }, {capture: true});
  on(again, 'click', () => void controller.open());
  on(document, 'click', event => { if (event.target.closest?.('[data-tab]')) close(); }, {capture: true});
  on(window, 'merchant-scope-reset', close); // another character
  own(globalThis.CommandTracking.scope(signal)); // another device took over: every command watch ends
  holdBack(close);
  void controller.open();
}
globalThis.openPortableService = openPortableService;
