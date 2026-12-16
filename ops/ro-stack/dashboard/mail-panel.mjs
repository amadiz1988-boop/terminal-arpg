// G8L-112: the main-screen 郵件 tab is a standalone mail panel. It shows mail only: inbox, read, star, delete,
// claim attachments and write a letter. It reuses the mail data and commands of the auction client
// (snapshot mail rows, /api/auction/mail/meta, /api/auction/mail/text, service_mail_claim) but renders no
// market, listing, order or auction-page element, and never navigates to /poc/auction-v1/.
import {createAuctionClient, auctionProjection, mailHintSummary} from './auction-client.mjs';
import {zhOrItemName} from './item-name.mjs';
import {ReasonText} from './reason-text.generated.mjs';
export const MAIL_MESSAGES = ReasonText.scope('mail'); // reason-text.json scope mail
export const mailMessage = code => ReasonText.display(code, 'mail', ReasonText.GENERIC) || ReasonText.GENERIC;
// A silent writer replacement is a different page lifetime even without cancelAll.
function captureOwner() {
  const writer = globalThis.stateWriter, token = writer?.token();
  return () => globalThis.stateWriter === writer && writer?.token() === token && writer?.isCurrent?.() !== false;
}
const HUB = 'g8l_hub';
const pad = n => String(n).padStart(2, '0');
export function mailDate(seconds) {
  const d = new Date(Number(seconds) * 1000);
  return Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function attachmentLabel(a, items = {}) {
  if (!a) return '';
  if (a.kind === 'ZENY' || (!a.item && a.zeny)) return `${Number(a.zeny || 0).toLocaleString('zh-TW')} Zeny`;
  const name = zhOrItemName(items[a.item]?.zh, a.item);
  return `${a.refine ? '+' + a.refine + ' ' : ''}${name}${a.amount > 1 ? ' × ' + a.amount : ''}`;
}
// Pure view model (tested): newest first, unread count, per-mail pending attachments.
export function mailListModel(state) {
  const mails = [...(state?.mails || [])].sort((a, b) => (b.at || 0) - (a.at || 0)).map(m => {
    const pending = (m.attachments || []).filter(a => a.state === 'UNCLAIMED');
    return {id:m.id, from:m.from || (m.kind === 'SYSTEM' ? '系統' : ''), title:m.title || '（無標題）', body:m.body || '',
      read:!!m.read, star:!!m.star, date:mailDate(m.at), system:m.kind === 'SYSTEM',
      attachments:(m.attachments || []).map(a => ({id:a.id, label:attachmentLabel(a, state.items), claimed:a.state === 'CLAIMED', state:a.state})),
      pending, canDelete:pending.length === 0 && !m.protected};
  });
  return {mails, unread:state?.mailUnread ?? mails.filter(m => !m.read).length, total:state?.mailTotal ?? mails.length};
}
export function claimBlock(raw, pending) {
  if (!raw?.consistent) return 'AUCTION_READ_MODEL_STALE';
  if (raw.map !== HUB) return 'AUCTION_WORLD_TREE_REQUIRED';
  if (!pending.length) return 'MAIL_PROTECTED_OR_MISSING';
  if (pending.length > 20) return 'MAIL_ATTACHMENT_LIMIT';
  return null;
}
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const btn = (text, cls = 'mail-btn') => { const b = el('button', cls, text); b.type = 'button'; return b; };
export function createMailPanel({host, client = createAuctionClient()}) {
  let model = {mails:[], unread:0, total:0}, view = {name:'list'}, loading = false, status = '', generation = 0, identity = null;
  let lifetime = globalThis.CommandTracking.scope(), lifetimeOwner = captureOwner(), hintTimer = null, hintDirty = false, hintSeq = 0;
  const isOpen = () => !!document.querySelector('#mail.active') && !document.hidden && !document.querySelector('#game')?.classList.contains('hidden');
  function detach() { clearTimeout(hintTimer); hintTimer = null; hintDirty = false; generation += 1; lifetime.abort(); client.detach?.(); loading = false; }
  function hint(detail) {
    if (!mailHintSummary(detail)) return false;
    hintSeq += 1;
    if (!isOpen() || lifetime.signal.aborted || !lifetimeOwner()) return false;
    const owner = lifetimeOwner, started = generation;
    clearTimeout(hintTimer);
    if (loading) { hintTimer = null; hintDirty = true; return true; }
    hintTimer = setTimeout(() => {
      hintTimer = null;
      if (isOpen() && !lifetime.signal.aborted && owner() && started === generation) void load({mailOnly: true});
    }, 100);
    return true;
  }
  const say = text => { status = text || ''; const s = host.querySelector('.mail-status'); if (s) s.textContent = status; };
  const canCompose = () => identity !== null && client.raw?.capabilities?.textMail === true;
  function projectSnapshot() {
    const nextIdentity = `${client.raw.accountId}:${client.raw.charId}`, changed = identity !== nextIdentity;
    if (changed) { if (identity !== null) generation += 1; identity = nextIdentity; view = {name:'list'}; }
    model = mailListModel(auctionProjection(client.raw));
    return changed;
  }
  client.setUpdate?.(result => {
    if (lifetime.signal.aborted || !lifetimeOwner()) return;
    if (result.cells?.includes('mailMeta') && result.state === 'CONFIRMED') {
      if (!client.pending || client.pending.commandId === result.commandId) say('');
      projectSnapshot(); render();
    }
    if (result.state === 'PENDING') say('處理中');
    else if (result.state === 'REJECTED') say(mailMessage(result.reason));
    else if (result.state === 'CHECKING') say('結果確認中');
    else if (result.state === 'UNCERTAIN') say('結果未定，持續確認中，請勿重送。');
  });
  async function load({trailing = false, mailOnly = false} = {}) {
    if (lifetime.signal.aborted || !lifetimeOwner()) { generation += 1; loading = false; hintDirty = false; lifetime.abort(); client.detach?.(); lifetime = globalThis.CommandTracking.scope(); lifetimeOwner = captureOwner(); }
    if (loading) return; loading = true; say(MAIL_MESSAGES.LOADING); render();
    let started = generation; const startedHintSeq = hintSeq, owner = lifetimeOwner, scope = globalThis.CommandTracking.scope(lifetime.signal);
    const current = () => !scope.signal.aborted && owner() && started === generation;
    try {
      await client.refresh(undefined, {signal: scope.signal, ...(mailOnly ? {sections: ['mail', 'attachments', 'mailSummary']} : {})});
      if (!current() || !client.raw) return;
      const changed = projectSnapshot();
      if (changed) started = generation;
      if (hintSeq === startedHintSeq && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('auction:mail-loaded', {detail: client.raw.mailSummary?.[0]}));
      if (changed || status === MAIL_MESSAGES.LOADING) say('');
      // Opening/manual refresh recovers this account+character's saved ID once.
      // Do not hold the snapshot/UI load hostage to an indefinite continuation.
      if (!mailOnly) {
        if (client.pending) void act(async current => {
          const result = await client.reconcile({followExisting: true});
          if (!result || !current()) return null;
          say(result.state === 'CONFIRMED' ? '原指令已完成' : result.reason ? mailMessage(result.reason) : '原指令結果待確認');
          return result;
        });
      }
    }
    catch (error) { if (current()) say(mailMessage(error.message)); }
    finally {
      const follow = current() && hintDirty && !trailing && isOpen();
      if (current()) { loading = false; hintDirty = false; render(); }
      scope.abort();
      // Coalesce the in-flight edge once; the supplemental read cannot chain.
      if (follow) await load({trailing: true, mailOnly: true});
    }
  }
  async function act(fn, done) {
    const owner = lifetimeOwner, started = generation, origin = view, scope = globalThis.CommandTracking.scope(lifetime.signal);
    const current = () => !scope.signal.aborted && owner() && generation === started;
    const canRender = () => view === origin || view.name !== 'compose';
    try {
      const result = await fn(current);
      if (result === null || !current()) return;
      if (projectSnapshot()) { render(); return; }
      if (done && canRender() && (!result?.state || result.state === 'CONFIRMED')) done();
      if (canRender()) render(); say(status);
    } catch (error) { if (current()) { say(mailMessage(error.message)); if (canRender()) render(); } return; }
    finally { scope.abort(); }
  }
  function toolbar() {
    const bar = el('div', 'mail-toolbar');
    const title = el('span', 'mail-count', model.total ? `${model.total} 封信${model.unread ? '・' + model.unread + ' 封未讀' : ''}` : '');
    const refresh = btn('重新整理'); refresh.onclick = () => void load();
    const write = btn('寫信', 'mail-btn primary'); write.onclick = () => { view = {name:'compose', draft:{to:'', title:'', body:'', guild:false}}; render(); };
    bar.append(title, refresh);
    if (canCompose()) bar.append(write);
    return bar;
  }
  function list() {
    const box = el('div', 'mail-list');
    if (!model.mails.length) { box.append(el('p', 'mail-empty', loading ? MAIL_MESSAGES.LOADING : MAIL_MESSAGES.EMPTY)); return box; }
    for (const m of model.mails) {
      const row = btn('', 'mail-row' + (m.read ? '' : ' unread'));
      row.dataset.mailId = String(m.id);
      const main = el('span', 'mail-row-main');
      main.append(el('b', 'mail-row-title', m.title), el('small', 'mail-row-from', `${m.from}・${m.date}`));
      row.append(el('span', 'mail-dot', m.read ? '' : '●'), main,
        el('span', 'mail-row-meta', `${m.star ? '★' : ''}${m.pending.length ? ' 📎' + m.pending.length : ''}`));
      row.onclick = () => {
        view = {name:'read', id:m.id}; render();
        if (!m.read) void act(() => client.write('mail/meta', {id:m.id, action:'read', value:true}));
      };
      box.append(row);
    }
    return box;
  }
  function reader(m) {
    const box = el('article', 'mail-reader');
    const back = btn('← 信件列表'); back.onclick = () => { view = {name:'list'}; render(); };
    box.append(back, el('h3', 'mail-reader-title', m.title), el('p', 'mail-reader-from', `寄件人：${m.from}・${m.date}`), el('p', 'mail-reader-body', m.body));
    if (m.attachments.length) {
      const atts = el('ul', 'mail-attachments');
      for (const a of m.attachments) atts.append(el('li', a.claimed ? 'claimed' : '', `${a.label}${a.claimed ? '（已領取）' : ''}`));
      box.append(atts);
    }
    const actions = el('div', 'mail-actions');
    if (m.pending.length) {
      const blocked = claimBlock(client.raw, m.pending);
      const claim = btn(`領取附件（${m.pending.length}）`, 'mail-btn primary'); claim.disabled = !!blocked;
      claim.onclick = () => void act(async current => {
        const source = auctionProjection(client.raw).mails.find(x => x.id === m.id);
        const pending = (source?.attachments || []).filter(a => a.state === 'UNCLAIMED');
        const reason = claimBlock(client.raw, pending); if (reason) throw Error(reason);
        const result = await client.command('service_mail_claim', {attachments:client.claims(pending)});
        if (!result || !current()) return null; // Cancel the outer render as well as this feedback.
        say(result?.state === 'CONFIRMED' ? '附件已領取' : result?.reason ? mailMessage(result.reason) : '附件領取待確認，請稍後重新整理。');
      });
      actions.append(claim);
      if (blocked) actions.append(el('p', 'mail-hint', mailMessage(blocked)));
    }
    const star = btn(m.star ? '取消星號' : '加上星號');
    star.onclick = () => void act(() => client.write('mail/meta', {id:m.id, action:'star', value:!m.star}));
    const del = btn('刪除', 'mail-btn danger'); del.disabled = !m.canDelete;
    del.onclick = () => void act(() => client.write('mail/meta', {id:m.id, action:'delete'}), () => { view = {name:'list'}; say('信件已刪除'); });
    actions.append(star, del); box.append(actions); return box;
  }
  function compose() {
    const form = el('form', 'mail-compose');
    const back = btn('← 信件列表'); back.onclick = () => { view = {name:'list'}; render(); };
    const field = (label, input) => { const l = el('label', 'mail-field'); l.append(el('span', '', label), input); return l; };
    const draft = view.draft;
    const to = el('input'); to.name = 'to'; to.maxLength = 23; to.autocomplete = 'off';
    const title = el('input'); title.name = 'title'; title.maxLength = 40;
    const body = el('textarea'); body.name = 'body'; body.maxLength = 500; body.rows = 6;
    for (const input of [to, title, body]) { input.value = draft[input.name]; input.oninput = () => { draft[input.name] = input.value; }; }
    const guild = el('input'); guild.type = 'checkbox'; guild.name = 'guild'; guild.checked = draft.guild; to.disabled = draft.guild;
    guild.onchange = () => { draft.guild = guild.checked; to.disabled = guild.checked; };
    const g = el('label', 'mail-guild'); g.append(guild, el('span', '', '寄給全公會（會長限定）'));
    const send = btn('寄出', 'mail-btn primary'); send.type = 'submit';
    form.append(back, field('收件人', to), g, field('標題', title), field('內容', body), send);
    form.onsubmit = event => { event.preventDefault();
      if (!canCompose()) { say(mailMessage('MAIL_TEXT_DISABLED')); render(); return; }
      void act(() => client.sendText({guild:draft.guild,
        ...(draft.guild ? {} : {to:draft.to.trim()}), title:draft.title, body:draft.body}), () => { view = {name:'list'}; say('信件已寄出'); }); };
    return form;
  }
  function render() {
    host.replaceChildren();
    host.append(toolbar());
    const current = view.name === 'read' ? model.mails.find(m => m.id === view.id) : null;
    host.append(view.name === 'compose' && canCompose() ? compose() : current ? reader(current) : list());
    host.append(el('p', 'mail-status', status));
  }
  render();
  return {load, render, detach, hint, push(snapshot) {
    if (lifetime.signal.aborted || !lifetimeOwner()) return false;
    if (!client.acceptPush(snapshot)) return false;
    projectSnapshot();
    render();
    return true;
  }, get model() { return model; }};
}
if (typeof document !== 'undefined') {
  const host = document.querySelector('#mailPanel');
  if (host) {
    const panel = createMailPanel({host});
    // PK-W3 (W-C-51): the mail window is read once when it is first opened; after that it follows the push (native:mail).
    // Leaving the page or the command scope drops that copy, so the next opening reads once again.
    let loaded = false;
    window.addEventListener('pagehide', () => { loaded = false; panel.detach(); });
    window.addEventListener('g211-command-scope-end', () => { loaded = false; panel.detach(); });
    document.addEventListener('click', event => {
      if (event.target?.closest?.('[data-tab="mail"]') && !loaded) { loaded = true; void panel.load(); }
    });
    if (document.querySelector('#mail.active')) { loaded = true; void panel.load(); }
    window.addEventListener('native:mail', ({detail}) => {
      if (Number(detail?.cid ?? detail?.characterId) !== Number(window.getServiceEntryIdentity?.())) return;
      if (detail.snapshot) panel.push(detail.snapshot);
      else if (!detail.summary) panel.hint(detail);
    });
  }
}
