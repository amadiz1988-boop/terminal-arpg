// Presentation-only sequencing. The Dashboard response and live projection
// remain the authority for accepting travel and confirming arrival.
export function createWorldMapTeleportPresentation(adapter) {
  let state = 'IDLE';
  let generation = 0;
  let arrived = false;
  let mediaComplete = false;
  let destination = null;
  let supplying = false;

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
      supplying = false;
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
    async supplyAdmitted(command, targetMap, request) {
      const { ownership } = await request(`/api/ro/agents/${command.charId}/ownership`);
      const pending = ownership?.targetRules?._pendingFarmSwitch;
      if (pending?.commandId !== command.commandId || pending.targetMap !== targetMap) return false;
      if (pending.stage === 'BLOCKED')
        throw new Error(pending.reason || ownership.lastErrorCode || 'SUPPLY_SERVICE_UNAVAILABLE');
      return ['HUB_TRAVEL', 'STORING', 'STORED', 'SELLING_AND_BUYING',
        'RETURN_PENDING', 'ARRIVED_PAID'].includes(pending.stage);
    },
    async confirmFarmTravel(result, nextDestination, waitForAuthority) {
      const {mapId} = nextDestination;
      const timeout = result.reason === 'WORLD_MAP_SUPPLY_QUEUED' ? 300000 : 30000;
      supplying = result.reason === 'WORLD_MAP_SUPPLY_QUEUED';
      // A queued HTTP response is not Native admission. Resolve the original
      // command and actual destination before starting any cinematic.
      await waitForAuthority(s => s.player?.currentMap === mapId, timeout, result.command,
        supplying ? { supplyTarget: mapId } : undefined);
      if (result.reason !== 'WORLD_MAP_FARM_START_QUEUED')
        this.preflightAccepted(nextDestination);
      const arrival = await waitForAuthority(s =>
        s.player?.currentMap === mapId && s.player?.phase === 'AUTO_FARM', timeout, result.command);
      const name = arrival.maps?.find(row => row.map === mapId)?.name || nextDestination.name || mapId;
      if (result.reason === 'WORLD_MAP_FARM_START_QUEUED') {
        this.preflightRejected();
        adapter.onPresentationEnd?.({mapId, name});
        adapter.onComplete({mapId, name});
      } else this.authoritativeArrival(mapId, name);
      return arrival;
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
        } catch (error) {
          // Media failure is presentation-only; authority keeps running.
          if (ticket !== generation) return;
          adapter.showFallback?.(destination);
        }
        if (ticket !== generation) return;
        mediaComplete = true;
        adapter.onPresentationEnd?.(destination);
        if (arrived) finish();
        else {
          stage('WAIT_FOR_ARRIVAL');
          if (supplying) adapter.onSupplyWait?.(destination);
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
