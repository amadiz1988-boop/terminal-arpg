// G8L-211 W2 M10: the /api/state and /api/events bodies moved verbatim from dashboard.mjs.
import { LIVE_STATUS_MAX_AGE_MS, SERVER_AGENT_OWNER } from './persistent-agent/web-canary.mjs';
import { OBSERVATION_POLICY, ObservationInterest, coalesceCombatEventLines, coalesceCombatEvents, nativeFarmEndedAt,
  nativeFarmRunning, nativeFarmStartedAt, projectGameEntryLeanSnapshot, projectLiveSnapshot, projectNativeFarmStats,
  revisionKeyForInterest, withLiveFreshness } from './web-observation.mjs';
import { instanceId } from './web-auth-session.mjs';
import { liveEquipment, mergeLiveInventory } from './character-query.mjs';
import { playerGameplayLiveStatus, readPlayerGameplayCommands } from './player-gameplay-log.mjs';
import { readGrindTarget } from './player-settings.mjs';

export function createStateRoutes({
  applyLiveStatusToCharacter, characterIsServerAgentControlled, combatSseStateForAccount, combatStreamState,
  connectionObservationCache, currentCharacterLiveSnapshot, domainRevisionTracker, json, liveFrameCounters,
  logProjectionInitialLines, logProjectionMaximumDelta, logProjectionSummary, observationInterestFromInput,
  optionalNumber, pushReadModel, pushedControllerStatus, refreshLogProjection, sql, statDomainState, stateSseBroker,
  tracedCharacterProjection, updateWebPresence, validWebViewerId, withStatDomainSnapshot,
}) {
  async function serveState(url, account, response) {
      const observation = await connectionObservationCache.read(account);
      if (!observation) return json(response, 200, {partial: true, pushPending: true});
      if (!account.characterId)
        return json(response, 200, {
          account: { username: account.username },
          needsCharacter: true,
          world: observation.world,
        });
      const id = instanceId(account.accountId),
        viewMode = String(url.searchParams.get('view') ?? 'full'),
        hasExplicitInterest = url.searchParams.has('interest'),
        interest =
          observationInterestFromInput(
            String(url.searchParams.get('interest') ?? ''),
            viewMode,
          ) ?? ObservationInterest.OTHER_GAME_PAGE,
        fullStateRequested = viewMode === 'full',
        projectionOnly =
          !fullStateRequested ||
          (hasExplicitInterest && interest !== ObservationInterest.QUEST_PAGE);
      if (viewMode === 'entry') {
        const [controller, combatSse] = await Promise.all([
            pushedControllerStatus(account),
            combatSseStateForAccount(account, null),
          ]),
          live = controller.liveStatus?.available
            ? controller.liveStatus
            : null,
          rawEntry = {
            updatedAt:
              live?.freshness?.authoritativeAt ?? Date.now(),
            name: account.characterName,
            jobId: account.classId,
            baseLevel: account.baseLevel,
            jobLevel: account.jobLevel,
            // No mirror yet: omit live fields (never null/0) so the client keeps "—" until the full arrives.
            hp: live?.hp,
            maxHp: live?.maxHp,
            sp: live?.sp,
            maxSp: live?.maxSp,
            map: live?.map ?? undefined,
            playerX: live?.x,
            playerY: live?.y,
            webViewMode: controller.agentMode,
            webInterest: ObservationInterest.COMBAT_PAGE,
            statusIntervalMs: live?.statusIntervalMs ?? null,
            domainRevisions: { live: Number(controller.revision ?? 0) },
          },
          derived = projectGameEntryLeanSnapshot(rawEntry),
          character = {
            charId: account.characterId,
            name: derived.name || account.characterName,
            classId: Number(derived.jobId ?? account.classId ?? 0),
            sex: account.sex,
            hair: account.hair,
            hairColor: account.hairColor,
            ...(derived.look ? {look: derived.look} : {}),
            targetJob: account.targetJob,
            baseLevel: Number(derived.baseLevel ?? account.baseLevel ?? 1),
            jobLevel: Number(derived.jobLevel ?? account.jobLevel ?? 1),
            hp: optionalNumber(derived.hp),
            maxHp: optionalNumber(derived.maxHp),
            sp: optionalNumber(derived.sp),
            maxSp: optionalNumber(derived.maxSp),
            map: derived.map ?? undefined,
            x: optionalNumber(derived.playerX),
            y: optionalNumber(derived.playerY),
            online: live?.fresh === true,
          },
          running =
            controller.controller === SERVER_AGENT_OWNER &&
            controller.agentMode !== 'PERSISTENT_IDLE';
        return json(response, 200, {
          contract: 'GAME_ENTRY_LEAN_STATE',
          world: observation.world,
          partial: true,
          firstPlayable: true,
          uiReady: true,
          hydratedDomains: ['identity', 'vitals', 'map', 'automation', 'ownership'],
          deferredDomains: [
            'quest',
            'inventory',
            'equipment',
            'worldMap',
            'history',
            'social',
            'journal',
          ],
          account: { username: account.username },
          character,
          derived,
          running,
          startedAt: null,
          automation: {
            running,
            mode: controller.agentMode ?? null,
          },
          ownership: controller,
          interest: ObservationInterest.COMBAT_PAGE,
          domainRevisions: derived.domainRevisions ?? {},
          combatStream: {
            ...combatSse,
            endpoint: '/api/combat-stream',
          },
        });
      }
      if (!pushReadModel.snapshot(account))
        return json(response, 200, {partial: true, character: {charId: account.characterId}, pushPending: true, inventoryLoading: true});
      if (projectionOnly) {
        const [session, rawSnapshot, world, grindTarget] =
          await Promise.all([
            refreshLogProjection(id),
            currentCharacterLiveSnapshot(
              account,
              id,
              OBSERVATION_POLICY.interests.NO_WEB.statusExportMs + 5_000,
            ),
            observation.world,
            readGrindTarget(account),
          ]);
        const rawDerived = withStatDomainSnapshot(
          account.characterId,
          rawSnapshot,
        );
        if (rawDerived) {
          const liveRevision = revisionKeyForInterest(rawDerived, interest),
            derived = withLiveFreshness(
              await tracedCharacterProjection(
                {
                  characterId: account.characterId,
                  domain: 'live',
                  revision: liveRevision,
                  variant: interest,
                  ttlMs: OBSERVATION_POLICY.projectionCacheMs,
                },
                async () => projectLiveSnapshot(rawDerived, interest),
              ),
              rawDerived,
            );
          const parsed = logProjectionSummary(session.projection),
            mergedInventory = mergeLiveInventory(
              [],
              derived,
              Number(derived.jobId ?? 0),
            ),
            character = {
              charId: account.characterId,
              name: derived.name || account.characterName,
              classId: Number(derived.jobId ?? 0),
              sex: account.sex,
              hair: account.hair,
              hairColor: account.hairColor,
              ...(derived.look ? {look: derived.look} : {}),
              targetJob: account.targetJob,
              baseLevel: optionalNumber(derived.baseLevel),
              jobLevel: optionalNumber(derived.jobLevel),
              baseExp: Number(derived.baseExp ?? 0),
              jobExp: Number(derived.jobExp ?? 0),
              zeny: Number(derived.zeny ?? 0),
              str: Number(derived.str ?? 0),
              agi: Number(derived.agi ?? 0),
              vit: Number(derived.vit ?? 0),
              int: Number(derived.int ?? 0),
              dex: Number(derived.dex ?? 0),
              luk: Number(derived.luk ?? 0),
              hp: Number(derived.hp ?? 0),
              maxHp: Number(derived.maxHp ?? 0),
              sp: Number(derived.sp ?? 0),
              maxSp: Number(derived.maxSp ?? 0),
              statusPoint: Number(derived.statusPoint ?? 0),
              skillPoint: Number(derived.skillPoint ?? 0),
              map: derived.map,
              x: Number(derived.playerX ?? 0),
              y: Number(derived.playerY ?? 0),
              online: true,
            };
          const nativeFarm =
              rawDerived?.serverAgentReadModel === true
                ? (pushReadModel.snapshot(account)?.nativeFarm ?? {available: false})
                : { available: false };
          return json(response, 200, {
            partial: true,
            account: { username: account.username },
            running: nativeFarmRunning(nativeFarm, session.running),
            startedAt: nativeFarmStartedAt(nativeFarm, null),
            endedAt: nativeFarmEndedAt(nativeFarm),
            character,
            ...(Array.isArray(rawDerived.inventory) ? {
              equipment: liveEquipment(mergedInventory), inventory: mergedInventory,
            } : {inventoryLoading: true}),
            derived,
            grindTarget,
            world,
            interest,
            domainRevisions: rawDerived.domainRevisions ?? {},
            combatStream: await combatStreamState(
              account,
              session,
              rawDerived,
            ),
            ...projectNativeFarmStats(parsed, nativeFarm, derived),
            ...liveFrameCounters(rawDerived),
          });
        }
      }
      const [session, derived, world, grindTarget] =
          await Promise.all([
            refreshLogProjection(id),
            currentCharacterLiveSnapshot(
              account,
              id,
              OBSERVATION_POLICY.interests.NO_WEB.statusExportMs + 5_000,
            ),
            observation.world,
            readGrindTarget(account),
          ]);
      if (!derived) return json(response, 200, {partial: true, pushPending: true, inventoryLoading: true});
      const questRevision = String(
          derived?.domainRevisions?.quest ?? derived?.updatedAt ?? 0,
        ),
        questBundle = {...observation, authoritativeSavePoint: pushReadModel.savePoint(account.characterId),
          ownershipStatus: pushedControllerStatus(account)},
        {
          authoritativeSavePoint,
          ownershipStatus,
        } = questBundle,
        domainRevisions = domainRevisionTracker.observe(account.characterId, {
          quest: questRevision,
          ownership: String(ownershipStatus?.revision ?? 'none'),
          journal: questRevision,
        }),
        statState = statDomainState(account.characterId, derived),
        parsed = logProjectionSummary(session.projection),
        mergedInventory = mergeLiveInventory(
          [],
          derived,
          Number(derived.jobId ?? 0),
        ),
        currentEquipment = liveEquipment(mergedInventory),
        baseCharacter = derived
          ? {
              charId: account.characterId,
              name: derived.name || account.characterName,
              classId: Number(derived.jobId ?? 0),
              sex: account.sex,
              hair: account.hair,
              hairColor: account.hairColor,
              ...(derived.look ? {look: derived.look} : {}),
              targetJob: account.targetJob,
              baseLevel: optionalNumber(derived.baseLevel),
              jobLevel: optionalNumber(derived.jobLevel),
              baseExp: Number(derived.baseExp ?? 0),
              jobExp: Number(derived.jobExp ?? 0),
              zeny: Number(derived.zeny ?? 0),
              str: Number(derived.str ?? 0),
              agi: Number(derived.agi ?? 0),
              vit: Number(derived.vit ?? 0),
              int: Number(derived.int ?? 0),
              dex: Number(derived.dex ?? 0),
              luk: Number(derived.luk ?? 0),
              hp: Number(derived.hp ?? 0),
              maxHp: Number(derived.maxHp ?? 0),
              sp: Number(derived.sp ?? 0),
              maxSp: Number(derived.maxSp ?? 0),
              statusPoint: Number(derived.statusPoint ?? 0),
              skillPoint: Number(derived.skillPoint ?? 0),
              map: derived.map,
              x: Number(derived.playerX ?? 0),
              y: Number(derived.playerY ?? 0),
              online: true,
            }
            : null,
        liveApplied = await applyLiveStatusToCharacter(account, baseCharacter),
        character = liveApplied.character;
      const nativeFarm =
        derived?.serverAgentReadModel === true
          ? (pushReadModel.snapshot(account)?.nativeFarm ?? {available: false})
          : { available: false };
      return json(response, 200, {
        account: { username: account.username },
        running: nativeFarmRunning(nativeFarm, session.running),
        startedAt: nativeFarmStartedAt(nativeFarm, derived?.serverAgentReadModel === true ? null : session.startedAt),
        endedAt: nativeFarmEndedAt(nativeFarm),
        character,
        liveStatus: liveApplied.liveStatus,
        ...(Array.isArray(derived?.inventory) ? {
          equipment: currentEquipment, inventory: mergedInventory,
        } : {inventoryLoading: true}),
        // G8L-211: derived.domainRevisions.stat must carry the same stat-domain
        // revision as the lean/SSE views; the raw live revision made the browser
        // drop every later stat snapshot, so confirmed presses never settled.
        derived: withLiveFreshness(
          statState
            ? { ...derived, domainRevisions: { ...(derived?.domainRevisions ?? {}), stat: statState.statRevision } }
            : derived,
          derived,
        ),
        grindTarget,
        grindHubTransition: derived?.grindHubTransition
          ? {
              ...derived.grindHubTransition,
              authoritativeSaveConfirmed:
                !derived.grindHubTransition.active &&
                authoritativeSavePoint?.map ===
                  derived.grindHubTransition.hubId,
              authoritativeSavePoint,
            }
          : null,
        world,
        domainRevisions: {
          ...(derived?.domainRevisions ?? {}),
          ...domainRevisions,
          ...(statState ? { stat: statState.statRevision } : {}),
        },
        combatStream: await combatStreamState(account, session, derived),
        ...projectNativeFarmStats(parsed, nativeFarm, derived),
        ...liveFrameCounters(derived),
      });
  }

  async function serveEvents(url, account, response) {
      const id = instanceId(account.accountId),
        viewerId = String(url.searchParams.get('viewer') ?? ''),
        viewMode = String(url.searchParams.get('view') ?? ''),
        interest =
          observationInterestFromInput(
            String(url.searchParams.get('interest') ?? ''),
            viewMode,
          ) ?? ObservationInterest.IDLE_PAGE,
        presence = validWebViewerId(viewerId)
          ? await updateWebPresence(account, viewerId, interest)
          : null,
        [session, rawSnapshot] = await Promise.all([
          refreshLogProjection(id),
          currentCharacterLiveSnapshot(
            account,
            id,
            OBSERVATION_POLICY.interests.NO_WEB.statusExportMs + 5_000,
          ),
        ]),
        rawLive = withStatDomainSnapshot(account.characterId, rawSnapshot),
        liveRevision = revisionKeyForInterest(rawLive, interest),
        live = withLiveFreshness(
          await tracedCharacterProjection(
            {
              characterId: account.characterId,
              domain: 'live',
              revision: liveRevision,
              variant: interest,
              ttlMs: OBSERVATION_POLICY.projectionCacheMs,
            },
            async () => projectLiveSnapshot(rawLive, interest),
          ),
          rawLive,
        ),
        lines = session.projection.lines,
        requested = url.searchParams.has('cursor')
          ? Number(url.searchParams.get('cursor'))
          : null,
        valid =
          Number.isInteger(requested) &&
          requested >= 0 &&
          requested >= session.projection.cursor - lines.length &&
          requested <= session.projection.cursor &&
          session.projection.cursor - requested <= logProjectionMaximumDelta,
        start = valid
          ? requested - (session.projection.cursor - lines.length)
          : Math.max(0, lines.length - logProjectionInitialLines),
        deltaLines = lines.slice(start),
        rawLines =
          interest === ObservationInterest.COMBAT_PAGE
            ? coalesceCombatEventLines(deltaLines)
            : [],
        combatDelta = coalesceCombatEvents(deltaLines);
      let nativeLog = null;
      let gameplayLog = null;
      if (interest === ObservationInterest.COMBAT_PAGE) {
        // Combat facts arrive only on the Native push. This route does not read
        // persistent_agent_combat_event.
        nativeLog = { available: false, events: [], lines: [], reason: 'COMBAT_PUSH_ONLY' };
        const serverAgentControlled =
          rawLive?.serverAgentReadModel === true ||
          (!rawLines.length &&
            (await characterIsServerAgentControlled(account)));
        if (serverAgentControlled) {
          const commands = await readPlayerGameplayCommands(
            sql, account, url.searchParams.get('gameplayCursor'),
          );
          const controller = pushedControllerStatus(account);
          gameplayLog = {
            ...commands,
            status: playerGameplayLiveStatus({...controller.liveStatus,
              charId: account.characterId, accountId: account.accountId,
              controlOwner: controller.controller,
              ownershipState: stateSseBroker.live.mirror(Number(account.characterId))?.f?.own,
              agentMode: controller.agentMode, runtimePhase: rawLive?.runtimePhase}, account, LIVE_STATUS_MAX_AGE_MS),
          };
        }
      }
      return json(response, 200, {
        cursor: nativeLog
          ? nativeLog.cursor
          : session.projection.cursor,
        reset: nativeLog ? nativeLog.reset : !valid,
        lines: nativeLog ? nativeLog.lines : rawLines,
        ...(nativeLog ? {} : { combatEvents: undefined }),
        combatOutlet: nativeLog ? { available: nativeLog.available, reason: nativeLog.reason ?? null } : undefined,
        gameplayLog,
        combatDelta:
          interest === ObservationInterest.COMBAT_PAGE
            ? undefined
            : combatDelta,
        interest,
        revision: liveRevision,
        live,
        presence,
      });
  }

  return { serveState, serveEvents };
}
