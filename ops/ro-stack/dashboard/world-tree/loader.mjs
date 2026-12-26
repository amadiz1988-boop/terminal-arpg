// CI-824-TW World Tree loader: mounts every OPEN generated service through the
// existing service-entry flow. Closed, fee-pending and skeleton services never mount.
import {WORLD_TREE_SERVICES, WORLD_TREE_HANDLERS} from './registry.generated.mjs';
import {availability, WorldTreeServiceController} from './core.mjs';
import {serviceSurface} from './ui.mjs';
import {registerServiceEntry} from '../service-entry.mjs';
import {closeSurface, openSurface} from '../krm-frozen-shared.mjs';

const UI_LOADERS = Object.freeze({
  item_exchange: () => import('./handlers/item_exchange-ui.mjs'),
});
export function loadWorldTreeUi(id) {
  if (!Object.hasOwn(UI_LOADERS, id)) return Promise.reject(new Error(`UNKNOWN_WORLD_TREE_UI_HANDLER:${String(id)}`));
  return UI_LOADERS[id]();
}

export function openServices(services = WORLD_TREE_SERVICES, handlers = WORLD_TREE_HANDLERS) {
  return services.filter(s => availability(s) === 'OPEN' && handlers[s.handlerId]?.HANDLER.status === 'READY');
}
export async function mountWorldTreeServices({services = WORLD_TREE_SERVICES, handlers = WORLD_TREE_HANDLERS,
  loadUi = loadWorldTreeUi, register = registerServiceEntry} = {}) {
  if (typeof document !== 'undefined' && !document.querySelector('link[data-world-tree-css]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet'; link.href = new URL('./ui.css', import.meta.url).href; link.dataset.worldTreeCss = '';
    document.body.append(link); // 同 service-shell.mjs loadStyle：接在頁面自己的樣式後面
  }
  const mounted = [];
  for (const service of openServices(services, handlers)) {
    const ui = await loadUi(service.handlerId);
    let scene;
    const controller = new WorldTreeServiceController({service, handler: handlers[service.handlerId],
      update: (state, snapshot, detail) => { if (scene?.isConnected) scene.render(state, snapshot, detail); }});
    register(service.kind, {close: () => {controller.detach();closeSurface();scene=null;}, mount: ({host, snapshot, isCurrent}) => {
      if (!isCurrent()) return;
      controller.snapshot = snapshot; scene = serviceSurface(controller, ui, service); openSurface(scene, host);
      const generation=controller.generation;
      void controller.resume().catch(error => {if(generation===controller.generation&&isCurrent())controller.pendingVerification(error.message);});
    }});
    mounted.push(service.kind);
  }
  return mounted;
}
if (typeof document !== 'undefined') void mountWorldTreeServices();
