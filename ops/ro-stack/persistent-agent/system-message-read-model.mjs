import {GLOBAL_CHAT_ACTION, parsePublicChatReceipt} from '../dashboard/public-chat-contract.mjs';
import {
  SYSTEM_MESSAGE_FEED_LIMIT, SYSTEM_MESSAGE_WINDOW_MINUTES, joinSocialCursor, selectSystemMessageFeed, splitSocialCursor,
} from '../dashboard/system-message-contract.mjs';

// G8L-245: server-wide rAthena broadcasts Native recorded for the system tab.
// A missing read model (Native not yet deployed) fails closed to an empty feed.
export async function readSystemMessageFeed(cursor, { sql, decodeHexText }, options = {}) {
  const after = cursor === null ? '' : `AND m.cursor>${Number(cursor)} `;
  try {
    const output = await sql(
      `SELECT m.cursor,ROUND(UNIX_TIMESTAMP(m.occurred_at)*1000),HEX(m.facts) FROM persistent_agent_system_message m WHERE m.occurred_at>=CURRENT_TIMESTAMP(3)-INTERVAL ${SYSTEM_MESSAGE_WINDOW_MINUTES} MINUTE ${after}ORDER BY m.cursor ${cursor === null ? 'DESC' : 'ASC'} LIMIT ${SYSTEM_MESSAGE_FEED_LIMIT};`,
    );
    const rows = (output ? output.split(/\r?\n/) : []).filter(Boolean).map((line) => {
      const [id, at, hex] = line.split('\t');
      let text = '';
      try { text = decodeHexText(hex); } catch { text = ''; }
      return [id, at, text];
    });
    return { available: true, reason: null, ...selectSystemMessageFeed(rows, cursor, undefined, options) };
  } catch (error) {
    if (/persistent_agent_system_message.*(?:doesn't exist|does not exist)|Unknown table.*persistent_agent_system_message/i.test(String(error?.message ?? error)))
      return { available: false, reason: 'SYSTEM_FEED_UNAVAILABLE', cursor: cursor ?? 0, events: [] };
    throw error;
  }
}

// G8L-239: confirmed Native global chat lines (viewer independent: every online
// character received them) so their system-tab mirrors can be suppressed. Only
// read when the global chat feed is enabled; otherwise the mirror is the only copy.
export async function readGlobalChatMirrors({ sql, decodeHexText }) {
  const output = await sql(
    `SELECT c.command_id,c.char_id,ROUND(UNIX_TIMESTAMP(c.confirmed_at)*1000),HEX(c.result_json),c.action FROM persistent_agent_command c WHERE c.action='${GLOBAL_CHAT_ACTION}' AND c.command_status='CONFIRMED' AND c.requested_at>=CURRENT_TIMESTAMP(3)-INTERVAL ${SYSTEM_MESSAGE_WINDOW_MINUTES} MINUTE AND c.result_json IS NOT NULL ORDER BY c.confirmed_at,c.command_id LIMIT 600;`,
  );
  return (output ? output.split(/\r?\n/) : []).filter(Boolean).map((line) => {
    const [commandId, charId, at, hex, action] = line.split('\t');
    let text = '';
    try { text = decodeHexText(hex); } catch { text = ''; }
    return parsePublicChatReceipt([commandId, charId, at, text, action]);
  }).filter(Boolean);
}

// GET /api/social body parts. The opaque cursor also carries the system feed
// position; a chat reset clears the browser feed, so the system window
// restarts with it. Public chat output and visibility are unchanged.
// globalMirrors (G8L-239): true when the global chat feed is enabled, which
// drops the system-tab copy of each global chat line (never real broadcasts).
export async function readSocialFeed(cursorText, readChatFeed, db, globalMirrors = false) {
  const split = splitSocialCursor(cursorText);
  const [chat, mirrors] = await Promise.all([
    readChatFeed(split.chat),
    globalMirrors ? readGlobalChatMirrors(db) : undefined,
  ]);
  // chat.reset: no chat cursor, or a chat gap re-entry (#266 M3); either way the browser feed restarts.
  const system = await readSystemMessageFeed(chat.reset ? null : split.system, db, { mirrors });
  return {
    cursor: joinSocialCursor(chat.cursor, system.cursor),
    reset: chat.reset,
    events: [...chat.events, ...system.events].sort((a, b) => a.at - b.at),
    systemText: { outbound: false, inbound: system.available, reason: system.reason },
  };
}
