import { createHash } from 'node:crypto';
const int = (v) => Number.isSafeInteger(v) && v > 0;
const uuid = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const fail = (code, status = 422) => { throw Object.assign(new Error(code), { status }); };
export function validateTextMail(body) {
  if (!body || Object.keys(body).some((k) => !['requestId', 'to', 'guild', 'title', 'body'].includes(k)) ||
      !uuid(body.requestId) || typeof body.title !== 'string' || !body.title.trim() || Buffer.byteLength(body.title) > 40 ||
      typeof body.body !== 'string' || Buffer.byteLength(body.body) > 500 ||
      /[\x00-\x1f\x7f]/.test(body.title) || /[\x00-\x09\x0b-\x1f\x7f]/.test(body.body) ||
      (body.guild !== undefined && typeof body.guild !== 'boolean') ||
      (!body.guild && (typeof body.to !== 'string' || !body.to.trim() || Buffer.byteLength(body.to) > 30)) ||
      (body.guild && body.to !== undefined)) fail('MAIL_TEXT_INVALID');
  return body;
}

// Only Web-owned bookkeeping plus player plain-text mail/meta. Never accesses
// inventory, char Zeny, attachments, escrow or Native ledger for writes.
export function createAuctionWebStore(pool, { pruneMailbox } = {}) {
  async function transaction(account, work) {
    if (!int(account?.accountId) || !int(account?.characterId)) fail('login_required', 401);
    const db = await pool.getConnection();
    try {
      await db.beginTransaction();
      const [owner] = await db.query('SELECT name,guild_id FROM `char` WHERE char_id=? AND account_id=?', [account.characterId, account.accountId]);
      if (!owner.length) fail('ownership_conflict', 403);
      await db.query('INSERT IGNORE INTO web_auction_player(char_id) VALUES (?)', [account.characterId]);
      await db.query('SELECT char_id FROM web_auction_player WHERE char_id=? FOR UPDATE', [account.characterId]);
      const value = await work(db, owner[0]);
      await db.commit(); return value;
    } catch (error) { await db.rollback().catch(() => {}); throw error; }
    finally { db.release(); }
  }
  return {
    async watch(account, body) {
      if (!body || Object.keys(body).some((k) => !['kind', 'id', 'enabled'].includes(k)) ||
          !['market', 'orders'].includes(body.kind) || !int(body.id) || typeof body.enabled !== 'boolean') fail('WATCH_INVALID');
      return transaction(account, async (db) => {
        const cid = account.characterId;
        if (!body.enabled) await db.query('DELETE FROM web_auction_watch WHERE char_id=? AND kind=? AND target_id=?', [cid, body.kind, body.id]);
        else {
          const [rows] = await db.query('SELECT target_id FROM web_auction_watch WHERE char_id=? AND kind=?', [cid, body.kind]);
          if (!rows.some((r) => String(r[0]) === String(body.id))) {
            if (rows.length >= 10) fail('WATCH_LIMIT', 409);
            const table = body.kind === 'market' ? 'g8l_auction_listing' : 'g8l_auction_order';
            const key = body.kind === 'market' ? 'listing_id' : 'order_id';
            const [target] = await db.query(`SELECT ${key} FROM ${table} WHERE ${key}=?`, [body.id]);
            if (!target.length) fail('WATCH_TARGET_NOT_FOUND', 404);
            await db.query('INSERT INTO web_auction_watch(char_id,kind,target_id) VALUES (?,?,?)', [cid, body.kind, body.id]);
          }
        }
        return { confirmed: true };
      });
    },
    async mailMeta(account, body) {
      if (!body || Object.keys(body).some((k) => !['id', 'action', 'value'].includes(k)) || !int(body.id) ||
          !['read', 'star', 'delete'].includes(body.action) || (body.action !== 'delete' && typeof body.value !== 'boolean')) fail('MAIL_META_INVALID');
      return transaction(account, async (db) => {
        if (body.action === 'delete') {
          const [r] = await db.query("DELETE FROM g8l_mail WHERE mail_id=? AND dest_char_id=? AND NOT EXISTS (SELECT 1 FROM g8l_mail_attachment a WHERE a.mail_id=g8l_mail.mail_id AND a.state<>'CLAIMED')", [body.id, account.characterId]);
          if (r.affectedRows !== 1) fail('MAIL_PROTECTED_OR_MISSING', 409);
        } else {
          const [existing] = await db.query('SELECT mail_id FROM g8l_mail WHERE mail_id=? AND dest_char_id=? FOR UPDATE', [body.id, account.characterId]);
          if (!existing.length) fail('MAIL_PROTECTED_OR_MISSING', 409);
          const field = body.action === 'read' ? 'is_read' : 'is_starred';
          await db.query(`UPDATE g8l_mail SET ${field}=? WHERE mail_id=? AND dest_char_id=?`, [Number(body.value), body.id, account.characterId]);
        }
        return { confirmed: true };
      });
    },
    async sendText(account, input) {
      const body = validateTextMail(input);
      if (typeof pruneMailbox !== 'function') fail('MAIL_NATIVE_PRUNE_TRANSPORT_MISSING', 503);
      const fingerprint = createHash('sha256').update(JSON.stringify([body.to ?? null, body.guild === true, body.title, body.body])).digest('hex');
      const receipt = await transaction(account, async (db, owner) => {
        const [prior] = await db.query('SELECT payload_hash,receipt_json FROM web_auction_text_request WHERE char_id=? AND request_id=?', [account.characterId, body.requestId]);
        if (prior.length) {
          if (prior[0][0] !== fingerprint) fail('MAIL_REQUEST_ID_REUSED', 409);
          return JSON.parse(prior[0][1]);
        }
        const [[clock]] = await db.query('SELECT ROUND(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000),FLOOR((UNIX_TIMESTAMP()+28800)/86400)');
        const nowMs = Number(clock[0]), now = Math.floor(nowMs / 1000), day = Number(clock[1]), kind = body.guild ? 'GUILD' : 'PLAYER';
        const [[quota]] = await db.query('SELECT COUNT(*),COALESCE(MAX(created_at),0) FROM web_auction_text_request WHERE char_id=? AND kind=? AND day_key=?', [account.characterId, kind, day]);
        if (Number(quota[0]) >= (body.guild ? 3 : 100)) fail('MAIL_DAILY_LIMIT', 429);
        const [[last]] = await db.query('SELECT COALESCE(MAX(created_at),0) FROM web_auction_text_request WHERE char_id=?', [account.characterId]);
        if (nowMs - Number(last[0]) < 1000) fail('MAIL_TOO_FAST', 429);
        let recipients;
        if (body.guild) {
          const [leader] = await db.query('SELECT guild_id FROM guild WHERE guild_id=? AND char_id=?', [owner[1], account.characterId]);
          if (!leader.length) fail('MAIL_GUILD_LEADER_REQUIRED', 403);
          [recipients] = await db.query('SELECT char_id FROM `char` WHERE guild_id=? ORDER BY char_id', [owner[1]]);
        } else [recipients] = await db.query('SELECT char_id FROM `char` WHERE name=? LIMIT 1', [body.to.trim()]);
        if (!recipients.length) fail('MAIL_RECIPIENT_NOT_FOUND', 404);
        for (const [cid] of recipients) await db.query("INSERT INTO g8l_mail(dest_char_id,sender_kind,sender_name,title,body,created_at,source_ref) VALUES (?,'PLAYER',?,?,?,?,?)",
          [cid, owner[0], body.title, body.body, now, `TEXT:${account.characterId}:${body.requestId}:${cid}`]);
        // Auto-prune belongs to Native. Its transport is not present in this
        // baseline; do not silently implement a second attachment deletion path.
        const receipt = { confirmed: true, requestId: body.requestId, recipients: recipients.length, recipientIds: recipients.map(([id]) => Number(id)) };
        await db.query('INSERT INTO web_auction_text_request(char_id,request_id,payload_hash,kind,day_key,created_at,receipt_json) VALUES (?,?,?,?,?,?,?)',
          [account.characterId, body.requestId, fingerprint, kind, day, nowMs, JSON.stringify(receipt)]);
        return receipt;
      });
      // Retry of the same request reuses the committed receipt, never sends again.
      let cleanupPending = false;
      try { for (const id of receipt.recipientIds) await pruneMailbox(id); }
      catch { cleanupPending = true; }
      const { recipientIds, ...publicReceipt } = receipt;
      return { ...publicReceipt, cleanupPending };
    },
  };
}
