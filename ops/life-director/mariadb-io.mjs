// Life Director: MariaDB adapter (G8L-78). Implements the io contract used by
// worker.mjs runTick. Reads Native-owned tables only through SELECT; writes
// only Life Director tables plus fenced persistent_agent_command rows
// (issuer LIFE_DIRECTOR, authority epoch). No gameplay state is written here.

import { randomUUID } from 'node:crypto';
import { commandInsertSql, decisionInsertSql, diaryInsertSql, escapeSql, stateCasUpdateSql, stateInsertSql, thoughtInsertSql, thoughtPruneSql } from './store.mjs';

const DAY = 86_400_000;
const TAIPEI_OFFSET = 8 * 3_600_000;
// PA runtime phases owned by PA reflexes (supply, recovery, death handling).
export const REFLEX_PHASE = /^(SUPPLY|RECOVER|RETURN|DEATH|RESPAWN|STORAGE|RELOCATION)/;
const CHAR = '`char`';

const uint = (v, name) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0) throw new TypeError(name);
  return n;
};
const hexText = (hex) => (hex ? Buffer.from(String(hex), 'hex').toString('utf8') : '');
const missingTable = (error) => /ER_NO_SUCH_TABLE|doesn't exist/i.test(String(error?.code ?? '') + String(error?.message ?? ''));
// mysql2 may return a JSON-checked column as a string, a Buffer or an already
// parsed object depending on server metadata; accept all three.
export const parseJson = (value, fallback) => {
  if (value && typeof value === 'object' && !Buffer.isBuffer(value)) return value;
  try { return JSON.parse(Buffer.isBuffer(value) ? value.toString('utf8') : value); } catch { return fallback; }
};

export function createMariaDbIo({ db, world = null }) {
  const rows = async (sql) => (await db.pool.query(sql))[0];
  const affected = async (sql) => Number((await db.pool.query(sql))[0]?.affectedRows ?? 0);

  return {
    async enabled() {
      try { return Number((await rows('SELECT enabled FROM life_director_control WHERE id=1'))[0]?.[0]) === 1; }
      catch (error) { if (missingTable(error)) return false; throw error; }
    },

    async listResidents() {
      const out = await rows(
        'SELECT r.char_id,a.account_id,a.control_authority,a.authority_epoch,HEX(c.name),r.profile_json ' +
        'FROM life_director_resident r JOIN persistent_agent_control_authority a ON a.char_id=r.char_id ' +
        `JOIN ${CHAR} c ON c.char_id=r.char_id ` +
        "WHERE r.enabled=1 AND a.control_authority IN ('WORLD_OWNED','AUTONOMOUS') ORDER BY r.char_id LIMIT 500");
      return out.map(([charId, accountId, authority, epoch, nameHex, profile]) => ({
        charId: Number(charId), accountId: Number(accountId), authority, authorityEpoch: Number(epoch),
        name: hexText(nameHex), profile: parseJson(profile, {}),
      }));
    },

    async loadState(charId) {
      const [row] = await rows(`SELECT revision,state_json FROM life_director_state WHERE char_id=${uint(charId, 'charId')}`);
      if (!row) return null;
      return { ...parseJson(row[1], {}), revision: Number(row[0]) };
    },

    async saveState(state, expectedRevision) {
      if (expectedRevision == null) return (await affected(stateInsertSql(state))) === 1;
      return (await affected(stateCasUpdateSql(state, expectedRevision))) === 1;
    },

    async loadObservation(state, now) {
      const charId = uint(state.charId, 'charId');
      const [auth] = await rows(`SELECT control_authority,authority_epoch FROM persistent_agent_control_authority WHERE char_id=${charId}`);
      const [linked] = await rows(`SELECT COUNT(*) FROM account_external_identity WHERE account_id=${uint(state.accountId, 'accountId')} AND provider='discord'`);
      const [l] = await rows(
        'SELECT l.resident,l.map,l.runtime_phase,TIMESTAMPDIFF(MICROSECOND,l.updated_at,NOW(3)) DIV 1000,' +
        "s.revision,COALESCE(NULLIF(s.agent_mode,''),l.agent_mode),s.target_map,c.base_level,c.save_map " +
        'FROM persistent_agent_live_status l JOIN persistent_agent_state s ON s.char_id=l.char_id ' +
        `JOIN ${CHAR} c ON c.char_id=l.char_id WHERE l.char_id=${charId}`);
      const live = l ? {
        resident: Number(l[0]) === 1, map: l[1], ageMs: Number(l[3]), revision: Number(l[4]), agentMode: l[5],
        reflexActive: REFLEX_PHASE.test(String(l[2] ?? '')), baseLevel: Number(l[7]),
        farmMap: l[5] === 'AUTO_FARM' ? (l[6] || null) : null,
      } : null;
      let pendingCommand = null;
      if (state.pendingCommand?.commandId) {
        const [p] = await rows(`SELECT command_status,reason_code,result_json FROM persistent_agent_command WHERE command_id='${escapeSql(state.pendingCommand.commandId)}'`);
        pendingCommand = p ? { status: p[0] === 'FAILED' ? 'REJECTED' : p[0], reason: p[1] ?? null, result: parseJson(p[2], null) } : { status: 'QUEUED' };
      }
      const events = (await rows(
        `SELECT event_id,event_type,map,facts FROM persistent_life_event WHERE char_id=${charId} AND event_id>${uint(state.ledgerCursor ?? 0, 'cursor')} ORDER BY event_id LIMIT 200`))
        .map(([eventId, type, map, facts]) => ({ eventId: Number(eventId), type, map, facts: parseJson(facts, {}) }));
      return {
        now,
        authority: auth ? { value: auth[0], epoch: Number(auth[1]) } : { value: 'PLAYER_DIRECTED', epoch: 0 },
        discordLinked: Number(linked?.[0] ?? 0) > 0,
        live,
        pendingCommand,
        events,
        huntOptions: world && l ? world.huntOptions(l[8]) : undefined,
        mapNames: world?.mapNames ?? {},
        facts: [],
      };
    },

    async loadInbox(charId, afterId) {
      try {
        return (await rows(
          'SELECT inbox_id,kind,sender_char_id,HEX(sender_name),HEX(message),UNIX_TIMESTAMP(created_at)*1000 FROM persistent_agent_inbox ' +
          `WHERE char_id=${uint(charId, 'charId')} AND inbox_id>${uint(afterId ?? 0, 'afterId')} ORDER BY inbox_id LIMIT 20`))
          .map(([inboxId, kind, senderCharId, name, message, at]) => ({
            inboxId: Number(inboxId), kind, senderCharId: Number(senderCharId), senderName: hexText(name), text: hexText(message), at: Number(at),
          }));
      } catch (error) { if (missingTable(error)) return []; throw error; }
    },

    // One game day (Asia/Taipei) of ledger facts and delivered messages.
    async loadDayRecord(charId, day) {
      const id = uint(charId, 'charId');
      const start = uint(day, 'day') * DAY - TAIPEI_OFFSET;
      const between = (col) => `${col}>=FROM_UNIXTIME(${start / 1000}) AND ${col}<FROM_UNIXTIME(${(start + DAY) / 1000})`;
      const events = (await rows(`SELECT event_type,map FROM persistent_life_event WHERE char_id=${id} AND ${between('occurred_at')} ORDER BY event_id LIMIT 5000`))
        .map(([type, map]) => ({ type, map }));
      let messages = [];
      try {
        messages = (await rows(`SELECT HEX(sender_name) FROM persistent_agent_inbox WHERE char_id=${id} AND ${between('created_at')} LIMIT 500`))
          .map(([name]) => ({ senderName: hexText(name) }));
      } catch (error) { if (!missingTable(error)) throw error; }
      return { events, messages };
    },

    async saveDiary(entry) { await rows(diaryInsertSql(entry)); },
    newCommandId: () => randomUUID(),
    async enqueueCommand(command) { await rows(commandInsertSql(command)); },
    async recordDecision(entry) { await rows(decisionInsertSql(entry)); },
    async recordThoughts(charId, lines) {
      if (!lines?.length) return;
      await rows(thoughtInsertSql(charId, lines));
      await rows(thoughtPruneSql(charId));
    },

    async loadUsage() {
      try {
        const [row] = await rows('SELECT usage_json FROM life_director_control WHERE id=1');
        return parseJson(row?.[0], { calls: [] });
      } catch (error) { if (missingTable(error)) return { calls: [] }; throw error; }
    },
    async saveUsage(usage) {
      await rows(`UPDATE life_director_control SET usage_json='${escapeSql(JSON.stringify(usage ?? { calls: [] }))}',updated_at=CURRENT_TIMESTAMP(3) WHERE id=1`);
    },
  };
}
