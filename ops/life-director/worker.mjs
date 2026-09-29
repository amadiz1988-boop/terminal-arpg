// Life Director V1: one scheduling pass. All I/O is injected so the pass is
// deterministic under test. The MariaDB adapter (store.mjs builders) and the
// process loop are wired separately and are not started by this module.
//
// Guarantees per resident per pass:
// - the kill switch is checked first; when off nothing is written;
// - the decision state is saved with CAS before any command is enqueued, so a
//   concurrent writer can never cause a command without a recorded decision;
// - at most one PA command (macro step or chat reply), tracked as pending;
// - every decision, including WAIT and STAND_DOWN, is recorded with reasons.

import { DEFAULT_CONFIG, Outcome, decide, initialState } from './policy.mjs';
import { DEFAULT_LIMITS, composeReply, planReply, pruneUsage } from './dialogue.mjs';
import { generateGenesis, personaStyle, personalizeConfig } from './genesis.mjs';

const SPEAKING = new Set([Outcome.CONTINUE, Outcome.OBSERVE]);

export async function runTick({ io, now, config = DEFAULT_CONFIG, limits = DEFAULT_LIMITS, provider = null }) {
  if (!(await io.enabled())) return { stopped: true, reason: 'KILL_SWITCH', decisions: [] };
  const decisions = [];
  let usage = pruneUsage(await io.loadUsage(), now);
  for (const resident of await io.listResidents()) {
    const stored = await io.loadState(resident.charId);
    const state = stored ?? initialState({
      charId: resident.charId, accountId: resident.accountId, authority: resident.authority,
      authorityEpoch: resident.authorityEpoch, profile: resident.profile,
    });
    state.inboxCursor ??= 0;
    state.lastReplyAt ??= {};
    // Genesis is generated once and stored; a reload never re-rolls it.
    state.genesis ??= resident.genesis ?? generateGenesis(state.charId);
    const personal = personalizeConfig(config, state.genesis.temperament);
    const observation = await io.loadObservation(state, now);
    const decision = decide(state, observation, personal);
    let next = decision.nextState;
    let command = decision.command;
    let replySource = null;

    if (!command && SPEAKING.has(decision.outcome) && observation.live?.resident) {
      const inbox = await io.loadInbox(state.charId, state.inboxCursor);
      for (const message of inbox) {
        next.inboxCursor = Math.max(next.inboxCursor, message.inboxId);
        if (message.kind === 'AREA' && !personal.replyToAreaMentions) continue;
        const plan = planReply({ message, residentName: resident.name, residentId: state.charId, usage, now, limits, lastReplyAt: next.lastReplyAt });
        if (plan.mode === 'SKIP') continue;
        const reply = await composeReply({
          plan, provider, persona: { name: resident.name, style: personaStyle(state.genesis.temperament) },
          facts: observation.facts ?? [], message, limits, seed: message.inboxId,
          busy: observation.live.agentMode === 'AUTO_FARM',
        });
        if (!reply.text) continue;
        if (reply.source === 'LLM') usage.calls.push({ at: now, residentId: state.charId, sender: message.senderName });
        next.lastReplyAt[message.senderName] = now;
        command = {
          action: 'social_private',
          payload: { target: message.senderName, message: reply.text },
          issuer: 'LIFE_DIRECTOR',
          authorityEpoch: next.authorityEpoch,
          expectedRevision: observation.live.revision,
        };
        next.pendingCommand = { goal: 'REPLY', step: 'REPLY', commandId: null };
        replySource = reply.source;
        break;
      }
    }

    let commandId = null;
    if (command) {
      commandId = io.newCommandId();
      next.pendingCommand = { ...next.pendingCommand, commandId };
    }
    const saved = await io.saveState(next, stored ? stored.revision : null);
    if (!saved) {
      const entry = { charId: state.charId, authorityEpoch: next.authorityEpoch, outcome: 'CAS_CONFLICT', reasons: ['STATE_REVISION_CHANGED'] };
      await io.recordDecision(entry);
      decisions.push(entry);
      continue;
    }
    if (command) await io.enqueueCommand({ commandId, charId: state.charId, ...command });
    const top = next.goalStack[next.goalStack.length - 1];
    const entry = {
      charId: state.charId,
      authorityEpoch: next.authorityEpoch,
      outcome: command && decision.outcome !== Outcome.ISSUE ? 'REPLY' : decision.outcome,
      goal: top?.goal ?? null,
      reasons: decision.reasons,
      commandId,
      commandAction: command?.action ?? null,
      replySource,
    };
    await io.recordDecision(entry);
    decisions.push(entry);
  }
  await io.saveUsage(usage);
  return { stopped: false, decisions };
}
