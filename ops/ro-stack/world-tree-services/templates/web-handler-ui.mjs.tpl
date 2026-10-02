@template web-handler-ui@1
{{stamp}}
// World Tree handler {{handlerId}}: content area and result view only. The shared
// shell (../ui.mjs) owns fee preview, confirm, processing, reveal/skip and errors.
import {create} from '../../krm-frozen-shared.mjs';
export const REASONS = Object.freeze({});
export const REVEAL = Object.freeze({durationMs: 0}); // set >0 for a skippable reveal
export function renderSelection() {
  const node = create('div', 'world-tree-exchange');
  node.append(create('span', 'town-service-empty', '服務尚未實作'));
  return {node, selection: () => null, describe: () => null};
}
export function renderResult() { return create('span', '', ''); }
