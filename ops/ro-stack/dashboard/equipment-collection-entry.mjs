// G8L-300 owns positioning. G8L-298 owns #bagPity and all exchange operations.
export function mountCollectionEntries(card, collection) {
  if (typeof collection?.open !== 'function' || typeof collection.preview !== 'function') return false;
  const doc = card.ownerDocument;
  const foot = doc.getElementById('inventoryTotal')?.closest('.gear-foot');
  if (foot && !doc.getElementById('bagCollection')) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.id = 'bagCollection';
    button.className = 'lg-chip';
    button.textContent = '圖鑑';
    button.onclick = () => collection.open();
    foot.style.flexWrap = 'wrap';
    foot.insertBefore(button, foot.querySelector('#bagPity'));
  }
  card.querySelector('b').textContent = '裝備圖鑑';
  const [book, preview] = card.querySelectorAll('button');
  book.textContent = '裝備圖鑑';
  (preview.querySelector('.lg-rim') || preview).textContent = '一鍵收藏';
  book.onclick = () => collection.open();
  preview.onclick = () => collection.preview();
  return true;
}

// Keep the book mounted behind the exchange. Never treat a receipt as a registration.
export function collectionExchange(host, view) {
  let busy = false;
  return async function visit(equipmentId) {
    if (busy || !Number.isSafeInteger(equipmentId) || equipmentId <= 0 ||
        typeof host.openExchange !== 'function') return;
    busy = true;
    try {
      const returnKey = crypto.randomUUID();
      const saved = view.leave();
      let status = 'UNKNOWN';
      try {
        const result = await host.openExchange({equipmentId, returnKey});
        if (result?.returnKey === returnKey && ['BAG','MAIL','CANCEL'].includes(result.status))
          status = result.status;
      } catch {
        // A lost reply may follow a successful trade. Only the exchange can reconcile it.
      }
      if (!view.current(saved)) return;
      if (status === 'BAG') {
        try { await view.refresh(equipmentId); }
        catch { status = 'REFRESH_FAILED'; }
      }
      if (view.current(saved)) view.restore(saved, status);
    } finally { busy = false; }
  };
}

export function bindCollectionItem(host, button, dialog, locations, route) {
  const collection = host.equipmentCollection;
  let active;
  const visit = collectionExchange(host, {
    leave() {
      const state = {active, scroll: locations.scrollTop, focus: dialog.ownerDocument.activeElement};
      dialog.close();
      return state;
    },
    current(saved) { return saved.active === active && host.equipmentCollection === collection && dialog.isConnected; },
    refresh(id) { return collection.refresh(id); },
    restore(saved, status) {
      dialog.showModal();
      route.textContent = {
        BAG: '已入背包，請確認是否登錄。', MAIL: '已寄信，請先領取附件。',
        UNKNOWN: '兌換結果待確認，請先查看保底收據。', CANCEL: '',
        REFRESH_FAILED: '已入背包，請重開圖鑑查詢收藏資格。',
      }[status];
      if (['BAG','CANCEL'].includes(status)) configure();
      else button.hidden = true;
      (saved.focus?.isConnected && !saved.focus.hidden ? saved.focus : dialog.querySelector('button:not([hidden])'))?.focus({preventScroll:true});
      locations.scrollTop = saved.scroll;
    },
  });
  function configure() {
    const {id, missing} = active;
    button.hidden = true;
    button.onclick = null;
    if (!missing || !collection) return;
    if (collection.canRegister(id)) {
      button.textContent = '預覽收藏';
      button.onclick = () => collection.preview(id);
    } else {
      const offer = collection.exchangeState(id);
      if (!['READY','NEED_CARDS'].includes(offer) || typeof host.openExchange !== 'function') return;
      button.textContent = offer === 'READY' ? '去兌換' : '查看所需卡片';
      button.onclick = () => visit(id);
    }
    button.hidden = false;
  }
  return (id, missing) => { active = {id, missing}; configure(); };
}
