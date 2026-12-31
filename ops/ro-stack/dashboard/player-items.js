// G8L-211 M3: item icons, card preview and card merge dialog, inventory list, moved verbatim from app.js (declarations only).
// Classic script loaded right before app.js and listed before it in scripts/lib/player-page-source.mjs; every top-level
// statement (wiring, timers, boot) stays in app.js, so nothing runs in a new order. Functions read app.js state when called.
function createItemIcon(item, preResolved = null) {
  const holder = document.createElement('span');
  holder.className = 'item-icon item-icon-fallback item-icon-missing';
  holder.textContent = '?';
  holder.dataset.itemIconStatus = 'missing';
  holder.title = `圖示待補：${localizedItemDisplayName(item)}`;
  holder.setAttribute('aria-hidden', 'true');
  const resolved = preResolved ?? window.roAssetResolver?.resolveItemAsset(item);
  // Legacy InventoryCommon.js:796 selects the icon separately from item details.
  const source = window.roAssetResolver?.resolveItemIcon?.(item.itemId);
  holder.title = roAssetTooltip(resolved, item);
  holder.dataset.assetDiagnostic = resolved?.diagnosticCode ?? '';
  if (!source) return holder;
  const image = document.createElement('img');
  image.src = source;
  image.alt = '';
  image.onload = () => {
    holder.classList.add('item-icon-loaded');
    holder.classList.remove('item-icon-missing');
    holder.dataset.itemIconStatus = 'loaded';
  };
  image.onerror = () => {
    holder.classList.add('item-icon-missing');
    holder.dataset.itemIconStatus = 'load-error';
    image.remove();
  };
  holder.append(image);
  return holder;
}
// Cards that go into gear. A TW monster card (cardSet 'tw') fits none: it is looked at, stored, traded and sold like a card, never inserted.
function verifiedCardArt(resolved) {
  const asset =
    resolved?.asset?.assetRole === 'card-art' ? resolved.asset : resolved?.cardArt;
  if (
    resolved?.category !== 'card' ||
    resolved?.assetStatus !== 'ready' ||
    asset?.verified !== true ||
    asset?.assetRole !== 'card-art' ||
    Number(asset.sourceWidth) < 300 ||
    Number(asset.sourceWidth) * 4 !== Number(asset.sourceHeight) * 3 ||
    !asset.webPath
  )
    return null;
  return {
    source: asset.webPath,
    tile: resolved.tileArt ?? asset.webPath, // a list cell: a TW card has its own small file, an RO card only the one
    width: Number(asset.sourceWidth) || 300,
    height: Number(asset.sourceHeight) || 400,
  };
}

// Description art priority for the shared detail panel: original collection
// art, then card illustration, then the bounded inventory-icon fallback.
function descriptionArtOf(resolved) {
  const collectionArt = resolved?.collectionArt;
  if (
    collectionArt?.verified === true &&
    collectionArt?.assetRole === 'collection-art' &&
    collectionArt.webPath
  )
    return { asset: collectionArt, role: 'collection-art' };
  const cardArt = resolved?.cardArt ?? (resolved?.asset?.assetRole === 'card-art' ? resolved.asset : null);
  if (cardArt?.verified === true && cardArt?.assetRole === 'card-art' && cardArt.webPath)
    return { asset: cardArt, role: 'card-art' };
  const icon = resolved?.asset;
  if (icon?.webPath) return { asset: icon, role: icon.assetRole ?? 'item-icon' };
  return null;
}
function attachCardArtPreviewData(node, item, resolved) {
  const art = verifiedCardArt(resolved);
  if (!art) return null;
  const name = localizedItemDisplayName(item);
  node.dataset.cardArtSource = art.source;
  node.dataset.cardArtName = name;
  node.dataset.cardArtItemId = String(resolved.itemId ?? item.itemId ?? '');
  node.dataset.cardArtWidth = String(art.width);
  node.dataset.cardArtHeight = String(art.height);
  node.dataset.itemAssetRole = 'card-art';
  node.dataset.itemDescription = resolved.description ?? item.description ?? '';
  node.dataset.itemCategory = item.category ?? resolved.category ?? 'card';
  node.dataset.itemBinId = item.binId ?? '';
  node.dataset.itemKey = item.itemKey ?? '';
  node.dataset.itemAction = item.category === 'card' && item.mergeable !== false ? 'card' : '';
  node.__roItemDetail = { item, resolved };
  return art;
}
function attachItemDetailData(node, item, resolved) {
  // An item the catalog does not know still has its icon and its description by ID; with no picture at all the window still opens, for the bag shows no names.
  const icon = !descriptionArtOf(resolved) && window.roAssetResolver?.resolveItemIcon?.(item.itemId);
  if (icon) resolved = { ...resolved, asset: { webPath: icon } };
  const art = descriptionArtOf(resolved), asset = art?.asset;
  node.dataset.cardArtSource = asset?.webPath ?? '';
  node.dataset.cardArtName = localizedItemDisplayName(item);
  node.dataset.cardArtItemId = String(resolved?.itemId ?? item.itemId ?? '');
  node.dataset.cardArtWidth = String(Number(asset?.sourceWidth) || 32);
  node.dataset.cardArtHeight = String(Number(asset?.sourceHeight) || 32);
  node.dataset.itemAssetRole = art?.role ?? '';
  node.dataset.itemDescription = resolved?.description ?? item.description ?? '';
  node.dataset.itemCategory = item.category ?? resolved?.category ?? '';
  node.dataset.itemBinId = item.binId ?? '';
  node.dataset.itemKey = item.itemKey ?? '';
  node.dataset.itemAction =
    item.category === 'card' && item.mergeable !== false
      ? 'card'
      : item.category === 'equipment'
        ? item.equipped ? 'unequip' : item.canEquip === false ? '' : 'equip'
        : item.usable ? 'use' : '';
  node.__roItemDetail = { item, resolved };
  return asset ?? null;
}

// Any item icon in a service: data-detail-item="ID", or the whole row in __detailItem. Looked up only when it is pointed at or tapped.
// An icon inside a button belongs to that button (picking a cell); [data-no-detail] keeps a whole area out.
function armDetailItem(target) {
  const node = target.closest?.('[data-detail-item]');
  if (!node || node.closest('button, [data-no-detail]')) return null;
  if (node.__roItemDetail) return node;
  const itemId = Number(node.dataset.detailItem), item = node.__detailItem ?? { itemId };
  if (!attachItemDetailData(node, { ...item, name: item.name ?? node.dataset.detailName ?? localizedItemDisplayName({ itemId }) }, window.roAssetResolver?.resolveItemAsset(item))) return null;
  node.dataset.itemAction = '';
  return node;
}

function cardArtTouchMode() {
  return matchMedia('(hover: none), (pointer: coarse), (max-width: 650px)').matches;
}

function cardArtPreviewSourceNode(target) {
  return target instanceof Element
    ? target.closest('[data-card-art-source]')
    : null;
}

function positionCardArtPreview(anchor) {
  const panel = $('#cardArtPreviewPanel');
  if (!panel || !anchor) return;
  const anchorRect = anchor.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  const gap = 8;
  const fitsRight = anchorRect.right + gap + panelRect.width <= innerWidth - 8;
  const left = fitsRight
    ? anchorRect.right + gap
    : Math.max(8, anchorRect.left - panelRect.width - gap);
  const top = Math.max(
    8,
    Math.min(anchorRect.top, innerHeight - panelRect.height - 8),
  );
  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
}

function openCardArtPreview(anchor, forceMobile = cardArtTouchMode()) {
  const sourceNode = cardArtPreviewSourceNode(anchor);
  const preview = $('#cardArtPreview');
  if (!sourceNode || !preview) return;
  clearTimeout(cardArtPreviewHideTimer);
  cardArtPreviewAnchor = sourceNode;
  const detail = sourceNode.__roItemDetail ?? {
    item: {
      itemId: sourceNode.dataset.cardArtItemId,
      name: sourceNode.dataset.cardArtName,
      description: sourceNode.dataset.itemDescription,
    },
    resolved: {
      itemId: sourceNode.dataset.cardArtItemId,
      name: sourceNode.dataset.cardArtName,
      description: sourceNode.dataset.itemDescription,
      asset: sourceNode.dataset.cardArtSource
        ? {
            webPath: sourceNode.dataset.cardArtSource,
            assetRole: sourceNode.dataset.itemAssetRole,
            sourceWidth: Number(sourceNode.dataset.cardArtWidth) || undefined,
            sourceHeight: Number(sourceNode.dataset.cardArtHeight) || undefined,
            verified: true,
          }
        : null,
    },
  };
  const roItemDetail = window.RoOriginalUiKit?.RoItemDetail;
  const detailItem = {
    ...(detail.item ?? {}),
    amount:
      detail.item?.amount ??
      (Number.isFinite(Number(sourceNode.dataset.itemAmount))
        ? Number(sourceNode.dataset.itemAmount)
        : undefined),
  };
  const model = roItemDetail?.buildModel(detailItem, detail.resolved);
  if (model) roItemDetail.render(preview, model);
  // Description = the iteminfo-backed zh-Hant lines by ID (Legacy ItemInfo.js:264); no answer keeps the catalog text or the fallback line.
  if (model && window.roAssetResolver)
    void roItemDetail.loadIndexedDescription(preview, model, (id) => window.roAssetResolver.loadItemDescription(id),
      () => cardArtPreviewAnchor === sourceNode && !preview.classList.contains('hidden'));
  const cardSlots = equipmentCardSlots(detailItem, detail.resolved);
  const title = $('#itemDetailName');
  if (title && detailItem.category === 'equipment')
    paintCardedEquipmentName(title, detailItem, cardSlots);
  paintInsertedCards(detailItem, cardSlots);
  globalThis.showWornComparison?.(detail, sourceNode, forceMobile); // against what is worn, further down this file; no arguments: put away
  const actionButton = $('#cardArtPreviewAction');
  const fallbackAction = sourceNode.dataset.blockedReason
    ? ''
    : sourceNode.dataset.action || '';
  const action = sourceNode.dataset.itemAction || fallbackAction;
  actionButton.classList.toggle('hidden', !action);
  actionButton.dataset.itemAction = action;
  const actionLabel = action === 'card'
    ? '插入卡片'
    : action === 'equip' || action === 'unequip'
      ? globalThis.wearWord?.(detail.item) ?? (action === 'equip' ? '穿上' : '卸下')
      : '使用道具';
  actionButton.textContent = actionLabel;
  actionButton.setAttribute('aria-label', actionLabel);
  actionButton.title = actionLabel;
  actionButton.disabled = false;
  if (sourceNode.matches('.equip-slot') && !action) {
    const lock = $('#cardArtPreviewLock');
    lock?.classList.add('hidden');
    if (lock) lock.onclick = null;
  } else globalThis.paintItemLockKey?.(detail.item); // item-lock.mjs
  globalThis.paintWardrobeKey?.(detail.item); // wardrobe-bag.mjs
  preview.classList.toggle('mobile', forceMobile);
  preview.classList.toggle('anchored', !forceMobile);
  preview.classList.toggle('actionable', Boolean(action));
  preview.classList.remove('hidden');
  preview.setAttribute('role', forceMobile || action ? 'dialog' : 'tooltip');
  if (forceMobile) {
    // A sheet from below, not a modal: the list above it stays usable, the next item changes what it shows.
    if (document.activeElement !== $('#cardArtPreviewClose')) cardArtPreviewReturnFocus = document.activeElement;
    $('#cardArtPreviewClose')?.focus({ preventScroll: true });
  } else {
    positionCardArtPreview(sourceNode.closest('.inventory-item') ?? sourceNode);
  }
}

function closeCardArtPreview({ restoreFocus = true } = {}) {
  const preview = $('#cardArtPreview');
  if (!preview || preview.classList.contains('hidden')) return;
  const wasMobile = preview.classList.contains('mobile');
  preview.classList.add('hidden');
  preview.classList.remove('mobile', 'anchored');
  $('#cardArtPreviewImage').removeAttribute('src');
  globalThis.showWornComparison?.();
  cardArtPreviewAnchor = null;
  if (wasMobile && restoreFocus && cardArtPreviewReturnFocus instanceof HTMLElement)
    cardArtPreviewReturnFocus.focus({ preventScroll: true });
  cardArtPreviewReturnFocus = null;
}

function scheduleCardArtPreviewClose() {
  clearTimeout(cardArtPreviewHideTimer);
  cardArtPreviewHideTimer = setTimeout(
    () => closeCardArtPreview({ restoreFocus: false }),
    90,
  );
}

function setupCardArtPreview() {
  // G8L-211 U2: a tap waits out the 240 ms double-click window on touch too; a second tap on the same slot inside it is that
  // slot's double-click (Legacy InventoryCommon.js:252-256 dblclick → use/equip), not a tap on the detail popup's mask.
  let inventoryTapSlot = null;
  const openInventoryDetail = (source) => {
    clearTimeout(inventoryItemClickTimer);
    const slot = source.closest('.inventory-item, .equip-slot') ?? source;
    if (cardArtTouchMode() && inventoryTapSlot === slot) {
      inventoryTapSlot = null;
      slot.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      return;
    }
    inventoryTapSlot = slot;
    inventoryItemClickTimer = setTimeout(() => {
      inventoryTapSlot = null;
      openCardArtPreview(source, true);
    }, 240);
  };
  // Before the row it sits in: the icon explains, the rest of the row buys, picks or opens.
  document.addEventListener('pointerover', (event) => armDetailItem(event.target), true);
  document.addEventListener('click', (event) => {
    const node = armDetailItem(event.target);
    if (!node) return;
    event.preventDefault();
    event.stopPropagation();
    openCardArtPreview(node, cardArtTouchMode());
  }, true);
  document.addEventListener('pointerover', (event) => {
    if (cardArtTouchMode() || $('#cardArtPreview')?.classList.contains('mobile')) return;
    const source = cardArtPreviewSourceNode(event.target);
    if (source && source !== cardArtPreviewAnchor) openCardArtPreview(source, false);
  });
  document.addEventListener('pointerout', (event) => {
    if (cardArtTouchMode() || $('#cardArtPreview')?.classList.contains('mobile')) return;
    const source = cardArtPreviewSourceNode(event.target);
    const panel = $('#cardArtPreviewPanel');
    if (panel?.contains(event.relatedTarget)) {
      clearTimeout(cardArtPreviewHideTimer);
      return;
    }
    if (!source || source.contains(event.relatedTarget)) return;
    scheduleCardArtPreviewClose();
  });
  $('#cardArtPreviewPanel')?.addEventListener('pointerover', () => {
    clearTimeout(cardArtPreviewHideTimer);
  });
  document.addEventListener('focusin', (event) => {
    if (!cardArtTouchMode() && event.target.closest?.('.card-art-trigger'))
      openCardArtPreview(event.target, false);
  });
  document.addEventListener('focusout', (event) => {
    if (!cardArtTouchMode() && event.target.closest?.('.card-art-trigger'))
      scheduleCardArtPreviewClose();
  });
  document.addEventListener('click', (event) => {
    const trigger = event.target.closest?.('.card-art-trigger');
    if (trigger) {
      event.preventDefault();
      event.stopPropagation();
      if (trigger.closest('.inventory-item')) openInventoryDetail(trigger);
      else openCardArtPreview(trigger, cardArtTouchMode());
      return;
    }
    const inventoryItem = event.target.closest?.('.inventory-item[data-card-art-source], .equip-slot[data-card-art-source]');
    if (inventoryItem) {
      event.preventDefault();
      openInventoryDetail(inventoryItem);
      return;
    }
    if (
      event.target.closest?.('[data-card-preview-close]') ||
      ($('#cardArtPreview')?.classList.contains('mobile') && !event.target.closest?.('#cardArtPreviewPanel'))
    )
      closeCardArtPreview();
  });
  // The handle: a drag down that ends anywhere still counts as its click.
  $('#cardArtPreviewClose')?.addEventListener('pointerdown', (event) => event.currentTarget.setPointerCapture(event.pointerId));
  $('#cardArtPreviewAction')?.addEventListener('click', () => {
    if (inventoryLoading) return;
    const source = cardArtPreviewAnchor?.closest('.inventory-item') ?? cardArtPreviewAnchor;
    if (!source) return;
    const actionButton = $('#cardArtPreviewAction');
    const action = actionButton.dataset.itemAction;
    actionButton.disabled = true;
    closeCardArtPreview({ restoreFocus: false });
    if (action === 'card') openCardMergeDialog(source);
    else source.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  });
  document.addEventListener('dblclick', (event) => {
    if (event.target.closest?.('.inventory-item')) clearTimeout(inventoryItemClickTimer);
    inventoryTapSlot = null;
    // Touch: the tap pair above already raised this double-click; the browser's own would send the action twice.
    if (event.isTrusted && cardArtTouchMode() && event.target.closest?.('.inventory-item, .equip-slot.equipped'))
      event.stopImmediatePropagation();
  }, true);
  addEventListener('resize', () => {
    if ($('#cardArtPreview')?.classList.contains('anchored') && cardArtPreviewAnchor)
      positionCardArtPreview(cardArtPreviewAnchor.closest('.inventory-item') ?? cardArtPreviewAnchor);
  });
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('#cardArtPreview')?.classList.contains('hidden'))
      closeCardArtPreview();
  });
}

// SERVER_AGENT inventory items carry no binId/itemKey: their authoritative
// identity is the inventory slot index. These helpers let every inventory
// action resolve identity by itemKey, otherwise binId, otherwise
// inventoryIndex, so native SERVER_AGENT mutations work from the Web UI.
function inventoryIdentityOf(item) {
  return {
    itemKey: item?.itemKey || '',
    binId: Number.isInteger(item?.binId) ? Number(item.binId) : null,
    inventoryIndex: Number.isInteger(item?.inventoryIndex)
      ? Number(item.inventoryIndex)
      : null,
  };
}
function hasInventoryIdentity(identity) {
  return Boolean(identity?.itemKey)
    || identity?.binId !== null
    || identity?.inventoryIndex !== null;
}
function inventoryMatchesIdentity(entry, identity) {
  if (!entry || !identity) return false;
  if (identity.itemId !== undefined) return Number(entry.itemId) === identity.itemId
    && (entry.itemKey || '') === identity.itemKey
    && (Number.isInteger(entry.binId) ? entry.binId : null) === identity.binId
    && (Number.isInteger(entry.inventoryIndex) ? entry.inventoryIndex : null) === identity.inventoryIndex;
  if (identity.itemKey) return entry.itemKey === identity.itemKey;
  if (identity.inventoryIndex !== null && Number.isInteger(entry.inventoryIndex))
    return Number(entry.inventoryIndex) === identity.inventoryIndex;
  if (identity.binId !== null) return Number(entry.binId) === identity.binId;
  return false;
}
function inventoryIdentityKey(identity) {
  if (!identity) return '';
  if (identity.itemKey) return identity.itemKey;
  if (identity.inventoryIndex !== null) return `i${identity.inventoryIndex}`;
  if (identity.binId !== null) return String(identity.binId);
  return '';
}
function nodeInventoryIdentity(node) {
  const itemKey = node.dataset.itemKey || '';
  const binId = node.dataset.binId === '' || node.dataset.binId === undefined
    ? NaN
    : Number(node.dataset.binId);
  const inventoryIndex = node.dataset.inventoryIndex === ''
    || node.dataset.inventoryIndex === undefined
    ? NaN
    : Number(node.dataset.inventoryIndex);
  return {
    itemKey,
    binId: Number.isInteger(binId) ? binId : null,
    inventoryIndex: Number.isInteger(inventoryIndex)
      ? Number(inventoryIndex)
      : null,
  };
}
function selectedCardIdentity() {
  return {
    itemKey: selectedCardItemKey || '',
    binId: Number.isInteger(selectedCardBinId) ? selectedCardBinId : null,
    inventoryIndex: Number.isInteger(selectedCardInventoryIndex)
      ? selectedCardInventoryIndex
      : null,
  };
}

// What sits in the card slots. A first value of 254 / 255 is a maker's signature: then none of them are cards and the piece takes none (pc_insert_card).
const isSignedGear = (item) => [254, 255].includes(Number(item.cardIds?.[0]));
function equipmentCardSlots(item, resolved) {
  return Math.min(4, Math.max(0, Number(item.slotCount ?? item.slots ?? resolved?.slots) || 0));
}
function insertedCards(item, slots = equipmentCardSlots(item)) {
  const counts = new Map();
  if (item?.category === 'equipment' && !isSignedGear(item))
    for (const id of (item.cardIds ?? []).slice(0, slots).map(Number)) if (id > 0) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts];
}
// Gear this card fits that still has a free slot: what can take it now, and what is worn (the server refuses that until it is taken off).
function compatibleCardTargets(cardItem) {
  const card = window.roAssetResolver?.resolveItemAsset(cardItem);
  const allowedLocations = new Set(cardItem.equipLocations ?? card?.equipLocations ?? []);
  const fit = { places: [...new Set(cardPlaces.filter(([location]) => allowedLocations.has(location)).map(([, label]) => label))].join('、'),
    matching: 0, targets: [], worn: [] };
  for (const item of inventoryItems) {
    if (item.category !== 'equipment' || !item.equippable || !hasInventoryIdentity(inventoryIdentityOf(item))) continue;
    const equipment = window.roAssetResolver?.resolveEquipmentAsset(item);
    const locations = item.equipLocations ?? equipment?.equipLocations ?? [];
    // Native uses equipment bit overlap. Both_Hand includes the weapon slot,
    // but a shield-only card cannot be compounded onto a two-handed weapon.
    const directFit = locations.some((location) => allowedLocations.has(location));
    const bothHandsFit = locations.includes('Both_Hand') && allowedLocations.has('Right_Hand');
    const matchingLocation = directFit || bothHandsFit;
    if (!matchingLocation) continue;
    fit.matching += 1;
    const slots = equipmentCardSlots(item, equipment);
    // Only the real slots count: an enchant sits behind them.
    const availableSlots = isSignedGear(item) ? 0 : slots - (item.cardIds ?? []).slice(0, slots).filter((id) => Number(id) > 0).length;
    if (availableSlots > 0) (item.equipped ? fit.worn : fit.targets).push({ item, equipment, availableSlots, slots });
  }
  return fit;
}
// Pieces that are the same in everything but their place in the bag stand in one row with a count.
function groupCardTargets(targets) {
  const groups = new Map();
  for (const target of targets) {
    const { i, inventoryIndex, binId, itemKey, inventoryGeneration, ...same } = target.item;
    const key = JSON.stringify(Object.entries(same).sort(([a], [b]) => a < b ? -1 : 1));
    if (groups.has(key)) groups.get(key).count += 1;
    else groups.set(key, { ...target, count: 1 });
  }
  return [...groups.values()];
}
// The item window: each card in the piece with its own description text (the one its own window shows).
function paintCardedEquipmentName(node, item, slots) {
  const repeat = ['', '', '雙倍', '三倍', '四倍'];
  const before = [], after = [];
  for (const [id, count] of insertedCards(item, slots)) {
    // The list below still shows all cards, including custom cards without a TW affix.
    if (cardAffixes[id]) (cardPostfixIds.has(id) ? after : before).push(repeat[count] + cardAffixes[id]);
  }
  if ((before.length || after.length) && Number(item.refine) > 0) before.unshift('+' + Number(item.refine));
  // Each open owns its binding: a late lookup cannot rename the next preview.
  const base = document.createElement('span');
  node.replaceChildren(base);
  bindItemName(base, item, name => [...before, name, ...after].join(' '));
}
function paintInsertedCards(item, slots = equipmentCardSlots(item)) {
  const box = $('#itemDetailCards');
  if (!box) return;
  const cards = insertedCards(item, slots), kit = window.RoOriginalUiKit?.RoItemDetail;
  box.hidden = !cards.length;
  const heading = Object.assign(document.createElement('strong'), {textContent: '已插入的卡片'});
  box.replaceChildren(...(cards.length ? [heading] : []), ...cards.map(([itemId, count]) => {
    const row = document.createElement('div'), effect = document.createElement('p');
    row.append(bindItemName(document.createElement('b'), { itemId }, (name) => `${name}${count > 1 ? ` × ${count}` : ''}`), effect);
    void window.roAssetResolver?.loadItemDescription(itemId).then((lines) => {
      const text = lines ?? String(window.roAssetResolver.resolveItemAsset({ itemId })?.description ?? '').split('\n');
      kit?.renderDescription(effect, kit.dropShownFields(text, { stats: [{ label: '類型', value: '卡片' }] })
        .filter((line) => line && !/^(?:\^[0-9a-f]{6})*裝置\s*[:：]/iu.test(line)));
    });
    return row;
  }));
}

// G8L-211 R3 F1: what the picker showed is frozen when it opens. An authoritative push that changes any of it ends the picker (the
// player chooses again from what is there now); no request is ever built from a slot the player did not see.
function cardPickerFingerprint(entry) {
  return JSON.stringify([Number(entry.itemId), entry.inventoryIndex ?? null, Number(entry.refine ?? 0),
    (entry.cardIds ?? []).map(Number), entry.inventoryGeneration ?? null]);
}
function freezeCardPickerEntry(entry) {
  return Object.freeze({identity: Object.freeze({...inventoryIdentityOf(entry), itemId: Number(entry.itemId)}), fingerprint: cardPickerFingerprint(entry)});
}
function cardPickerCurrent(frozen) {
  const current = lastState?.inventory ?? [];
  return frozen.every(({identity, fingerprint}) => {
    const entry = current.find((candidate) => inventoryMatchesIdentity(candidate, identity));
    return Boolean(entry) && cardPickerFingerprint(entry) === fingerprint;
  });
}
function endCardPicker() {
  const dialog = $('#cardMergeDialog');
  if (dialog?.cardPicker) pushedStateWaiters.delete(dialog.cardPicker.watch);
  if (dialog) dialog.cardPicker = null;
}
function closeCardMergeDialog({ restoreFocus = true, clearSelection = true } = {}) {
  const dialog = $('#cardMergeDialog');
  if (!dialog) return;
  const wasVisible = !dialog.classList.contains('hidden');
  dialog.classList.add('hidden');
  endCardPicker();
  if (clearSelection) {
    selectedCardBinId = null;
    selectedCardItemKey = null;
    selectedCardInventoryIndex = null;
    document.querySelectorAll('.inventory-item.card-selected')
      .forEach((entry) => entry.classList.remove('card-selected'));
  }
  if (wasVisible && restoreFocus && cardMergeReturnFocus instanceof HTMLElement)
    cardMergeReturnFocus.focus({ preventScroll: true });
  cardMergeReturnFocus = null;
}

function openCardMergeDialog(cardNode) {
  const identity = nodeInventoryIdentity(cardNode);
  const binId = identity.binId ?? NaN;
  const itemKey = identity.itemKey;
  const cardItem = inventoryItems.find((entry) =>
    inventoryMatchesIdentity(entry, identity));
  if (!cardItem) {
    setItemActionNotice('遊戲伺服器尚未同步此卡片');
    return;
  }
  const source = freezeCardPickerEntry(cardItem);
  const resolvedCard = window.roAssetResolver?.resolveItemAsset(cardItem);
  selectedCardBinId = identity.binId;
  selectedCardItemKey = identity.itemKey;
  selectedCardInventoryIndex = identity.inventoryIndex;
  document.querySelectorAll('.inventory-item.card-selected')
    .forEach((entry) => entry.classList.toggle('card-selected', entry === cardNode));
  $('#cardMergeTitle').textContent = `插入 ${localizedItemDisplayName(cardItem)}`;
  $('#cardMergeDialog').dataset.cardBinId = String(binId);
  const { places, matching, targets, worn } = compatibleCardTargets(cardItem);
  const frozen = Object.freeze([source, ...targets.map(({ item }) => freezeCardPickerEntry(item))]);
  endCardPicker();
  const picker = {source, frozen, chosen: null, watch: () => {
    if (cardPickerCurrent(frozen)) return;
    closeCardMergeDialog({restoreFocus: false});
    setItemActionNotice('道具資料已更新，請重新選擇卡片');
  }};
  $('#cardMergeDialog').cardPicker = picker;
  pushedStateWaiters.add(picker.watch);
  const list = $('#cardMergeList'), insert = $('#cardMergeInsert');
  insert.disabled = true;
  insert.classList.toggle('hidden', !targets.length);
  const row = ({ item, equipment, availableSlots, slots, count }) => {
    const button = document.createElement('button'), copy = document.createElement('span');
    button.type = 'button';
    button.className = 'card-merge-candidate';
    const name = document.createElement('b');
    bindItemName(name, item, (text) => `${Number(item.refine) > 0 ? `+${Number(item.refine)} ` : ''}${text}${count > 1 ? ` × ${count}` : ''}`);
    const meta = document.createElement('small');
    meta.textContent = `空洞 ${availableSlots}／${slots}${Number(item.fv) === 1 ? '　★ 已上鎖' : ''}`;
    copy.append(name, meta);
    const cards = insertedCards(item, slots);
    if (cards.length) {
      const inside = document.createElement('small');
      inside.append('已插：', ...cards.flatMap(([itemId, amount], at) => [at ? '、' : '',
        bindItemName(document.createElement('span'), { itemId }, (text) => `${text}${amount > 1 ? ` × ${amount}` : ''}`)]));
      copy.append(inside);
    }
    button.append(createItemIcon(item, equipment), copy);
    if (item.equipped) {
      button.disabled = true;
      copy.append(Object.assign(document.createElement('small'), { textContent: '穿著中，先卸下' }));
      return button;
    }
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => {
      if ($('#cardMergeDialog').cardPicker !== picker) return;
      picker.chosen = item;
      for (const other of list.querySelectorAll('[aria-pressed]')) other.setAttribute('aria-pressed', String(other === button));
      insert.disabled = false;
    });
    return button;
  };
  $('#cardMergeHelp').textContent = targets.length ? '選一件裝備，再按「插入」。插進去就拿不回來。'
    : !places ? '讀不到這張卡能插的部位，現在不能插。'
      : worn.length ? `有空洞的${places}都穿在身上，先卸下再插。`
        : matching ? `${places}都沒有空洞（沒有洞，或已經插滿）。`
          : `部位不對：這張卡只能插${places}，你沒有這種裝備。`;
  list.replaceChildren(...groupCardTargets(targets).map(row), ...groupCardTargets(worn).map(row));
  cardMergeReturnFocus = document.activeElement;
  $('#cardMergeDialog').classList.remove('hidden');
  $('#cardMergeClose')?.focus({ preventScroll: true });
}

// Sends the chosen piece only; choosing alone sends nothing.
function insertChosenCard() {
  const picker = $('#cardMergeDialog').cardPicker, item = picker?.chosen;
  if (!item) return;
  const { source, frozen } = picker;
  if (!cardPickerCurrent(frozen)) {
    closeCardMergeDialog({restoreFocus: false});
    setItemActionNotice('道具資料已更新，請重新選擇卡片');
    return;
  }
  const target = Object.freeze({...inventoryIdentityOf(item), itemId: Number(item.itemId)});
  const targetSeen = Object.freeze({refine: Number(item.refine ?? 0), cardIds: Object.freeze((item.cardIds ?? []).map(Number)),
    inventoryGeneration: item.inventoryGeneration});
  const trigger = $('#cardMergeInsert');
  closeCardMergeDialog({restoreFocus: false});
  void submitInventoryAction(trigger, 'card', target, {source: source.identity, target, targetSeen, frozen});
}

function setupCardMergeDialog() {
  $('#cardMergeInsert')?.addEventListener('click', insertChosenCard);
  $('#cardMergeClose')?.addEventListener('click', () => closeCardMergeDialog());
  // The handle, as on the item window: a drag down that ends anywhere still counts as its click.
  $('#cardMergeClose')?.addEventListener('pointerdown', (event) => event.currentTarget.setPointerCapture(event.pointerId));
  $('#cardMergeCancel')?.addEventListener('click', () => closeCardMergeDialog());
  $('#cardMergeDialog')?.addEventListener('click', (event) => {
    if (event.target === $('#cardMergeDialog')) closeCardMergeDialog();
  });
}

function showcaseLayersFor(c, equipment = []) {
  const manifest = characterShowcase.manifest;
  if (!manifest || !c) return {};
  return window.roAssetResolver?.resolvePaperDoll(
    { character: c, equipment },
    manifest,
  ).layers ?? {};
}

function currentShowcaseLayers() {
  return showcaseLayersFor(
    characterShowcase.character,
    characterShowcase.equipment,
  );
}
// Marks on an equipment picture: the refine capsule, and one dot per card slot (full = a card in it). Cards 254 / 255 are a maker's signature, not cards.
function gearMarks(item, resolved) {
  const marks = [], refine = Number(item.refine ?? 0), slots = equipmentCardSlots(item, resolved);
  if (refine > 0) marks.push(Object.assign(document.createElement('em'), { textContent: `+${refine}` }));
  if (slots > 0) {
    const cards = isSignedGear(item) ? 0 : (item.cardIds ?? []).slice(0, slots).filter(id => Number(id) > 0).length;
    const dots = document.createElement('u');
    dots.title = `卡片洞 ${slots}，已插 ${Math.min(cards, slots)}`;
    dots.append(...Array.from({ length: slots }, (_, i) => Object.assign(document.createElement('i'), { className: i < cards ? 'is-full' : '' })));
    marks.push(dots);
  }
  return marks;
}
// The bag of the 道具 and 裝備 pages: a picture per item; count, refine, place, lock and 穿 are marks on it, the name is for screen readers (a tap shows it).
function renderInventoryList(target, category) {
  if (inventoryLoading) {
    const loading = document.createElement('p');
    loading.className = 'inventory-empty';
    loading.textContent = '背包載入中，等待遊戲伺服器同步';
    loading.setAttribute('role', 'status');
    target.replaceChildren(loading);
    return;
  }
  const filtered = bagRows(category);
  target.replaceChildren(
    ...(filtered.length
      ? filtered
      : [{ empty: true, name: '此分類目前沒有道具' }]
    ).map((item) => {
      const node = document.createElement('div');
      if (item.empty) {
        node.className = 'inventory-empty';
        node.textContent = item.name;
        return node;
      }
      node.className = 'inventory-item';
      const resolvedItem = item.category === 'equipment'
        ? window.roAssetResolver?.resolveEquipmentAsset(item)
        : window.roAssetResolver?.resolveItemAsset(item);
      node.dataset.binId = item.binId ?? '';
      node.dataset.itemKey = item.itemKey ?? '';
      node.dataset.inventoryIndex = Number.isInteger(item.inventoryIndex)
        ? String(item.inventoryIndex)
        : '';
      node.dataset.inventoryGeneration = Number.isInteger(item.inventoryGeneration)
        ? String(item.inventoryGeneration)
        : '';
      node.dataset.itemAmount = Number.isFinite(Number(item.amount))
        ? String(item.amount)
        : '';
      node.dataset.category = item.category;
      node.dataset.blockedReason = item.equipRestriction || '';
      node.dataset.action =
        item.category === 'card'
          ? item.mergeable !== false ? 'card' : ''
          : item.category === 'equipment'
            ? item.equipped
              ? 'unequip'
              : 'equip'
            : 'use';
      if (
        item.category === 'card' &&
        inventoryMatchesIdentity(item, selectedCardIdentity())
      ) node.classList.add('card-selected');
      const cardArt = attachCardArtPreviewData(node, item, resolvedItem);
      attachItemDetailData(node, item, resolvedItem);
      node.title = item.category === 'equipment'
        ? `${equipmentTooltip(resolvedItem, item)}\n\n${item.equipped ? '點一下看說明' : item.canEquip === false ? item.equipRestriction || '此裝備目前無法穿上' : '點一下看說明'}`
        :
        item.binId === null && !Number.isInteger(item.inventoryIndex)
          ? '等待角色資料同步'
          : item.category === 'equipment'
            ? item.equipped
              ? '點一下看說明'
              : item.canEquip === false
                ? item.equipRestriction || '此裝備目前無法穿上'
                : '點一下看說明'
            : item.usable || resolvedItem?.cardSet === 'tw'
              ? '點一下看說明'
              : '此物品不可使用';
      const icon = createItemIcon(item, resolvedItem);
      const mark = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
      if (cardArt) icon.replaceChildren(Object.assign(document.createElement('img'), { src: cardArt.tile, alt: '', loading: 'lazy', decoding: 'async' }));
      icon.classList.toggle('gear-card', Boolean(cardArt));
      icon.classList.add('gear-box');
      if (item.category === 'equipment') icon.append(...gearMarks(item, resolvedItem));
      const place = item.category === 'card' && cardPlaces.find(([location]) => (resolvedItem?.equipLocations ?? item.equipLocations ?? []).includes(location));
      if (place) icon.append(mark('em', place[1]));
      const kind = window.roAssetResolver?.cardKindMark?.(item, true);
      if (kind) icon.append(kind);
      if (Number(item.fv) === 1) icon.append(Object.assign(mark('q', '★'), { title: '已上鎖' }));
      if (item.equipped) icon.append(mark('s', '穿'));
      if (Number(item.amount) > 1) icon.append(mark('strong', Number(item.amount).toLocaleString('en-US')));
      node.classList.toggle('is-blocked', Boolean(item.equipRestriction));
      if (cardArt) {
        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'card-art-trigger';
        trigger.setAttribute(
          'aria-label',
          `查看${localizedItemDisplayName(item)}${resolvedItem?.cardSet === 'tw' ? '' : '原廠'}卡片美術${kind ? `，${kind.getAttribute('aria-label')}` : ''}`,
        );
        trigger.setAttribute('aria-haspopup', 'dialog');
        attachCardArtPreviewData(trigger, item, resolvedItem);
        trigger.append(icon);
        node.append(trigger);
      } else node.append(icon);
      const text = document.createElement('span');
      const name = document.createElement('b');
      bindItemName(name, item, (text) => `${item.refine ? `+${item.refine} ` : ''}${text}`);
      const amount = document.createElement('small');
      amount.textContent = item.equipRestriction
        ? `${item.equipRestriction} · 持有 × ${item.amount}`
        : `${item.equipped ? '裝備中' : '持有'} × ${item.amount}`;
      text.append(name, amount);
      node.append(text);
      return node;
    }),
  );
}
function renderInventory() {
  renderInventoryList($('#inventoryList'), inventoryCategory);
  renderGearBag();
}
function equippedItemEntries() {
  return inventoryItems.filter(item => item.equipped && equipmentSlotBits.some(([bit]) => item.equipMask & bit)).map(itemEquipmentEntry);
}
function setInventoryLoading(loading) {
  inventoryLoading = loading;
  if (loading) {
    inventoryItems = [];
    optimisticItemActions.clear();
    clearTimeout(inventoryItemClickTimer);
    closeCardArtPreview({ restoreFocus: false });
    closeCardMergeDialog({ restoreFocus: false });
  } else setInventory(lastState?.inventory ?? []);
  for (const node of [$('#inventoryList'), $('#equipmentInventoryList'), ...document.querySelectorAll('.equip-slot')]) {
    node.inert = loading;
    node.setAttribute('aria-busy', String(loading));
    node.setAttribute('aria-disabled', String(loading));
    node.style.opacity = loading ? '0.5' : '';
  }
  $('#cardArtPreviewAction').disabled = loading;
  if (loading) setInventory([]);
  if (lastState?.character) {
    const worn = loading ? [] : optimisticItemActions.size ? equippedItemEntries() : lastState.equipment;
    setEquipment(lastState.character, worn, lastState.derived, true);
  }
}
// pushed (applyStateBody: about three a second while farming, mostly HP and a step): the rows are built again only when the list on screen is another one. The pushed list itself is
// compared: a push without a bag keeps the same list (mergeDashboardState), and one skipped while the player types is made up by the next. Never while an item action is projected over
// the list, and every 5 s anyway: names, pictures and tables can arrive, or fail, after the rows were built (g211-fps-main).
function setInventory(items = [], pushed = false) {
  const plain = !inventoryLoading && !optimisticItemActions.size, drawn = setInventory.drawn;
  if (pushed && plain && drawn?.items === items && Date.now() - drawn.at < 5000) return renderBagCount(); // the count can come after its rows
  inventoryItems = inventoryLoading ? [] : globalThis.GhostIslandItemOptimistic?.project(items, optimisticItemActions.values()) ?? items;
  if (globalThis.hallOwed?.('bag', () => setInventory(items, pushed))) return; // others read inventoryItems at once
  setInventory.drawn = plain ? { items, at: Date.now() } : null;
  renderInventory();
}
function taskInProgress() {
  // P4 W-c: the retired quest fields (onboarding, Eden journey, questRuntime, questJournal) no longer hold the AFK controls.
  return Date.now() < taskCommandPendingUntil;
}
const equipmentSlotBits = [
  [1024, 'costumeHeadTop'],
  [2048, 'costumeHeadMid'],
  [4096, 'costumeHeadLow'],
  [8192, 'costumeGarment'],
  [256, 'headTop'],
  [512, 'headMid'],
  [1, 'headLow'],
  [2, 'rightHand'],
  [4, 'garment'],
  [8, 'accessoryRight'],
  [16, 'armor'],
  [32, 'leftHand'],
  [64, 'shoes'],
  [128, 'accessoryLeft'],
];
function itemEquipmentEntry(item) {
  const mask = Number(item.equipMask || item.equipTarget || 0);
  return {
    binId: item.binId,
    itemKey: item.itemKey,
    inventoryIndex: item.inventoryIndex,
    itemId: item.itemId,
    equipMask: Number(item.equipMask || 0),
    equipTarget: Number(item.equipTarget || 0),
    slot:
      equipmentSlotBits.find(([bit]) => (mask & bit) !== 0)?.[1] ?? 'unknown',
    amount: item.amount,
    refine: item.refine,
    aegisName: item.aegisName,
    name: item.name,
  };
}

function syncAdminSurfaceLink(adminSurface) {
  const headerRow = document.querySelector(
    '#game header.brand > div:last-child',
  );
  if (!headerRow) return;
  const existing = $('#adminObservatoryLink');
  if (!adminSurface) {
    existing?.remove();
    return;
  }
  if (existing) return;
  const link = document.createElement('a');
  link.id = 'adminObservatoryLink';
  link.href = '/admin/observatory.html';
  link.target = '_blank';
  link.className = 'admin-nav-link';
  link.setAttribute('aria-label', '管理後台：Web 體驗監控');
  link.textContent = '管理後台';
  const logout = $('#logout');
  if (logout) headerRow.insertBefore(link, logout);
  else headerRow.append(link);
}
