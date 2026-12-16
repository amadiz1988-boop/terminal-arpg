// DESIGN.md §2/§5: replace SQL/broker boundaries only; validators, grants,
// queue writer, handlers, executor and commandResultPush are production code.
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
/** @type {{readonly accountId: number, readonly characterId: number}} */
export const account = Object.freeze({accountId: 8, characterId: 7});
export const commandId = (n = 1) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const NOW = 1_800_000_000_000;
export const actions = ['web_mail_read', 'web_mail_star', 'web_mail_delete', 'web_watch_add', 'web_watch_remove'];
/** @returns {{promise: Promise<void>, resolve: () => void, reject: (reason?: unknown) => void}} */
export function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return {promise, resolve, reject}; }
const clone = value => structuredClone(value);
const decodeSql = value => value.replace(/\\([\\'"0nrZ])/g, (_, c) => ({0:'\0', n:'\n', r:'\r', Z:'\x1a'}[c] ?? c)).replace(/''/g, "'");

export function createDatabase(options = {}) {
  const {owner = true, recipient = 7, count = 0, target = true, protectedMail = false} = options;
  const state = {commands: new Map(), mails: new Map([[42, {recipient, isRead: false, isStarred: false, protectedMail}]]), watches: new Map()};
  for (const kind of ['market', 'orders']) for (let i = 1; i <= count; i++) state.watches.set(`7:${kind}:${i}`, {charId:7, kind, id:i});
  const statements = [], events = [], boundaryErrors = [], histories = [], logs = [];
  const locks = new Map(); let connectionId = 0, sequence = 0, beforeQuery = null, beforeCommit = null, commitMode = '', pushFailure = false;
  const row = (n, patch = {}) => {
    const value = {commandId:commandId(n), charId:7, action:'web_mail_read', payload:{accountId:8,id:42,action:'read',value:true},
      seq:++sequence, requestedAt:NOW, status:'QUEUED', reasonCode:null, resultJson:'', payloadHash:'seed', ...patch};
    state.commands.set(value.commandId, clone(value)); return value;
  };
  const scanFields = r => [r.commandId,r.charId,r.action,JSON.stringify(r.payload),r.seq,r.requestedAt];
  const pkFields = r => [r.status,r.action,JSON.stringify(r.payload),r.seq,r.requestedAt,r.resultJson,r.reasonCode];
  function unexpected(text) { const error = Error(`Unexpected SQL at fixture boundary: ${text}`); boundaryErrors.push(error); throw error; }
  async function getConnection() {
    const cid = ++connectionId; events.push(`connect:${cid}`);
    let local = null, savepoint = null, transactionId = 0, released = false; const dirty = {commands:new Set(),mails:new Set(),watches:new Set()}, held = new Set();
    const current = () => local ?? state;
    const put = (table, key, value) => { current()[table].set(key, value); if (local) dirty[table].add(key); };
    const remove = (table, key) => { current()[table].delete(key); if (local) dirty[table].add(key); };
    function unlock() { for (const key of held) { const lock = locks.get(key); locks.delete(key); lock.resolve(); } held.clear(); }
    async function lock(key) {
      if (held.has(key)) return;
      while (locks.has(key)) await locks.get(key).promise;
      locks.set(key, deferred()); held.add(key);
      if (local && state.commands.has(key)) local.commands.set(key, clone(state.commands.get(key)));
    }
    const db = {
      async beginTransaction() { if (local) throw Error('nested transaction'); events.push(`begin:${cid}`); transactionId++; local = clone(state); },
      async commit() {
        events.push(`commit-attempt:${cid}`); await beforeCommit?.({connectionId:cid});
        if (commitMode === 'before') { commitMode = ''; throw Error('connection lost before commit'); }
        if (local) for (const table of Object.keys(dirty)) for (const key of dirty[table]) {
          if (local[table].has(key)) state[table].set(key, clone(local[table].get(key))); else state[table].delete(key);
        }
        histories.push([...state.commands.values()].map(r => r.status));
        local = null; for (const set of Object.values(dirty)) set.clear(); unlock(); events.push(`commit:${cid}`);
        if (commitMode === 'after') { commitMode = ''; throw Error('connection lost after durable commit'); }
      },
      async rollback() { events.push(`rollback:${cid}`); local = null; for (const set of Object.values(dirty)) set.clear(); unlock(); },
      release() {
        events.push(`release:${cid}`);
        if (released) boundaryErrors.push(Error('connection released twice'));
        if (local) boundaryErrors.push(Error('connection released with an open transaction'));
        released = true;
        if (local) { local = null; unlock(); }
      },
      async query(input, values = []) {
        const text = typeof input === 'string' ? input : input.sql;
        statements.push({sql:text,values:clone(values),connectionId:cid,inTransaction:!!local,transactionId:`${cid}:${transactionId}`});
        await beforeQuery?.({sql:text,values,connectionId:cid,inTransaction:!!local,transaction:local});
        const s = text.replace(/\s+/g, ' ').trim();
        if (s === 'SAVEPOINT web_own_apply') { if (!local) throw Error('savepoint outside transaction'); savepoint = {state:clone(local),dirty:Object.fromEntries(Object.entries(dirty).map(([k,v]) => [k,new Set(v)]))}; return [{}]; }
        if (s === 'ROLLBACK TO SAVEPOINT web_own_apply') { if (!savepoint) throw Error('missing savepoint'); local = clone(savepoint.state); for (const k of Object.keys(dirty)) dirty[k] = new Set(savepoint.dirty[k]); return [{}]; }
        if (s.startsWith('SELECT command_id,char_id,action,payload,command_seq,ROUND(UNIX_TIMESTAMP(requested_at)*1000) FROM persistent_agent_command WHERE ')) {
          const listed = s.match(/action IN \(([^)]+)\)/)?.[1].match(/'([^']+)'/g)?.map(value=>value.slice(1,-1));
          let rows = [...state.commands.values()].filter(r => (!s.includes("command_status='QUEUED'") || r.status === 'QUEUED') && (!listed || listed.includes(r.action)));
          if (/char_id=\?/.test(s)) rows = rows.filter(r => r.charId === Number(values[0]));
          if (/command_seq>\?/.test(s)) rows = rows.filter(r => r.seq > Number(values[values.length-2]));
          rows.sort((a,b) => a.seq-b.seq);
          if (/LIMIT \?/.test(s)) rows = rows.slice(0,Number(values.at(-1)));
          else if (/LIMIT \d+/.test(s)) rows = rows.slice(0,Number(s.match(/LIMIT (\d+)/)[1]));
          return [rows.map(scanFields)];
        }
        if (s.startsWith('SELECT command_status,action,payload,command_seq,ROUND(UNIX_TIMESTAMP(requested_at)*1000),result_json,reason_code FROM persistent_agent_command WHERE command_id=? AND char_id=?')) {
          if (s.endsWith('FOR UPDATE')) await lock(values[0]);
          const hit = current().commands.get(values[0]); return [hit && hit.charId === Number(values[1]) ? [pkFields(hit)] : []];
        }
        if (s.startsWith('UPDATE persistent_agent_command SET ')) {
          const [status,reasonCode,resultJson,id,charId] = values;
          const hit = current().commands.get(id);
          const guarded = /AND command_status='QUEUED'/.test(s);
          if (!hit || hit.charId !== Number(charId) || guarded && hit.status !== 'QUEUED') return [{affectedRows:0}];
          put('commands',id,{...hit,status,reasonCode,resultJson,confirmedAt:NOW}); histories.push([status]); return [{affectedRows:1}];
        }
        if (s.startsWith('DELETE FROM persistent_agent_command WHERE ')) {
          const scoped = /char_id=\?/.test(s);
          const cutoff = NOW - Number(values[scoped ? 1 : 0])*86400_000; let removed = 0;
          const listed = s.match(/action IN \(([^)]+)\)/)?.[1].match(/'([^']+)'/g)?.map(value=>value.slice(1,-1));
          const statuses = s.match(/command_status IN \(([^)]+)\)/)?.[1].match(/'([^']+)'/g)?.map(value=>value.slice(1,-1));
          const limit = /LIMIT \?/.test(s) ? Number(values.at(-1)) : Number(s.match(/LIMIT (\d+)/)?.[1] ?? Infinity);
          for (const [id,r] of current().commands) if ((!scoped || r.charId === Number(values[0])) && (!listed || listed.includes(r.action)) && (!statuses || statuses.includes(r.status)) && r.confirmedAt < cutoff && removed < limit) { remove('commands',id); removed++; }
          return [{affectedRows:removed}];
        }
        if (s === 'SELECT name,guild_id FROM `char` WHERE char_id=? AND account_id=?')
          return [owner && Number(values[0]) > 0 && Number(values[1]) === 8 ? [['測試角色',0]] : []];
        if (s === 'INSERT IGNORE INTO web_auction_player(char_id) VALUES (?)') return [{affectedRows:1}];
        if (s === 'SELECT char_id FROM web_auction_player WHERE char_id=? FOR UPDATE') {
          await lock(`player:${values[0]}`);
          if (local) local.watches = clone(state.watches);
          return [[[values[0]]]];
        }
        if (s === 'SELECT target_id FROM web_auction_watch WHERE char_id=? AND kind=?')
          return [[...current().watches.values()].filter(w => w.charId === Number(values[0]) && w.kind === values[1]).map(w => [w.id])];
        if (s === 'SELECT listing_id FROM g8l_auction_listing WHERE listing_id=?' || s === 'SELECT order_id FROM g8l_auction_order WHERE order_id=?') return [target ? [[values[0]]] : []];
        if (s === 'INSERT INTO web_auction_watch(char_id,kind,target_id) VALUES (?,?,?)') {
          const [charId,kind,id] = values; const key = `${charId}:${kind}:${id}`;
          if (current().watches.has(key)) throw Error('duplicate watch'); put('watches',key,{charId,kind,id}); return [{affectedRows:1}];
        }
        if (s === 'DELETE FROM web_auction_watch WHERE char_id=? AND kind=? AND target_id=?') {
          const key = values.join(':'); const found = current().watches.has(key); remove('watches',key); return [{affectedRows:Number(found)}];
        }
        // These variants deliberately model removed guards as SQL actually would,
        // so owner/attachment mutants fail business assertions, not fixture syntax.
        if (/^SELECT mail_id FROM g8l_mail WHERE mail_id=\?(?: AND dest_char_id=\?)? FOR UPDATE$/.test(s)) {
          const hit = current().mails.get(Number(values[0])); return [hit && (!s.includes('dest_char_id') || hit.recipient === Number(values[1])) ? [[Number(values[0])]] : []];
        }
        if (/^UPDATE g8l_mail SET (is_read|is_starred)=\? WHERE mail_id=\?(?: AND dest_char_id=\?)?$/.test(s)) {
          const hit = current().mails.get(Number(values[1])); if (!hit || s.includes('dest_char_id') && hit.recipient !== Number(values[2])) return [{affectedRows:0}];
          put('mails',Number(values[1]),{...hit,[s.includes('is_read')?'isRead':'isStarred']:Boolean(values[0])}); return [{affectedRows:1}];
        }
        if (s.startsWith('DELETE FROM g8l_mail WHERE mail_id=?')) {
          const hit = current().mails.get(Number(values[0]));
          const allowed = hit && (!s.includes('dest_char_id') || hit.recipient === Number(values[1])) && (!s.includes('NOT EXISTS') || !hit.protectedMail);
          if (allowed) remove('mails',Number(values[0])); return [{affectedRows:Number(!!allowed)}];
        }
        if (s === 'SELECT COUNT(*),COALESCE(SUM(is_read=0),0) FROM g8l_mail WHERE dest_char_id=?') {
          const mails = [...current().mails.values()].filter(m => m.recipient === Number(values[0]));
          return [[[mails.length, mails.filter(m => !m.isRead).length]]];
        }
        if (/^SELECT COUNT\(\*\) FROM g8l_mail WHERE dest_char_id=\? AND is_read=0$/.test(s))
          return [[[[...current().mails.values()].filter(m => m.recipient === Number(values[0]) && !m.isRead).length]]];
        if (/^SELECT COUNT\(\*\) FROM web_auction_watch WHERE char_id=\? AND kind=\?$/.test(s))
          return [[[[...current().watches.values()].filter(w => w.charId === Number(values[0]) && w.kind === values[1]).length]]];
        return unexpected(text);
      },
    };
    return db;
  }
  async function sql(text) {
    statements.push({sql:text,values:[],connectionId:0,inTransaction:false});
    const quoted = "((?:[^'\\\\]|\\\\.|'')*)";
    const insert = text.match(new RegExp("^INSERT IGNORE INTO persistent_agent_command .* VALUES \\('"+quoted+"',(\\d+),'"+quoted+"','"+quoted+"','([a-f0-9]+)',0,'(QUEUED|ACCEPTED)',CURRENT_TIMESTAMP\\(3\\)\\); SELECT ROW_COUNT\\(\\);$", 's'));
    if (insert) {
      const [,id,cid,action,payload,hash,status] = insert;
      if (state.commands.has(id)) return '0';
      row(++sequence,{commandId:id,charId:Number(cid),action,payload:JSON.parse(decodeSql(payload)),payloadHash:hash,status}); return '1';
    }
    if (text.startsWith('SELECT c.command_id,c.char_id,c.action,c.expected_revision,c.command_status,')) {
      const id = text.match(/WHERE c.command_id IN \('([a-f0-9-]{36})'\)/)?.[1];
      const hit = state.commands.get(id); if (!hit) return '';
      const cid = text.match(/AND c.char_id=(\d+)/)?.[1], aid = text.match(/AND s.account_id=(\d+)/)?.[1];
      if (cid && Number(cid) !== hit.charId || aid && Number(aid) !== hit.payload.accountId) return '';
      const fields = [hit.commandId,hit.charId,hit.action,0,hit.status,hit.reasonCode??'','',hit.confirmedAt??'',Buffer.from(hit.resultJson||'').toString('hex'),hit.seq,''];
      if (text.includes(',c.payload_hash,')) fields.push(hit.payloadHash,hit.payload.accountId);
      return fields.join('\t');
    }
    return unexpected(text);
  }
  const frames = [], publishedDurable = [];
  const broker = {settings:{commandSource:'web'},byCharacter:new Map([[7,new Set([{delta:true,closed:false,accountId:8}])]]),
    publish(frame) { publishedDurable.push(clone(state.commands.get(frame.command.commandId))); if (pushFailure) throw Error('broker disconnected'); frames.push(clone(frame)); }};
  return {state,statements,events,boundaryErrors,histories,logs,frames,publishedDurable,broker,sql,pool:{getConnection},seed:row,
    setBeforeQuery(fn) { beforeQuery = fn; }, setBeforeCommit(fn) { beforeCommit = fn; }, setCommitMode(mode) { commitMode = mode; }, setPushFailure(value) { pushFailure = value; }};
}

export function harness(options = {}, executorOptions = {}) {
  const f = createDatabase(options);
  const {createCommandResultPush} = require('../../../ops/ro-stack/command-result-push.mjs');
  const {createAuctionService} = require('../../../ops/ro-stack/auction-service.mjs');
  const {createCommandGate} = require('../../../ops/ro-stack/command-gate.mjs');
  const push = createCommandResultPush({sql:f.sql,broker:f.broker,clock:()=>NOW,log:line=>f.logs.push(line)});
  let executor = executorOptions.executor;
  if (!executor) {
    const {createWebOwnCommandExecutor} = require('../../../ops/ro-stack/web-own-command-executor.mjs');
    const {createAuctionWebHandlers} = require('../../../ops/ro-stack/auction-web-store.mjs');
    executor = createWebOwnCommandExecutor({pool:f.pool,push,handlers:createAuctionWebHandlers(),clock:()=>NOW,log:line=>f.logs.push(line),...executorOptions});
  }
  const service = createAuctionService({pool:f.pool,sql:f.sql,push,executor,catalog:()=>({}),character:async()=>{throw Error('no read-model call in admission');}});
  const gate = createCommandGate({mode:'enforce'});
  const submit = (method,body,who=account) => gate.dispatch({method:'POST',path:method==='watch'?'/api/auction/watch':'/api/auction/mail/meta',body},()=>service[method](who,body));
  const run = async (method,body,who=account) => { const view = await submit(method,body,who); service.submit(who.characterId, view.commandId); await service.idle(); return view; };
  return {...f,push,executor,service,gate,submit,run};
}
