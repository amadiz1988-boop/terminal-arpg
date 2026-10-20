// World Tree handler item_exchange: content area and result view only.
import {create, itemIcon, displayItem} from '../../krm-frozen-shared.mjs';
import {allocate} from './item_exchange.mjs';
export const REASONS = Object.freeze({}); // wording lives in reason-text.json (scope worldTree: ITEM_EXCHANGE_PARAMS_INVALID)
export const REVEAL = Object.freeze({durationMs: 1800});

export function renderSelection({snapshot}) {
  const node = create('div', 'world-tree-exchange'), options = snapshot?.consistent ? snapshot.options : null;
  if (!options) { node.append(create('span', 'town-service-empty', '等待服務資料')); return {node, selection: () => null}; }
  const view = displayItem({itemId: options.inputItemId}), row = create('div', 'world-tree-exchange-row');
  row.append(itemIcon(view), create('span', '', `需要 ${view.name} × ${options.inputQuantity}（持有 ${options.owned}）`));
  node.append(row);
  const inputs = allocate(options);
  if (!inputs) node.append(create('span', 'town-service-empty', '所需物品不足'));
  return {node, selection: () => inputs ? {inputs} : null,
    describe: selection => create('strong', '', `交出 ${view.name} × ${selection.inputs.reduce((n, l) => n + l.quantity, 0)}`)};
}
export function renderResult(receipt) {
  const view = displayItem({itemId: receipt.resultItemId}), node = create('div', 'world-tree-exchange-row');
  node.append(itemIcon(view), create('strong', '', `取得：${view.name} × ${receipt.resultAmount}`));
  return node;
}
