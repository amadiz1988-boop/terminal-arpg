// AUTO_FARM test model (GraphWalker-style). States are test abstractions; each
// maps to authoritative runtime evidence. This is not a second runtime.

export const FARM_STATES = Object.freeze([
  'PERSISTENT_IDLE', 'START_REQUESTED', 'AUTO_FARM_ACTIVE', 'SCAN', 'TARGET_ACQUIRED',
  'NAVIGATING', 'ENGAGING', 'COMBAT', 'TARGET_LOST', 'MONSTER_KILLED', 'LOOTING',
  'RETARGETING', 'SUPPLY_PENDING', 'SUPPLY_TRAVEL', 'SUPPLY_SERVICE', 'RETURNING_TO_FARM',
  'DEAD', 'RESPAWNING', 'RECOVERING', 'RECONNECTING', 'GOAL_BLOCKED', 'STOP_REQUESTED',
  'STOPPING', 'ERROR', 'SAFE_IDLE',
]);

// Evidence each model state requires, reported beside every visited state.
export const STATE_EVIDENCE = Object.freeze({
  PERSISTENT_IDLE: 'runtimeMode=PERSISTENT_IDLE',
  START_REQUESTED: 'start command submitted (commandId)',
  AUTO_FARM_ACTIVE: 'start command CONFIRMED and runtimeMode=AUTO_FARM',
  SCAN: 'runtimeMode=AUTO_FARM without an engaged target',
  TARGET_ACQUIRED: 'Native AUTO_FARM_ATTACK target=<entity> or first COMBAT_HIT entityId',
  NAVIGATING: 'position change toward the target before its first hit',
  ENGAGING: 'Native AUTO_FARM_ATTACK line for the target',
  COMBAT: 'combat outlet COMBAT_HIT with hpAfter < hpBefore',
  TARGET_LOST: 'Native AUTO_FARM_TARGET_LOST or AUTO_FARM_TARGET_INVALIDATED',
  MONSTER_KILLED: 'combat outlet MONSTER_KILL with RATHENA_FINAL_KILL_CREDIT',
  LOOTING: 'combat outlet LOOT_ACQUIRED plus inventory delta',
  RETARGETING: 'next distinct entityId after a kill or loss',
  SUPPLY_PENDING: 'runtime supply phase reported',
  SUPPLY_TRAVEL: 'map change away from the farm map during supply',
  SUPPLY_SERVICE: 'merchant receipt during supply',
  RETURNING_TO_FARM: 'arrival back on the farm target map after supply or recovery',
  DEAD: 'hp=0 in authoritative live status or PLAYER_DEATH fact',
  RESPAWNING: 'map or position change after death',
  RECOVERING: 'Native RECOVERING_ENTER (low HP survival) or RESPAWNED mode=RECOVERING after death',
  RECONNECTING: 'session re-login with the same controller ownership',
  GOAL_BLOCKED: 'runtime blocked or quarantine reason',
  STOP_REQUESTED: 'stop command submitted (commandId)',
  STOPPING: 'stop command pending',
  ERROR: 'command REJECTED, UNCERTAIN or TIMEOUT',
  SAFE_IDLE: 'runtimeMode=PERSISTENT_IDLE after a blocked or error state',
});

// Active farm states: the runtime may pause for survival recovery, die, start a
// supply trip or be stopped from any of them.
const ACTIVE = Object.freeze(['AUTO_FARM_ACTIVE', 'SCAN', 'TARGET_ACQUIRED', 'NAVIGATING', 'ENGAGING', 'COMBAT',
  'TARGET_LOST', 'MONSTER_KILLED', 'LOOTING', 'RETARGETING']);

const CORE_EDGES = [
  ['PERSISTENT_IDLE', 'START_REQUESTED'],
  ['START_REQUESTED', 'AUTO_FARM_ACTIVE'],
  ['START_REQUESTED', 'ERROR'],
  ['AUTO_FARM_ACTIVE', 'SCAN'],
  ['SCAN', 'TARGET_ACQUIRED'],
  ['TARGET_ACQUIRED', 'NAVIGATING'],
  ['TARGET_ACQUIRED', 'ENGAGING'],
  ['NAVIGATING', 'ENGAGING'],
  ['ENGAGING', 'COMBAT'],
  ['COMBAT', 'MONSTER_KILLED'],
  ['COMBAT', 'TARGET_LOST'],
  ['ENGAGING', 'TARGET_LOST'],
  ['MONSTER_KILLED', 'LOOTING'],
  ['MONSTER_KILLED', 'RETARGETING'],
  ['LOOTING', 'RETARGETING'],
  ['TARGET_LOST', 'RETARGETING'],
  ['RETARGETING', 'TARGET_ACQUIRED'],
  ['RETARGETING', 'SCAN'],
  ['AUTO_FARM_ACTIVE', 'SUPPLY_PENDING'],
  ['SCAN', 'SUPPLY_PENDING'],
  ['SUPPLY_PENDING', 'SUPPLY_TRAVEL'],
  ['SUPPLY_TRAVEL', 'SUPPLY_SERVICE'],
  ['SUPPLY_SERVICE', 'RETURNING_TO_FARM'],
  ['SUPPLY_SERVICE', 'GOAL_BLOCKED'],
  ['SUPPLY_TRAVEL', 'GOAL_BLOCKED'],
  ['RETURNING_TO_FARM', 'AUTO_FARM_ACTIVE'],
  ['COMBAT', 'DEAD'],
  ['DEAD', 'RESPAWNING'],
  ['RESPAWNING', 'RECOVERING'],
  ['RECOVERING', 'RETURNING_TO_FARM'],
  ['RECOVERING', 'GOAL_BLOCKED'],
  ['AUTO_FARM_ACTIVE', 'RECONNECTING'],
  ['SCAN', 'RECONNECTING'],
  ['RECONNECTING', 'AUTO_FARM_ACTIVE'],
  ['RECONNECTING', 'SAFE_IDLE'],
  ['GOAL_BLOCKED', 'SAFE_IDLE'],
  ['AUTO_FARM_ACTIVE', 'STOP_REQUESTED'],
  ['SCAN', 'STOP_REQUESTED'],
  ['COMBAT', 'STOP_REQUESTED'],
  ['STOP_REQUESTED', 'STOPPING'],
  ['STOP_REQUESTED', 'PERSISTENT_IDLE'],
  ['STOPPING', 'PERSISTENT_IDLE'],
  ['STOP_REQUESTED', 'ERROR'],
  ['ERROR', 'SAFE_IDLE'],
  ['SAFE_IDLE', 'START_REQUESTED'],
  // Real Native behavior observed in replay: the final blow is not logged as a
  // hit, and a target can be invalidated right after acquisition.
  ['ENGAGING', 'MONSTER_KILLED'],
  ['TARGET_ACQUIRED', 'TARGET_LOST'],
  ['RECOVERING', 'SCAN'],
  ['RECOVERING', 'TARGET_ACQUIRED'],
  ['RECOVERING', 'ENGAGING'],
  ['RECOVERING', 'COMBAT'],
  ['RECOVERING', 'DEAD'],
  ['GOAL_BLOCKED', 'DEAD'],
  ['GOAL_BLOCKED', 'RETURNING_TO_FARM'],
  ['GOAL_BLOCKED', 'STOP_REQUESTED'],
  ['SUPPLY_PENDING', 'SUPPLY_SERVICE'],
  ['RETURNING_TO_FARM', 'STOP_REQUESTED'],
  ['RECOVERING', 'STOP_REQUESTED'],
  ['DEAD', 'STOP_REQUESTED'],
  ['RESPAWNING', 'STOP_REQUESTED'],
];

const DERIVED_EDGES = ACTIVE.flatMap((state) => [
  [state, 'RECOVERING'], [state, 'DEAD'], [state, 'SUPPLY_PENDING'], [state, 'STOP_REQUESTED'], [state, 'GOAL_BLOCKED'],
]).filter(([from, to]) => !CORE_EDGES.some(([left, right]) => left === from && right === to));

export const FARM_EDGES = Object.freeze([...CORE_EDGES, ...DERIVED_EDGES]
  .filter(([from, to], index, all) => all.findIndex(([left, right]) => left === from && right === to) === index));
export const CORE_FARM_EDGES = Object.freeze([...CORE_EDGES]);

export function edgeKey(from, to) {
  return from + '->' + to;
}

export function farmGraph(edges = FARM_EDGES) {
  const graph = new Map(FARM_STATES.map((state) => [state, new Set()]));
  for (const [from, to] of edges) graph.get(from)?.add(to);
  return graph;
}

const GRAPH = farmGraph();
const CORE_GRAPH = farmGraph(CORE_EDGES);

export function transitionAllowed(from, to, graph = GRAPH) {
  return from === to || graph.get(from)?.has(to) === true;
}

// Records observed model states; invalid transitions stay in the report.
export class ModelTrace {
  constructor() {
    this.states = [];
    this.edges = [];
    this.invalid = [];
  }

  get current() {
    return this.states.at(-1)?.state ?? null;
  }

  visit(state, evidence = null, at = Date.now()) {
    if (!FARM_STATES.includes(state)) {
      this.invalid.push({ from: this.current, to: state, at, reason: 'UNKNOWN_STATE' });
      return false;
    }
    const previous = this.current;
    if (previous === state) return true;
    this.states.push({ state, evidence, at });
    if (previous) {
      if (transitionAllowed(previous, state)) this.edges.push([previous, state]);
      else this.invalid.push({ from: previous, to: state, at, evidence, reason: 'EDGE_NOT_IN_MODEL' });
    }
    return true;
  }

  toJSON() {
    return { states: this.states, edges: this.edges, invalid: this.invalid };
  }
}

export function coverage(traces = []) {
  const visitedStates = new Set();
  const visitedEdges = new Set();
  const invalid = [];
  for (const trace of traces) {
    for (const entry of trace.states ?? []) visitedStates.add(entry.state);
    for (const [from, to] of trace.edges ?? []) visitedEdges.add(edgeKey(from, to));
    invalid.push(...(trace.invalid ?? []));
  }
  const uncoveredStates = FARM_STATES.filter((state) => !visitedStates.has(state));
  const uncoveredEdges = FARM_EDGES.map(([from, to]) => edgeKey(from, to))
    .filter((key) => !visitedEdges.has(key));
  const percent = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
  return {
    stateTotal: FARM_STATES.length,
    stateVisited: FARM_STATES.length - uncoveredStates.length,
    stateCoveragePercent: percent(FARM_STATES.length - uncoveredStates.length, FARM_STATES.length),
    edgeTotal: FARM_EDGES.length,
    edgeVisited: FARM_EDGES.length - uncoveredEdges.length,
    edgeCoveragePercent: percent(FARM_EDGES.length - uncoveredEdges.length, FARM_EDGES.length),
    uncoveredStates,
    uncoveredEdges,
    invalidTransitions: invalid,
  };
}

// Shortest legal path between model states (BFS), used for repro paths. The
// core lifecycle graph is preferred so a repro follows the ordinary player
// flow; the full graph is used only when the core graph cannot reach the target.
export function shortestPath(from, to, graph = null) {
  if (!graph) return shortestPath(from, to, CORE_GRAPH) ?? shortestPath(from, to, GRAPH);
  if (from === to) return [from];
  const queue = [[from]];
  const seen = new Set([from]);
  while (queue.length) {
    const path = queue.shift();
    for (const next of graph.get(path.at(-1)) ?? []) {
      if (seen.has(next)) continue;
      const candidate = [...path, next];
      if (next === to) return candidate;
      seen.add(next);
      queue.push(candidate);
    }
  }
  return null;
}
