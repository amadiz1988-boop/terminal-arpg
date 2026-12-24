// A list goes out in commands of up to `most()` rows (Native's batchMax; 1 for a server without it), one after another: the next one only after the last one is confirmed
// and the pushed bag has refreshed the rows (the same order as the merchant's 多選, merchant-frozen-ui.mjs pump). A refusal that is about one item (REFUSED_ITEM) skips that
// item and goes on, `skipped` says which and why; any other refusal or an unsure result stops the rest. Nothing that moved is sent twice.
// controller.stoppedAt {index | inventoryIndex, reason} names the row of a command of several that Native stopped at. A refused command moved nothing; without a row
// named it was the first when Native goes in order (inOrder: the storage), else the command is sent again in halves until the item is alone.
//   const queue = createTradeQueue({controller, say(code) -> 中文, rowOf(line, taken) -> the current row | null, submit([{row, quantity}]) -> Promise, changed(queue)});
//   queue.start(lines); then queue.step() on every update of the controller.
const REFUSED_ITEM = new Set(['STORAGE_ITEM_REJECTED', 'STORAGE_ADMISSION_REJECTED', 'STORAGE_STACK_FULL', 'STORAGE_EQUIPPED_ITEM_REJECTED', 'SELL_RESTRICTED_OR_INVALID', 'ITEM_LOCKED']);
export function createTradeQueue({controller, rowOf, submit, changed = () => {}, say = code => code, most = () => 1, inOrder = false}) {
  let lines = [], waiting = null, slots = [], half = Infinity;
  const queue = {
    total: 0, done: 0, left: 0, sending: 0, running: false, reason: '', doneLines: [], skipped: [],
    start(list) {
      if (queue.running || !list.length) return false;
      lines = [...list]; waiting = null; half = Infinity;
      Object.assign(queue, {total: lines.length, done: 0, left: lines.length, running: true, reason: '', doneLines: [], skipped: []});
      queue.step(); return true;
    },
    // Ends here, for good: the list lives in this object only, so nothing continues after a close, a lost connection or a reload. A trade already on its way is Native's:
    // the controller asks for the result of that same commandId, it never sends it again.
    stop(reason, sent = Boolean(waiting)) {
      if (!queue.running) return;
      const count = waiting?.length;
      lines = []; waiting = null; queue.running = false; queue.reason = sent ? `${reason}，送出中的那${count > 1 ? ` ${count} ` : '一'}種以背包為準` : reason; changed(queue);
    },
    step() {
      if (!queue.running) return;
      if (waiting) {
        const at = controller.stoppedAt, refused = controller.state === 'REJECTED', code = at?.reason ?? controller.detail;
        let stuck = at ? slots.indexOf(at.index ?? at.inventoryIndex) : -1; if (stuck < 0 && refused && (waiting.length === 1 || inOrder && REFUSED_ITEM.has(code))) stuck = 0;
        const named = waiting[stuck], why = () => `${named?.item?.name ? `「${named.item.name}」` : ''}${text(code) || '伺服器沒有接受'}`;
        if (controller.state === 'CONFIRMED' || refused) {
          const sent = waiting, moved = refused ? [] : at ? sent.slice(0, Math.max(0, stuck)) : sent; waiting = null;
          queue.done += moved.length; queue.left -= moved.length; queue.doneLines.push(...moved);
          if (at || refused) {
            if (!REFUSED_ITEM.has(code) || !named && !refused) return queue.stop(why(), false);
            if (named) { queue.skipped.push({line: named, reason: text(code) || '伺服器沒有接受'}); queue.left -= 1; half = Infinity; } else half = Math.ceil(sent.length / 2);
            lines = [...sent.filter(line => line !== named && !moved.includes(line)), ...lines];
          }
          changed(queue);
        }
        else if (['UNCERTAIN', 'CLOSED', 'CHECKING'].includes(controller.state)) return queue.stop('伺服器太久沒回覆');
        else return;
      }
      if (!lines.length) { queue.running = false; changed(queue); return; }
      if (controller.busy || controller.pending || controller.stateLoading || controller.categoryLoading) return;
      const taken = new Set(), send = lines.slice(0, Math.min(half, Math.max(1, most() || 1))).filter((line, i, all) => line.storId === all[0].storId); // one command, one storage
      for (const line of send) {
        const row = rowOf(line, taken);
        if (row && row.inventoryGeneration !== undefined && row.inventoryGeneration !== controller.snapshot?.inventoryGeneration) return; // the pushed bag is still on its way
        if (!row) return queue.stop('背包內容變了，請重新打開清單');
        if (line.unitPrice !== undefined && row.unitPrice !== line.unitPrice) return queue.stop('價格變了，請重新打開清單');
        taken.add(row);
      }
      lines = lines.filter(line => !send.includes(line)); waiting = send; queue.sending = send.length;
      slots = [...taken].map(row => row.storageIndex ?? row.inventoryIndex); if (send.length > 1) changed(queue);
      Promise.resolve().then(() => submit([...taken].map((row, i) => ({row, quantity: Math.min(send[i].quantity, row.amount)}))))
        .then(sent => { if (sent === false && waiting === send) queue.stop('現在不能交易，請稍後再試', false); },
          error => { if (waiting === send) queue.stop(text(error?.message) || '送出失敗', false); });
    },
  };
  // A reason the player can read: Native's codes are English.
  const text = code => { const value = typeof code === 'string' ? say(code) : ''; return /[\u4e00-\u9fff]/.test(value) ? value : ''; };
  return queue;
}

// The player went away or the connection was lost (app.js shows #connectionLock every time): stop at what is done. Returns the clean-up.
export function stopWhenAway(queue) {
  const lock = document.querySelector('#connectionLock'), away = () => { if (document.hidden) queue.stop('你離開了畫面'); };
  const seen = lock && new MutationObserver(() => { if (!lock.classList.contains('hidden')) queue.stop('連線中斷'); });
  seen?.observe(lock, {attributes: true, attributeFilter: ['class']});
  document.addEventListener('visibilitychange', away);
  return () => { seen?.disconnect(); document.removeEventListener('visibilitychange', away); };
}
