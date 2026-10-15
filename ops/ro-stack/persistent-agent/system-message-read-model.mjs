import {decodePublicChatCursor} from '../dashboard/public-chat-contract.mjs';
import {
  SYSTEM_MESSAGE_FEED_LIMIT, SYSTEM_MESSAGE_WINDOW_MINUTES, joinSocialCursor, selectSystemMessageFeed, splitSocialCursor,
} from '../dashboard/system-message-contract.mjs';

// G8L-245: server-wide rAthena broadcasts Native recorded for the system tab.
// A missing read model (Native not yet deployed) fails closed to an empty feed.
export async function readSystemMessageFeed(cursor, { sql, decodeHexText }) {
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
    return { available: true, reason: null, ...selectSystemMessageFeed(rows, cursor) };
  } catch (error) {
    if (/persistent_agent_system_message.*(?:doesn't exist|does not exist)|Unknown table.*persistent_agent_system_message/i.test(String(error?.message ?? error)))
      return { available: false, reason: 'SYSTEM_FEED_UNAVAILABLE', cursor: cursor ?? 0, events: [] };
    throw error;
  }
}

// GET /api/social body parts. The opaque cursor also carries the system feed
// position; a chat reset clears the browser feed, so the system window
// restarts with it. Public chat output and visibility are unchanged.
export async function readSocialFeed(cursorText, readChatFeed, db) {
  const split = splitSocialCursor(cursorText);
  const [chat, system] = await Promise.all([
    readChatFeed(split.chat),
    readSystemMessageFeed(decodePublicChatCursor(split.chat) ? split.system : null, db),
  ]);
  return {
    cursor: joinSocialCursor(chat.cursor, system.cursor),
    reset: chat.reset,
    events: [...chat.events, ...system.events].sort((a, b) => a.at - b.at),
    systemText: { outbound: false, inbound: system.available, reason: system.reason },
  };
}
