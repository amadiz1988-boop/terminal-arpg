// Offline replay of an existing Native map-server log for one character.
// Read-only: no login, no command. Produces the same correlation, model,
// invariant and first-broken-transition evidence as a live window.
import { readFileSync } from 'node:fs';
import {
  nativeEventsForChar, correlateTargets, verifyLoot, eventsAfterStop, attacksWhileDead, deathCycles,
  supplyCycles, nativeModelTrace, survivalFindings,
} from './events.mjs';
import { evaluateInvariants } from './invariants.mjs';
import { supplyTriggerInvariants } from './supply-trigger.mjs';
import { ScenarioResult, STATUS } from './report.mjs';

export function replayNativeLog({ path, charId, policy = null, lines = null, supplyPolicy = null }) {
  const result = new ScenarioResult('R_native_log_replay', { charId: Number(charId), log: path, mode: 'HISTORICAL_REPLAY' });
  const source = lines ?? readFileSync(path, 'utf8').split(/\r?\n/);
  const events = nativeEventsForChar(source, charId);
  if (!events.length) return result.block('NO_EVENTS_FOR_CHARACTER').finish(STATUS.BLOCKED);
  const correlation = correlateTargets(events);
  const deaths = deathCycles(events);
  const survival = survivalFindings(events);
  const supply = supplyCycles(events);
  const loot = verifyLoot(events);
  loot.readbackChecked = false;
  loot.readbackReason = 'HISTORICAL_REPLAY_HAS_NO_INVENTORY_READBACK';
  const stop = events.some((event) => event.name === 'AUTO_FARM_STOPPED') ? eventsAfterStop(events) : undefined;
  result.invariants = evaluateInvariants({
    correlation,
    loot,
    deadAttacks: attacksWhileDead(events),
    stop,
    staleEvents: 0,
    retry: { deathCycles: deaths, maxAttempts: policy?.supply?.supplyMaxAttempts ?? null, reacquiredDuringExclusion: [],
      supplyStarts: events.filter((event) => event.name === 'SUPPLY_STARTED').length,
      supplyCompletions: events.filter((event) => event.name === 'SUPPLY_COMPLETE').length },
  });
  // G8L-93: Supply trigger invariants (see supply-trigger.mjs for the product rule).
  const supplyTrigger = supplyTriggerInvariants({ events, policy: supplyPolicy });
  result.invariants.push(...supplyTrigger.invariants);
  result.model = nativeModelTrace(events).toJSON();
  const names = {};
  for (const event of events) names[event.name] = (names[event.name] ?? 0) + 1;
  result.evidence = {
    events: events.length,
    names,
    correlation: { engagements: correlation.engagements.length, kills: correlation.kills.length,
      distinctTargets: correlation.distinctTargets, endReasons: correlation.endReasons,
      duplicateKills: correlation.duplicateKills, anomalies: correlation.anomalies.map((entry) => entry.kind) },
    deaths,
    survival,
    supply,
    supplyTrigger: { cycles: supplyTrigger.cycles, maintenanceCycles: supplyTrigger.maintenanceCycles,
      dueWindows: supplyTrigger.dueWindows, missedDeaths: supplyTrigger.missedDeaths },
    lootPicked: loot.picked,
  };
  result.step('target -> hit -> kill chain present', correlation.kills.length > 0 && events.some((event) => event.name === 'AUTO_FARM_HIT'));
  result.step('every kill attributed to an engagement', correlation.killsWithoutTarget === 0 && correlation.duplicateKills === 0);
  result.step('no attack while dead', attacksWhileDead(events).length === 0);
  const unrecovered = deaths.filter((cycle) => cycle.postDeathHit === null);
  result.step('every death recovered to a real hit', unrecovered.length === 0, unrecovered);
  result.step('no death after blocked survival recovery', survival.length === 0,
    survival.map((entry) => ({ deathIndex: entry.deathIndex, reasons: entry.reasons })));
  const missed = supplyTrigger.missedDeaths;
  result.step('no death caused by a missed Supply trigger', missed.length === 0, missed);
  if (missed.length)
    result.fail({ layer: 'SUPPLY_TRIGGER', lastConfirmedGood: 'RECOVERING_ENTER (low HP detected)',
      expected: 'SUPPLY_REQUIRED -> stop new combat -> Butterfly Wing -> Saved Town -> Supply -> return -> resume',
      actual: missed.length + ' death(s) after RECOVERY_BLOCKED without a Supply start (' +
        [...new Set(missed.flatMap((entry) => entry.supply))].join(', ') + ')',
      transition: missed[0].transition });
  else if (survival.length)
    result.fail({ layer: 'RECOVERY', lastConfirmedGood: 'RECOVERING_ENTER (low HP detected)',
      expected: 'a legal recovery action (item, sit or skill) or a safe exit before HP reaches 0',
      actual: survival.length + ' deaths after RECOVERY_BLOCKED ' + [...new Set(survival.flatMap((entry) => entry.reasons))].join(', '),
      transition: 'RECOVERING_ENTER -> RECOVERY_BLOCKED -> DEAD_ENTER' });
  else if (unrecovered.length)
    result.fail({ layer: 'RECOVERY', lastConfirmedGood: 'RESPAWNED', expected: 'return to farm and a real hit',
      actual: unrecovered.length + ' death cycle(s) without a post-death hit' });
  return result.finish();
}
