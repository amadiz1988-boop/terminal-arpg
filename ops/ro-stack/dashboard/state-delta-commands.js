// G8L-211 W2-B: command replay (C8) and the hunt/stop settle, split out of state-delta.js (R5 800-line limit). Classic script
// loaded right after state-delta.js; it adds createCommandReplay, followResult, settleAutomationCommand, raceItemCommand and
// itemRefusalText to globalThis.StateDelta.
(function (root) {
  const {COMMAND_OUTCOME_TEXT, automationReasonText} = root.StateDelta;
  // Native 56a1c3622: only the last arv survives folding/reconnect. Its durable command_seq watermark closes older journeys,
  // never a frame seq/revision. Decorate the existing bus: K1 ranking, conflicts and listener delivery stay in its one pipeline.
  const installed = Symbol.for('StateDelta.closedThrough');
  function decorateCommands(bus, {keep = 64} = {}) {
    if (bus[installed]) return bus;
    Object.defineProperty(bus, installed, {value: true});
    const {deliver, observe, pending, charOf, stats} = bus, inflight = new Map(), characters = new Map();
    const capacity = Number.isSafeInteger(keep) && keep > 0 ? keep : 64;
    const positive = value => Number.isSafeInteger(value) && value > 0;
    const journey = row => row?.action === 'hunt' || row?.payload?.intentVersion === 2 &&
      (row.action === 'world_map_teleport' && row.payload.kind === 'farm' ||
        row.action === 'stop_farm' && typeof row.payload.nextFarmMap === 'string' && row.payload.nextFarmMap.trim().length > 0);
    // W-HUNT-a (P-ASYNC-5 §2.3, §13): a go-farm command answers twice. Native's CONFIRMED receipt only says "accepted and routed"
    // (route START/TRAVEL/SUPPLY, NEXT_DESTINATION_SET; the ACK); whether farming started is the arv under closedThrough. So the
    // receipt is progress (ACCEPTED, routed, receipt and stage kept) and only the watermark closes. NEXT_DESTINATION_UNCHANGED keeps
    // the journey's command and never enters the watermark: that receipt is the answer. (The watermark's own close goes through the
    // base deliver, so it never comes back here.)
    const routeReceipt = row => row?.status === 'CONFIRMED' && row.reasonCode !== 'NEXT_DESTINATION_UNCHANGED' && journey(row);
    const asProgress = row => ({...row, status: 'ACCEPTED', reasonCode: null, routed: true,
      ...(row.reasonCode ? {routeReason: row.reasonCode} : {})});
    let lost = 0;
    const retain = (map, key, value) => {
      map.delete(key); map.set(key, value);
      if (map.size > capacity) { map.delete(map.keys().next().value); lost += 1; }
    };
    const reconcile = (key, row) => {
      const state = characters.get(row.charId);
      if (!positive(row.seq) || !state || row.seq > state.closedThrough) return;
      inflight.delete(key);
      const current = bus.latest(row.commandId), last = state.arv;
      const exact = last?.cmd === row.commandId && ['FARM_STARTED', 'FARM_BLOCKED', 'STANDBY'].includes(last.st);
      const {routed: _routed, routeReason: _reason, ...known} = current?.charId === row.charId ? current : {};
      deliver({command: {...known, ...row, closedThrough: state.closedThrough,
        status: exact && last.st === 'FARM_STARTED' ? 'CONFIRMED' : 'REJECTED',
        reasonCode: exact ? last.rc ?? null : 'FARM_ARRIVAL_SUPERSEDED'}});
    };
    // HTTP and SSE can cross. Fill only absent safe identity fields, never change a known classification or durable seq.
    const identify = (incoming, known) => {
      if (!known || known.commandId !== incoming?.commandId || known.charId !== incoming.charId) return incoming;
      const sameAction = known.action === incoming.action, payload = {...incoming.payload};
      for (const field of ['intentVersion', 'kind', 'nextFarmMap']) {
        if (known.payload?.[field] !== undefined) payload[field] = known.payload[field];
        else if (!sameAction) delete payload[field];
      }
      return {...incoming, action: known.action ?? incoming.action, payload,
        seq: positive(known.seq) ? known.seq : sameAction ? incoming.seq : known.seq};
    };
    bus.deliver = data => {
      const identified = identify(data?.command, bus.latest(data?.command?.commandId));
      const incoming = routeReceipt(identified) ? asProgress(identified) : identified;
      const accepted = deliver(incoming ? {...data, command: incoming} : data);
      if (!incoming?.commandId || !positive(incoming.charId)) return accepted;
      const key = `${incoming.commandId}|${incoming.charId}`, current = bus.latest(incoming.commandId);
      if (current?.charId !== incoming.charId) return accepted; // original bus rejected a foreign observer receipt
      if (bus.isTerminal(current)) { inflight.delete(key); return accepted; }
      const prior = inflight.get(key), identity = identify(incoming, current);
      if (!prior && !journey(identity)) return accepted;
      // Only metadata: the original bus still owns ranking, first terminal and listener delivery.
      const row = {commandId: incoming.commandId, charId: incoming.charId, action: prior?.action ?? identity.action,
        seq: positive(prior?.seq) ? prior.seq : positive(current.seq) ? current.seq : identity.seq};
      retain(inflight, key, row); reconcile(key, row);
      return accepted;
    };
    bus.observe = (charId, type, fields = {}) => {
      // DeltaClient calls here only after its cid/epoch/seq/gap/gone checks. Position/gone cannot inject a watermark.
      const cid = Number(charId);
      if (positive(cid) && (type === 'full' || type === 'delta')) {
        const prior = characters.get(cid), value = fields?.arv;
        const arv = value && typeof value === 'object' && !Array.isArray(value)
          ? {cmd: value.cmd, st: value.st, rc: value.rc} : null;
        const closedThrough = Math.max(prior?.closedThrough ?? 0,
          positive(fields?.closedThrough) ? fields.closedThrough : 0, positive(value?.closedThrough) ? value.closedThrough : 0);
        if (closedThrough || arv || prior) {
          retain(characters, cid, {closedThrough, arv: type === 'full' || fields?.arv !== undefined ? arv : prior?.arv ?? null});
          for (const [key, row] of inflight) if (row.charId === cid) reconcile(key, row);
        }
      }
      return observe(charId, type, fields);
    };
    bus.charOf = commandId => charOf(commandId) ?? [...inflight.values()].reverse()
      .find(row => row.commandId === commandId)?.charId ?? null;
    bus.pending = (limit = 8, charId = null) => [...new Set([...inflight.values()].reverse()
      .filter(row => charId === null || row.charId === charId).map(row => row.commandId)
      .concat(pending(Number.MAX_SAFE_INTEGER).filter(id => charId === null || bus.charOf(id) === charId)))].slice(0, limit);
    bus.stats = () => ({...stats(), lost});
    return bus;
  }
  if (!root.StateDelta.createCommandBus[installed]) {
    const create = root.StateDelta.createCommandBus;
    const factory = (options = {}) => decorateCommands(create(options), options);
    Object.defineProperty(factory, installed, {value: true});
    root.StateDelta.createCommandBus = factory;
  }
  decorateCommands(root.StateDelta.commands);
  // C8 (§9.2): one read of every pending command when results may have been lost: (1) the first accepted full after each open(),
  // (2) an accepted full with a new epoch (once per connection generation and epoch), (3) a full marked cr:1 (an older server's
  // mark for command frames it dropped while congested; since G8L-211 P0 it closes that viewer instead, so this is case (1)), and a command frame with lost>0 (C9). read(charId, commandId) is one GET whose row
  // goes to deliver. A nonterminal durable answer parks that same job until the next accepted full/gone (eight) or C8's existing durable drain.
  // A 503 waits its Retry-After once while its durable identity or observer is current; no periodic reads.
  function createCommandReplay({ bus, read, abandon = null, charId, setTimer = setTimeout, clearTimer = clearTimeout, maxRetryMs = 10_000 }) {
    let generation = 0, firstFull = false, lastEpoch = null, replayedFor = null, snapshot = null;
    const timers = new Set(), jobs = new Map();
    const nextOwner = () => {
      const owner = root.CommandTracking.scope();
      owner.signal.addEventListener('abort', () => jobs.clear(), {once: true});
      return owner;
    };
    let owner = nextOwner();
    const removeJob = id => {const job = jobs.get(id); jobs.delete(id); job?.watch?.abort();};
    const nextScope = () => {
      const active = root.CommandTracking.scope(owner.signal);
      active.signal.addEventListener('abort', () => {
        for (const timer of timers) clearTimer(timer);
        timers.clear();
      }, {once: true});
      return active;
    };
    let lifecycle = nextScope();
    const matches = (command, id, cid, recovery) => command?.commandId === id && Number(command.charId) === cid &&
      (!recovery || command.accountId === undefined || Number(command.accountId) === recovery.owner.accountId);
    // This page's bus already holds the ID's terminal: the read has its answer, so close the recovery row without a GET.
    const settledHere = (id, cid, recovery) => {
      const latest = bus.latest?.(id);
      if (!bus.isTerminal?.(latest) || !matches(latest, id, cid, recovery)) return false;
      root.CommandTracking.completeRecovery(latest); return true;
    };
    const closed = (temporary = false) => {
      firstFull = false;
      lifecycle.abort();
      for (const timer of timers) clearTimer(timer);
      timers.clear();
      if (!temporary) {owner.abort(); return;}
      // Abort only this transport's work. Replacing the job fences its old finally/deferred callbacks; the same owner
      // adopts the obligation at the next accepted full, even if another page has since removed its journal identity.
      for (const [id, job] of jobs) {
        if (!job.isCurrent() || job.settled) removeJob(id);
        else jobs.set(id, {...job, active: null, running: false, deferred: null});
      }
    };
    const queueBudget = () => ({remaining: 256 - [...jobs.values()].filter(job => !job.running).length});
    const enqueue = (id, active, recovery, reconnect, budget) => {
      if (jobs.has(id)) return;
      // Eight active reads keep their own slots; at most 256 further obligations can wait without evicting an admitted ID.
      // Unadmitted IDs remain in their journal/bus for the next real C8 event; overflow is explicit, not a silent eviction.
      if (budget.remaining <= 0) {root.console?.warn('COMMAND_RECOVERY_QUEUE_FULL', {lost: 1}); return;}
      budget.remaining--;
      const lifetime = owner, cid = charId(), writer = root.stateWriter, token = writer?.token(), watch = root.CommandTracking.scope(owner.signal);
      jobs.set(id, {active, recovery, reconnect, watch, settled: false, running: false, isCurrent: () => !lifetime.signal.aborted && cid === charId() &&
        (!recovery || recovery.isCurrent()) && root.stateWriter === writer && (!writer || writer.token() === token && writer.isCurrent?.() !== false)});
      // Observe the original result pipeline, not just its 64-row cache: a terminal closes a queued obligation before eviction.
      if (typeof bus.wait === 'function') void bus.wait(id, {charId: cid, timeoutMs: null, signal: watch.signal,
        until: command => matches(command, id, cid, recovery) && bus.isTerminal(command)}).then(command => {
        const job = jobs.get(id);
        if (!command || job?.watch !== watch || !job.isCurrent()) return;
        job.settled = true;
        if (!job.running) removeJob(id);
      });
    };
    async function readOne(id, retried = false, active = lifecycle, reconnect = false, recovery = null, defer = null, settled = () => false, keepPending = false) {
      if (active.signal.aborted) return;
      const cid = bus.charOf(id) ?? charId(), writer = root.stateWriter, token = writer?.token();
      const current = () => active === lifecycle && !active.signal.aborted && !settled() && cid === charId() && (!recovery || recovery.isCurrent()) && (!writer ||
        root.stateWriter === writer && writer.token() === token && writer.isCurrent?.() !== false);
      if (!Number.isSafeInteger(cid) || cid <= 0 || recovery && recovery.owner.charId !== cid || !current()) return;
      if (settledHere(id, cid, recovery)) return;
      const deliver = command => {if (current() && matches(command, id, cid, recovery)) bus.deliver({command});};
      const pendingAnswer = command => recovery?.durable === true && current() &&
        (matches(command, id, cid, recovery) ? !bus.isTerminal(bus.latest?.(id) ?? command) : keepPending);
      let canAbandon = reconnect;
      try {
        if (recovery) {
          // The journal's single C8 decision: false = this event lost nothing of this ID (or this job waits for the local 202),
          // null = read once without exhaust/abandon, true = read with the durable row's abandon eligibility.
          const plan = await recovery.journal.recover(recovery.owner, id, {signal: active.signal, isCurrent: current, exhaust: reconnect, defer,
            durable: recovery.durable === true, evidence: bus.latest?.(id) != null});
          if (plan === false) return;
          canAbandon = reconnect && plan === true;
        }
        if (!current() || settledHere(id, cid, recovery)) return;
        const command = await read(cid, id, {signal: active.signal});
        deliver(command);
        return pendingAnswer(command);
      } catch (error) {
        if (current() && canAbandon && error?.status === 404 && typeof abandon === 'function') {
          try {
            // Snapshot predates this re-entry: never retire a claim made by this very recovery pass.
            if (recovery?.claimed) {
              if (await recovery.journal.forgetClaimed(recovery.owner, id, {signal: active.signal, isCurrent: current}))
                root.console?.warn('COMMAND_RECOVERY_RESULT_UNKNOWN', {lost: 1});
              return; // Keep UI uncertainty; a missing row is not a Native terminal.
            }
            const claimed = recovery ? await recovery.journal.claim(recovery.owner, id, {signal: active.signal, isCurrent: current})
              : bus.pending(Number.MAX_SAFE_INTEGER, charId()).includes(id) && root.CommandTracking.takeAbandon(id, cid);
            if (!claimed || !current()) return keepPending;
            const command = await abandon(cid, id, {signal: active.signal});
            deliver(command); return pendingAnswer(command);
          } catch {} // A lost abandon reply is still unknown: only another real event may read this ID again.
          return keepPending;
        }
        const wait = Number(error?.retryAfterMs);
        if (!current() || retried || error?.status !== 503 || !Number.isFinite(wait) || wait < 0 || wait > maxRetryMs) return keepPending;
        await new Promise(resolve => {
          let timer, done = false;
          const finish = () => {
            done = true; clearTimer(timer); timers.delete(timer);
            active.signal.removeEventListener('abort', finish); resolve();
          };
          active.signal.addEventListener('abort', finish, {once: true});
          timer = setTimer(finish, Math.max(1, wait));
          if (!done) timers.add(timer);
        });
        if (current() && (recovery || bus.pending(Number.MAX_SAFE_INTEGER, charId()).includes(id))) return readOne(id, true, active, reconnect, recovery, defer, settled, keepPending);
      }
    }
    const pump = () => {
      let running = [...jobs.values()].filter(job => job.running).length;
      for (const [id, job] of jobs) {
        if (running >= 8) break;
        if (job.active !== lifecycle || lifecycle.signal.aborted || job.running || job.deferred || job.rearmed) continue;
        if (!job.isCurrent()) {removeJob(id); continue;}
        job.running = true; running++;
        void readOne(id, false, job.active, job.reconnect, job.recovery, finished => {job.deferred = finished;}, () => job.settled, job.pendingResult)
          .then(rearmed => {job.rearmed = rearmed === true; job.pendingResult = job.rearmed;}).finally(() => {
          if (jobs.get(id) !== job) return;
          if (job.deferred && !job.settled) {
            job.running = false;
            // Keep the same bounded C8 job, but a live POST must not consume a GET slot for other durable IDs.
            void job.deferred.then(() => {
              if (jobs.get(id) !== job || job.active.signal.aborted) return;
              // The chain already brought this ID's terminal: that closes the promised read without a GET.
              if (settledHere(id, bus.charOf(id) ?? charId(), job.recovery)) removeJob(id); else job.deferred = null;
              pump();
            });
          } else if (job.rearmed && !job.settled && job.isCurrent()) job.running = false;
          else removeJob(id);
          pump();
        });
      }
    };
    const resumeRearmed = (limit = 8, reconnect = false) => {
      if (lifecycle.signal.aborted) return 0;
      let count = 0;
      // Snapshot before rotating selected jobs: iteration over the live Map would visit them again at its tail.
      const candidates = [...jobs];
      for (const [id, job] of candidates) {
        if (!job.isCurrent() || job.settled || !job.running && settledHere(id, bus.charOf(id) ?? charId(), job.recovery)) removeJob(id);
        else if (count < limit && job.rearmed && !job.running && (job.active === lifecycle || job.active === null)) {
          job.active = lifecycle; job.rearmed = false; job.reconnect = reconnect; count++;
          jobs.delete(id); jobs.set(id, job);
        }
      }
      pump(); return count;
    };
    const observerIds = () => {
      // Each event budgets eight IDs. Prefer unqueued originals; an overlapping event coalesces running IDs instead of rereading them.
      const pending = bus.pending(8 + jobs.size, charId());
      return pending.filter(id => !jobs.has(id)).concat(pending.filter(id => jobs.has(id))).slice(0, 8);
    };
    const replay = (reconnect = false, fresh = false) => {
      if (lifecycle.signal.aborted || firstFull) return 0;
      const active = lifecycle;
      for (const [id, job] of jobs) {
        if (!job.isCurrent() || !job.running && settledHere(id, bus.charOf(id) ?? charId(), job.recovery)) removeJob(id);
        else if (job.active === null) jobs.set(id, {...job, active});
      }
      const ids = observerIds();
      let recovery;
      try {recovery = root.CommandTracking.captureRecovery(charId());}
      catch {root.console?.warn('COMMAND_RECOVERY_READ_UNKNOWN'); return 0;}
      if (!recovery) {
        const budget = queueBudget();
        for (const id of ids) enqueue(id, active, null, reconnect, budget);
        resumeRearmed(Number.MAX_SAFE_INTEGER, reconnect); return ids.length;
      }
      // Coalesce overlapping metadata reads in this transport; remember only the bounded jobs that snapshot may outlive.
      if (snapshot?.active === active) {resumeRearmed(Number.MAX_SAFE_INTEGER, reconnect); return ids.length;}
      const pending = {active, prior: new Map([...jobs].map(([id, job]) => [id, job.watch]))}; snapshot = pending;
      void recovery.journal.pending(recovery.owner, {signal: active.signal, isCurrent: recovery.isCurrent}).then(rows => {
        if (active !== lifecycle || active.signal.aborted || !recovery.isCurrent() || !rows) return;
        const merged = new Map(rows.map(row => [row.commandId, reconnect || fresh && row.restored]));
        // Observer recovery retains its eight-ID total cap; durable journal identities keep their own bounded drain.
        for (const id of observerIds()) if (!merged.has(id)) merged.set(id, reconnect);
        // Every queued/deferred job is an earlier event's obligation, not membership in this snapshot or eight-ID budget.
        const claimed = new Set(rows.filter(row => row.claimed).map(row => row.commandId));
        // durable: the ID had a journal row at this event, so a row cleared later is not proof that it was never sent.
        const durable = new Set(rows.map(row => row.commandId)), budget = queueBudget();
        for (const [id, eligible] of merged) if (!pending.prior.get(id)?.signal.aborted)
          enqueue(id, active, {...recovery, claimed: claimed.has(id), durable: durable.has(id)}, eligible, budget);
        pump();
      }).catch(() => root.console?.warn('COMMAND_RECOVERY_READ_UNKNOWN')).finally(() => {if (snapshot === pending) snapshot = null;});
      // Capture prior watches before waking jobs: a terminal read must not be re-enqueued by this event's delayed snapshot.
      resumeRearmed(Number.MAX_SAFE_INTEGER, reconnect); return ids.length;
    };
    return {
      closed,
      opened() { closed(true); if (owner.signal.aborted) owner = nextOwner(); lifecycle = nextScope(); generation += 1; firstFull = true; },
      full(data) { // accepted full; returns the synchronous observer count (durable IDs are loaded asynchronously)
        if (lifecycle.signal.aborted && !firstFull) return 0;
        const epoch = typeof data?.epoch === 'string' ? data.epoch : null, key = `${generation}:${epoch}`;
        const epochChanged = lastEpoch !== null && epoch !== null && epoch !== lastEpoch, first = firstFull;
        firstFull = false;
        // Initial character adoption cancels opened()'s scope before this accepted full.
        if (epochChanged || first && lifecycle.signal.aborted) {
          closed(true); if (owner.signal.aborted) owner = nextOwner(); lifecycle = nextScope();
        }
        if (epoch !== null) lastEpoch = epoch;
        if ((first || epochChanged) && replayedFor !== key) { replayedFor = key; return replay(first && generation > 1, first && generation === 1); }
        if (data?.cr === 1) return replay();
        return resumeRearmed();
      },
      gone: () => resumeRearmed(), // Accepted gone only; no journal replay, re-entry, exhaust or abandon.
      lost: () => replay(),
    };
  }
  // W2 fix4 (連線鐵律 8, 中控決定): a deadline is not a failure. The first wait has the flow's deadline; when it passes without a
  // result, onDeadline shows 結果確認中 (nothing is rolled back) and the same command keeps one observer with no timer until its
  // result is pushed. The contract (v0.4.1) gives every row a closer. No reads. A caller whose scope is gone at the deadline
  // (isCurrent false: taken, logged out, another character) stops observing (null) instead.
  function followResult(commandId, {charId = null, deadlineMs, until, join = false, onUpdate = null, onDeadline = () => {}, isCurrent = () => true,
    signal = null, bus = root.StateDelta.commands}) {
    const options = {charId, onUpdate, ...(until ? {until} : {})};
    // Receipt enrichment re-evaluates joins without re-emitting the command's terminal callback.
    return root.CommandTracking.pastDeadline((timeoutMs, active) => join
      ? bus.waitJoin(commandId, until, {charId, timeoutMs, signal: active}).then(result => result?.command ?? null)
      : bus.wait(commandId, {...options, timeoutMs, signal: active}),
    {timeoutMs: deadlineMs, onDeadline, isCurrent, signal});
  }
  // W1 hotfix v2 (DECISIONS 2026-10-21「拿掉網頁的『傳送中』守門，交給 Native」): like the original client, the page keeps only a screen lock
  // and Native says busy. `press` is the latest press of this page {commandId, charId, locked, standby}: #start/#stop stay locked until
  // that commandId's first result (pushed row or HTTP refusal) or its deadline (結果確認中; the observer keeps listening). Its refusal is
  // held on #automationNotice while the character stays in standby (smoke 150128: a stream event used to wipe it after 9 ms). A result
  // of an older press, a restored wait (resumed: bfcache) of an older press, and a result after the character left standby since the
  // press draw and hold nothing. `standby` counts the changes between standby and away (running / task / offline) the redraws saw.
  let press = null, held = null, standby = 0, away = null;
  // The routed hunt receipt's route (Native P-ASYNC-5 §2.3), as the player reads it; never an English code.
  const HUNT_ROUTE_TEXT = root.ReasonText.scope('huntRoute');
  function pressLocked(state) { return press?.locked === true && Number(state?.character?.charId) === press.charId; }
  function heldPressNotice(state, leaving) {
    const now = Boolean(leaving || state?.running);
    if (away !== null && now !== away) standby += 1;
    away = now;
    if (now || (held && Number(state?.character?.charId) !== held.charId)) held = null;
    return held?.text;
  }
  // Follow only the original command bus entry; a result may precede its POST response. C4: the pushed row carries no
  // controller; the pushed live fields settle the controls. UNCERTAIN stops waiting but keeps an observer for a later result.
  async function settleAutomationCommand(command, {isCurrent, applyController, sync, query, resumed = false}) {
    if (!command?.commandId) return true;
    const bus = root.StateDelta.commands;
    if (!resumed) { held = null; press = {commandId: command.commandId, charId: Number(command.charId), locked: true, standby}; }
    const own = press?.commandId === command.commandId ? press : null;
    const latest = () => own !== null && press === own && standby === own.standby;
    const unlock = () => { if (own) own.locked = false; };
    if (latest()) query('#automationNotice').textContent = '已送出，等待遊戲伺服器確認';
    let settled;
    try {
      settled = bus.isSettled(command) ? command
        : await followResult(command.commandId, {bus, until: bus.isSettled, charId: command.charId, deadlineMs: 60_000, isCurrent,
          // W-HUNT-a: Native routed the hunt (its ACK): the keys unlock (Stop must stay pressable while it waits or travels); the
          // final result is still the arv under closedThrough.
          onUpdate: row => { if (!row?.routed) return; unlock(); if (!latest()) return; sync();
            query('#automationNotice').textContent = HUNT_ROUTE_TEXT[row.receipt?.route] ?? HUNT_ROUTE_TEXT.TRAVEL; },
          onDeadline: () => { unlock(); if (!latest()) return; sync(); query('#automationNotice').textContent = COMMAND_OUTCOME_TEXT.CHECKING; }});
    } finally { unlock(); }
    // unlocked: redraw the controls, but a press that is no longer current or no longer the latest draws nothing else
    if (!isCurrent() || !settled || !latest()) { sync(); return false; }
    applyController(settled?.controller);
    sync();
    const outcome = bus.outcome(settled);
    if (outcome === 'UNCERTAIN') {
      void followResult(command.commandId, {deadlineMs: null, charId: command.charId, isCurrent}).then(final => {
        if (!final || !isCurrent() || !latest()) return;
        sync(); const later = bus.outcome(final);
        const text = later === 'CONFIRMED' ? '遊戲伺服器已確認掛機指令' : COMMAND_OUTCOME_TEXT[later] ?? automationReasonText(final.reasonCode ?? final.status);
        if (later === 'REJECTED') held = {charId: own.charId, text}; // a refusal after UNCERTAIN is a refusal too
        query('#automationNotice').textContent = text;
      });
      throw Object.assign(new Error(COMMAND_OUTCOME_TEXT.UNCERTAIN), {status: 409});
    }
    if (outcome === 'UNKNOWN_CLOSED') throw Object.assign(new Error(COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED), {status: 409});
    if (outcome !== 'CONFIRMED') {
      const text = automationReasonText(settled.reasonCode || settled.status);
      held = {charId: own.charId, text}; // a refusal is a result: it stays while the character is still in standby
      throw Object.assign(new Error(text), {status: 409, reasonCode: settled.reasonCode || settled.status});
    }
    query('#automationNotice').textContent = '遊戲伺服器已確認掛機指令';
    return true;
  }
  // G8L-211 R3: an item action (use / equip / unequip / card) ends on its own commandId's Native result, and only on that: the bag
  // shows the latest push and is never read to decide the outcome. The deadline changes the feedback text and nothing else. A null
  // from followResult is a cancelled wait (the screen left this command), not a result.
  async function settleItemCommand({ commandId, charId, onStatus = () => {}, isCurrent = () => true, limitMs = 7000,
    bus = root.StateDelta.commands, signal = null }) {
    let uncertain = false;
    const command = await followResult(commandId, {bus, charId, deadlineMs: limitMs, signal, isCurrent, until: bus.isTerminal,
      onUpdate: (row) => { if (bus.outcome(row) === 'UNCERTAIN' && !uncertain) { uncertain = true; onStatus('UNCERTAIN'); } },
      onDeadline: () => { if (!uncertain) onStatus('CHECKING'); }});
    if (!command) return {cancelled: true};
    return bus.outcome(command) === 'CONFIRMED' ? {confirmed: command} : {rejected: command};
  }
  // W2 fix3 (整合預演 r2 §3, 鐵律 8): an item action (use / equip / unequip / card) also follows its pushed command row. A REJECTED or
  // closed row ends the wait at once with its plain reason; the pushed inventory still confirms. W2 fix4 (中控決定): pushed(signal,
  // limitMs) is the state wait; its limit passing is neither a refusal nor a rollback: onStatus('CHECKING') (or 'UNCERTAIN' when the
  // row says so), then the state wait continues with no timer, and a CONFIRMED row now ends it too ({confirmed}). The command
  // observer is released either way.
  async function raceItemCommand({ commandId, charId, pushed, onStatus = () => {}, isCurrent = () => true, limitMs = 7000,
    bus = root.StateDelta.commands, signal = null }) {
    if (signal?.aborted) return {cancelled: true};
    if (!commandId) return { hit: await pushed(signal, limitMs) };
    const stop = root.CommandTracking.scope(signal);
    let late = false, uncertain = false, confirmedRow = null, settleRow;
    const row = new Promise((resolve) => { settleRow = resolve; });
    const decide = (command) => {
      const outcome = bus.outcome(command);
      if (outcome === 'REJECTED' || outcome === 'UNKNOWN_CLOSED') settleRow({ rejected: command });
      else if (outcome === 'CONFIRMED') { confirmedRow = command; if (late) settleRow({ confirmed: command }); }
      else if (outcome === 'UNCERTAIN' && !uncertain) { uncertain = true; onStatus('UNCERTAIN'); }
    };
    void followResult(commandId, {bus, deadlineMs: null, charId, signal: stop.signal, isCurrent, onUpdate: decide, until: bus.isTerminal});
    const state = root.CommandTracking.pastDeadline(async (ms, active) => {
      if (late && confirmedRow) return {confirmed: confirmedRow};
      const hit = await pushed(active, ms);
      return hit ? {hit} : null;
    }, {timeoutMs: limitMs, signal: stop.signal, isCurrent, onDeadline: () => {
      late = true;
      if (!uncertain) onStatus('CHECKING');
    }});
    const cancelled = new Promise(resolve => stop.signal.addEventListener('abort', () => resolve({cancelled: true}), {once: true}));
    try {
      return await Promise.race([state.then((result) => result ?? (stop.signal.aborted ? {cancelled: true} : !isCurrent() ? {} : new Promise(() => {}))), row, cancelled]);
    } finally { stop.abort(); }
  }
  // Native equipment_outcome_reason / player_mutation_outcome_reason (persistent_agent.cpp) words: ReasonText scope `item`, then the shared table (chain `item`).
  // W2 fix11 (review10 M4): a refusal the server answered over HTTP carries its own player sentence (reasonText). It is shown
  // only when the shared code table has nothing, and only if it is a short Chinese sentence: never an English code.
  function serverReasonText(command) {
    const text = String(command?.reasonText ?? '').trim();
    return text.length > 0 && text.length <= 80 && /[\u4e00-\u9fff]/.test(text) ? text : null;
  }
  function itemRefusalText(command) {
    if (root.StateDelta.commandOutcome(command) === 'UNKNOWN_CLOSED') return COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED;
    const code = String(command?.reasonCode ?? '').trim();
    return root.ReasonText.known(code, 'item') ?? serverReasonText(command) ?? '伺服器拒絕了這次道具操作';
  }
  Object.assign(root.StateDelta, { pressLocked, heldPressNotice, createCommandReplay, followResult, settleAutomationCommand, settleItemCommand, raceItemCommand, itemRefusalText, serverReasonText });
})(globalThis);
