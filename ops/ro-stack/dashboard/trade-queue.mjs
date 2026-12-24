// Native takes one bag row per command, so a list goes out one after another: the next one only after the last one is confirmed and the pushed bag has refreshed the
// rows (the same order as the merchant's 多選, merchant-frozen-ui.mjs pump). A refusal or an unsure result stops the rest; nothing is sent twice.
//   const queue = createTradeQueue({controller, say(code) -> 中文, rowOf(line) -> the current row | null, submit(line, row) -> Promise, changed(queue)});
//   queue.start(lines); then queue.step() on every update of the controller.
export function createTradeQueue({controller, rowOf, submit, changed = () => {}, say = code => code}) {
  let lines = [], waiting = null;
  const queue = {
    total: 0, done: 0, left: 0, running: false, reason: '', doneLines: [],
    start(list) {
      if (queue.running || !list.length) return false;
      lines = [...list]; waiting = null;
      Object.assign(queue, {total: lines.length, done: 0, left: lines.length, running: true, reason: '', doneLines: []});
      queue.step(); return true;
    },
    // Ends here, for good: the list lives in this object only, so nothing continues after a close, a lost connection or a reload. A trade already on its way is Native's:
    // the controller asks for the result of that same commandId, it never sends it again.
    stop(reason, sent = Boolean(waiting)) {
      if (!queue.running) return;
      lines = []; waiting = null; queue.running = false; queue.reason = sent ? `${reason}，送出中的那一種以背包為準` : reason; changed(queue);
    },
    step() {
      if (!queue.running) return;
      if (waiting) {
        if (controller.state === 'CONFIRMED') { queue.done++; queue.left--; queue.doneLines.push(waiting); waiting = null; changed(queue); }
        else if (controller.state === 'REJECTED') return queue.stop(`${waiting.item?.name ? `「${waiting.item.name}」` : ''}${text(controller.detail) || '伺服器沒有接受'}`, false);
        else if (['UNCERTAIN', 'CLOSED', 'CHECKING'].includes(controller.state)) return queue.stop('伺服器太久沒回覆');
        else return;
      }
      if (!lines.length) { queue.running = false; changed(queue); return; }
      if (controller.busy || controller.pending || controller.stateLoading || controller.categoryLoading) return;
      const line = lines[0], row = rowOf(line);
      if (row && row.inventoryGeneration !== undefined && row.inventoryGeneration !== controller.snapshot?.inventoryGeneration) return; // the pushed bag is still on its way
      if (!row) return queue.stop('背包內容變了，請重新打開清單');
      if (line.unitPrice !== undefined && row.unitPrice !== line.unitPrice) return queue.stop('價格變了，請重新打開清單');
      lines.shift(); waiting = line;
      Promise.resolve().then(() => submit(line, row)).then(sent => { if (sent === false && waiting === line) queue.stop('現在不能交易，請稍後再試', false); },
        error => { if (waiting === line) queue.stop(text(error?.message) || '送出失敗', false); });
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
