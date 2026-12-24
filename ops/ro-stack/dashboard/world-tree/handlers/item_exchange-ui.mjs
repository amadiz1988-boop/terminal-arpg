// World Tree handler item_exchange: content area and result view only.
import {create, itemIcon, displayItem, lateNames} from '../../krm-frozen-shared.mjs';
import {allocate} from './item_exchange.mjs';
export const REASONS = Object.freeze({}); // wording lives in reason-text.json (scope worldTree: ITEM_EXCHANGE_PARAMS_INVALID)
export const REVEAL = Object.freeze({durationMs: 1800});

// One line about one item, written again when its name comes.
function line(tag, itemId, text) {
  const node = create(tag), write = () => { node.textContent = text(displayItem({itemId}).name); };
  write(); lateNames(write)([{itemId}]); return node;
}

export function renderSelection({snapshot}) {
  const node = create('div', 'world-tree-exchange'), options = snapshot?.consistent ? snapshot.options : null;
  if (!options) { node.append(create('span', 'town-service-empty', '等待服務資料')); return {node, selection: () => null}; }
  const row = create('div', 'world-tree-exchange-row');
  row.append(itemIcon({itemId: options.inputItemId}), line('span', options.inputItemId, name => `需要 ${name} × ${options.inputQuantity}（持有 ${options.owned}）`));
  node.append(row);
  const inputs = allocate(options);
  if (!inputs) node.append(create('span', 'town-service-empty', '所需物品不足'));
  return {node, selection: () => inputs ? {inputs} : null,
    describe: selection => line('strong', options.inputItemId, name => `交出 ${name} × ${selection.inputs.reduce((n, l) => n + l.quantity, 0)}`)};
}
export function renderResult(receipt) {
  const node = create('div', 'world-tree-exchange-row');
  node.append(itemIcon({itemId: receipt.resultItemId}), line('strong', receipt.resultItemId, name => `取得：${name} × ${receipt.resultAmount}`));
  return node;
}
