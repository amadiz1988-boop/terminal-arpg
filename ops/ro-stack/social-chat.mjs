import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { GLOBAL_CHAT_ACTION, PUBLIC_CHAT_FEED_LIMIT, PUBLIC_CHAT_WINDOW_MINUTES, enabledChatActions, normalizePublicChatRequest, selectPublicChatFeed } from './dashboard/public-chat-contract.mjs';
import { firstJobNavigationRoute, firstJobResumeTarget, firstJobRoute } from './persistent-agent/first-job-content.mjs';
import { planWebRelocation } from './persistent-agent/map-route.mjs';
import { SERVER_AGENT_OWNER } from './persistent-agent/web-canary.mjs';
import { readFile } from './static-file-content-cache.mjs';
import { instanceId } from './web-auth-session.mjs';

// G8L-211 W2 M7: public chat, social rate limit and first-job change (B14) moved verbatim from dashboard.mjs.

// dashboard.mjs imports it and calls configureSocialChat once at boot to hand over what it owns (paths, rate-limit map,
// first-job content, SQL runner, command writers, the chat capability reader); it only runs while serving requests.
let instancesRoot, runtimeMode, socialRateLimits, firstJobContent, serverAgentWarpGraph, HttpError, sql, decodeHexText,
  commandControllerStatus, currentCharacterLiveSnapshot, STATE_REVISION, queueOwnershipCommand, readPublicChatCapability, queueCharacterCommand;
export function configureSocialChat(deps) {
  ({ instancesRoot, runtimeMode, socialRateLimits, firstJobContent, serverAgentWarpGraph, HttpError, sql, decodeHexText,
    commandControllerStatus, currentCharacterLiveSnapshot, STATE_REVISION, queueOwnershipCommand, readPublicChatCapability, queueCharacterCommand } = deps);
}
export { enforceSocialRateLimit, submitPublicChat, readPublicChatFeed, queueJobChangeAction };

function enforceSocialRateLimit(accountId, action) {
  const key = `${accountId}:${action}`,
    now = Date.now(),
    previous = socialRateLimits.get(key) ?? 0,
    wait = action === 'voice' ? 3000 : action.startsWith('chat') ? 800 : 1100;
  if (now - previous < wait) throw new Error('訊息發送過快');
  socialRateLimits.set(key, now);
}

async function submitPublicChat(account, body) {
  const charId = Number(account.characterId);
  const request = normalizePublicChatRequest(body, randomUUID);
  const publicCapability = await readPublicChatCapability(account);
  const capability = { ...publicCapability, ...(request.channel === 'party' ? publicCapability.party : request.channel === 'private' ? publicCapability.whisper : request.channel === 'global' ? publicCapability.global : request.channel === 'guild' ? publicCapability.guild : null) };
  if (!capability.outbound) {
    if (capability.reason === 'CAPABILITY_NOT_NATIVE' && capability.stateRow?.controlOwner !== SERVER_AGENT_OWNER)
      throw new HttpError(409, 'LEGACY_OPENKORE_MIGRATION_REQUIRED');
    throw new HttpError(409, capability.reason);
  }
  enforceSocialRateLimit(account.accountId, request.channel === 'party' ? 'chat_party' : request.channel === 'global' ? 'chat_global' : request.channel === 'guild' ? 'chat_guild' : 'chat_public'); // One text bucket for public+whisper; party, global and guild keep their own.
  const command = await queueOwnershipCommand(account, charId, {
    action: request.action,
    commandId: request.commandId,
    expectedRevision: capability.stateRow.revision,
  }, request.target === null ? { message: request.message } : { target: request.target, message: request.message });
  return { commandId: command.commandId, status: command.status, transport: 'persistent_agent_command' };
}
// Inbound reads Native-confirmed receipts of online Persistent Agent senders (plus the viewer; PK-N5: char.online, not the
// retired live export's resident flag)
// through the (char_id,command_status,requested_at) index, bounded by time.
let globalReconnectRead;
function readGlobalReconnectRows() {
  return globalReconnectRead ??= sql(
    `SELECT c.command_id,c.char_id,ROUND(UNIX_TIMESTAMP(c.confirmed_at)*1000),HEX(c.result_json),c.action FROM persistent_agent_command c WHERE c.action='${GLOBAL_CHAT_ACTION}' AND c.command_status='CONFIRMED' AND c.requested_at>=CURRENT_TIMESTAMP(3)-INTERVAL ${PUBLIC_CHAT_WINDOW_MINUTES} MINUTE AND c.result_json IS NOT NULL ORDER BY c.confirmed_at DESC,c.command_id DESC LIMIT ${PUBLIC_CHAT_FEED_LIMIT};`
  ).finally(() => { globalReconnectRead = undefined; });
}

async function readPublicChatFeed(account, cursorText, globalOnly = false) {
  const viewer = Number(account.characterId);
  const output = globalOnly ? await readGlobalReconnectRows() : await sql(
    `SELECT c.command_id,c.char_id,ROUND(UNIX_TIMESTAMP(c.confirmed_at)*1000),HEX(c.result_json),c.action FROM persistent_agent_state s JOIN \`char\` ch ON ch.char_id=s.char_id STRAIGHT_JOIN persistent_agent_command c FORCE INDEX (ix_agent_command_pending) ON c.char_id=s.char_id AND c.command_status='CONFIRMED' AND c.requested_at>=CURRENT_TIMESTAMP(3)-INTERVAL ${PUBLIC_CHAT_WINDOW_MINUTES} MINUTE WHERE (ch.online=1 OR s.char_id=${viewer}) AND c.action IN (${enabledChatActions().map((action) => `'${action}'`).join(',')}) AND c.result_json IS NOT NULL ORDER BY c.confirmed_at,c.command_id LIMIT 600;`,
  );
  const rows = (output ? output.split(/\r?\n/) : []).filter(Boolean).map((line) => {
    const [commandId, charId, at, hex, action] = line.split('\t');
    let text = '';
    try { text = decodeHexText(hex); } catch { text = ''; }
    return [commandId, charId, at, text, action];
  });
  return selectPublicChatFeed(globalOnly ? rows.filter((row) => row[4] === GLOBAL_CHAT_ACTION) : rows, viewer, cursorText);
}

async function queueJobChangeAction(account, input) {
  const action = String(input.action ?? ''),
    job = String(input.job ?? ''),
    id = instanceId(account.accountId),
    // SERVER_AGENT characters have no OpenKore status.json; their authoritative
    // snapshot comes from the Persistent Agent read model. OpenKore characters
    // still resolve through status.json first (unchanged legacy path).
    snapshot = await currentCharacterLiveSnapshot(account, id);
  if (!snapshot) throw new Error('角色目前不在線上');
  const charId = Number(account.characterId);
  if (
    !['route', 'talk', 'next', 'select', 'close', 'resume'].includes(action)
  )
    throw new Error('無效的轉職操作');
  // Content and eligibility rules are shared by both transports. They are
  // checked before controller routing so a SERVER_AGENT character can never
  // bypass the first-job policy or the creation-time job lock.
  // G8L-108: the academy first-job route (route/talk) is retired; first job is World Tree only.
  if (action === 'route' || action === 'talk') throw new HttpError(409, 'first_job_route_retired');
  let choice = 0;
  if (action === 'select') {
    choice = Number(input.choice);
    if (!Number.isInteger(choice) || choice < 1 || choice > 20)
      throw new Error('無效的 NPC 選項');
  }

  // P2I controller routing. Both first-job route/talk content and resume
  // targets are canonical Quest Runtime content; a SERVER_AGENT character runs
  // them through native navigation/dialog primitives. A SERVER_AGENT character
  // is never silently turned into an OpenKore worker, and an unreadable agent
  // status fails closed. OPENKORE-controlled characters keep the legacy path.
  // G8L-211 P-ASYNC-Q: routed from the Native mirror (0 SQL), like the stat and skill routes.
  const controller = commandControllerStatus(account);
  if (controller.available && controller.controller === SERVER_AGENT_OWNER)
    return await queueServerAgentJobChange(account, {
      action,
      job,
      choice,
      snapshot,
      commandId: input.commandId,
    });
  if (
    !controller.available &&
    controller.unavailableReason === 'agent_status_unavailable'
  )
    throw new HttpError(503, '系統狀態暫時無法讀取，已停止操作以保護角色', 0, '', 'refused');

  // P2-OPENKORE-EXIT-MAINLINE: normal production no longer writes OpenKore .cmd
  // for first-job NPC route/talk/dialog. Legacy OPENKORE controllers get a
  // migration-required refusal; only isolated/closed-test diagnostics may use it.
  if (runtimeMode !== 'isolated-test')
    throw new HttpError(409, 'LEGACY_OPENKORE_MIGRATION_REQUIRED');
  if (action === 'route' || action === 'talk')
    return await queueCharacterCommand(
      account,
      action === 'route' ? 'job_route' : 'job_talk',
      job,
    );
  if (action === 'next')
    return await queueCharacterCommand(account, 'npc_next', '1');
  if (action === 'select')
    return await queueCharacterCommand(account, 'npc_select', String(choice));
  if (action === 'close')
    return await queueCharacterCommand(account, 'npc_close', '1');
  return await queueCharacterCommand(account, 'job_resume', '1');
}

// Native first-job route/talk/resume. Only canonical content is used: the Web
// never supplies coordinates or a job-specific Persistent Agent action. The
// academy dialog is driven by the same generic dialog primitives the P2H bridge
// already uses, so the graduation select (and therefore `jobchange`) remains a
// manual player decision inside the native NPC script.
async function queueServerAgentJobChange(account, { action, job, choice, snapshot, commandId }) {
  const charId = Number(account.characterId);
  const academy = firstJobContent.academy;
  // G8L-211 P-ASYNC-Q: the audit revision comes from the push mirror inside queueOwnershipCommand (no state-row read).
  const expectedRevision = STATE_REVISION;
  if (action === 'route') {
    const route = firstJobRoute(firstJobContent, job);
    // The real Web-create start maps are iz_int/iz_int01..04, but the academy is
    // iz_ac01. Resolve the legitimate cross-map walk from the character's
    // authoritative current position through the canonical rAthena warp graph;
    // only a character already on the academy map uses the single arrival step.
    const currentMap = String(snapshot?.map ?? '').trim();
    if (!currentMap) throw new HttpError(409, 'agent_position_unavailable');
    let routeSteps;
    let policy = 'DIRECT';
    if (currentMap === route.map) {
      routeSteps = firstJobNavigationRoute(route);
    } else {
      const plan = planWebRelocation(
        await serverAgentWarpGraph(),
        currentMap,
        route.map,
      );
      if (!plan.route) throw new HttpError(409, plan.reason ?? 'route_unavailable');
      routeSteps = plan.route;
      policy = plan.policy;
    }
    const command = await queueOwnershipCommand(account, charId, {
      commandId,
      action: 'start_navigation',
      route: routeSteps,
      expectedRevision,
    });
    return {
      executor: 'SERVER_AGENT',
      source: 'persistent_agent',
      action,
      job,
      policy,
      fromMap: currentMap,
      destination: { map: route.map, x: route.x, y: route.y },
      command: command.commandId,
    };
  }
  if (action === 'resume') {
    const target = firstJobResumeTarget(
      firstJobContent,
      Number(snapshot.baseLevel),
    );
    const command = await queueOwnershipCommand(account, charId, {
      commandId,
      action: 'start_navigation',
      route: firstJobNavigationRoute(target),
      expectedRevision,
    });
    return {
      executor: 'SERVER_AGENT',
      source: 'persistent_agent',
      action,
      destination: { map: target.map, x: target.x, y: target.y },
      command: command.commandId,
    };
  }
  if (action === 'talk') {
    const command = await queueOwnershipCommand(account, charId, {
      commandId,
      action: 'talk_to_npc',
      npcName: academy.identity,
      targetMap: academy.map,
      goal: 'dialog',
      expectedRevision,
    });
    return {
      executor: 'SERVER_AGENT',
      source: 'persistent_agent',
      action,
      npcName: academy.identity,
      command: command.commandId,
    };
  }
  if (action === 'select') {
    const command = await queueOwnershipCommand(account, charId, {
      commandId,
      action: 'dialog_select',
      index: choice,
      expectedRevision,
    });
    return {
      executor: 'SERVER_AGENT',
      source: 'persistent_agent',
      action,
      index: choice,
      command: command.commandId,
    };
  }
  const command = await queueOwnershipCommand(account, charId, {
    commandId,
    action: action === 'next' ? 'dialog_next' : 'dialog_close',
    expectedRevision,
  });
  return {
    executor: 'SERVER_AGENT',
    source: 'persistent_agent',
    action,
    command: command.commandId,
  };
}
async function readSocialEvents(id, fallbackSender = '') {
  let text = '';
  try {
    text = await readFile(join(instancesRoot, id, 'social.jsonl'), 'utf8');
  } catch {
    return [];
  }
  return text
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      try {
        const entry = JSON.parse(line);
        if (/^\?+$/u.test(entry?.sender ?? '') && fallbackSender)
          entry.sender = fallbackSender;
        return entry;
      } catch {
        return null;
      }
    })
    .filter(
      (entry) =>
        entry &&
        Number.isFinite(entry.at) &&
        ['chat', 'emotion', 'voice', 'system', 'error'].includes(entry.type) &&
        typeof entry.sender === 'string' &&
        (entry.type !== 'emotion' || entry.sender !== '未知角色') &&
        typeof entry.message === 'string' &&
        !(
          entry.type === 'chat' &&
          /^@web_[a-z0-9_]+(?:\s.*)?$/iu.test(entry.message.trim())
        ),
    );
}
