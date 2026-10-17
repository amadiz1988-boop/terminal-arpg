// Presentation-only sequencing. The Dashboard response and live projection
// remain the authority for accepting travel and confirming arrival.
export function waitForTravelAuthority({predicate, timeoutMs, command, getPlayer, waiters, commands}) {
  return new Promise((resolve, reject) => {
    let timer = null, settled = false;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      waiters.delete(check);
      fn(value);
    };
    const check = () => {const player = getPlayer(); if (predicate({player})) settle(resolve, player);};
    const terminal = row => ['REJECTED', 'FAILED', 'CANCELLED'].includes(row?.status) &&
      row.reasonCode !== 'SUPPLY_RESTART_RETRY_REQUIRED';
    const failed = row => {if (terminal(row)) settle(reject, new Error(row.reasonCode || 'WORLD_MAP_TELEPORT_REJECTED'));};
    waiters.add(check);
    timer = setTimeout(() => settle(reject, new Error('伺服器尚未確認傳送，請查看角色目前地圖')), timeoutMs);
    if (command?.commandId) {
      failed(command);
      if (!settled && commands?.wait)
        void commands.wait(command.commandId, {timeoutMs, until: terminal}).then(failed);
    }
    if (!settled) check();
  });
}
export function createWorldMapTeleportPresentation(adapter) {
  let state = 'IDLE';
  let generation = 0;
  let arrived = false;
  let mediaComplete = false;
  let destination = null;

  const stage = (next) => {
    state = next;
    adapter.onStage(next);
  };
  const active = () => ['PREFLIGHT_PENDING', 'TELEPORT_CONFIRMED',
    'FINAL_TELEPORT', 'WAIT_FOR_ARRIVAL'].includes(state);
  const stopSelection = () => {};
  const stopTransition = () => adapter.stopPresentation();
  const finish = () => {
    if (!arrived || !mediaComplete || !active()) return;
    const completed = destination;
    stage('ARRIVED');
    adapter.resumeBgm(completed.mapId);
    adapter.onComplete(completed);
  };
  const fail = (error) => {
    generation += 1;
    stopSelection();
    stopTransition();
    destination = null;
    arrived = false;
    mediaComplete = false;
    stage('IDLE');
    adapter.resumeBgm();
    adapter.onFailure(error);
  };

  return {
    get state() { return state; },
    isTransitionActive: active,
    open() {
      if (state !== 'IDLE' && state !== 'ARRIVED') return false;
      generation += 1;
      arrived = false;
      mediaComplete = false;
      destination = null;
      stage('MAP_PORTAL_OPEN');
      return true;
    },
    beginSubmission() {
      if (state !== 'MAP_PORTAL_OPEN') return false;
      stage('PREFLIGHT_PENDING');
      return true;
    },
    preflightRejected() {
      if (state !== 'PREFLIGHT_PENDING') return false;
      stage('MAP_PORTAL_OPEN');
      return true;
    },
    preflightAccepted(nextDestination) {
      if (state !== 'PREFLIGHT_PENDING' || !nextDestination?.mapId)
        return false;
      destination = nextDestination;
      stopSelection();
      adapter.pauseBgm();
      const ticket = ++generation;
      stage('TELEPORT_CONFIRMED');
      void (async () => {
        try {
          await adapter.playPresentation(destination);
          if (ticket !== generation) return;
          mediaComplete = true;
          if (arrived) finish();
          else stage('WAIT_FOR_ARRIVAL');
        } catch (error) {
          // Media failure is presentation-only; authority keeps running.
          if (ticket !== generation) return;
          adapter.showFallback?.(destination);
          mediaComplete = true;
          if (arrived) finish();
          else stage('WAIT_FOR_ARRIVAL');
        }
      })();
      return true;
    },
    authoritativeArrival(mapId, runtimeName = mapId) {
      if (!active() || destination?.mapId !== mapId) return false;
      destination = { mapId, name: runtimeName };
      arrived = true;
      finish();
      return true;
    },
    failed(error) {
      if (!active()) return false;
      fail(error);
      return true;
    },
    cancel() {
      if (active()) return false;
      generation += 1;
      stopSelection();
      stopTransition();
      destination = null;
      arrived = false;
      mediaComplete = false;
      stage('IDLE');
      return true;
    },
    dispose() {
      generation += 1;
      stopSelection();
      stopTransition();
      stage('IDLE');
      adapter.pauseBgm();
    },
  };
}
