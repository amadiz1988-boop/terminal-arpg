import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, runWithHandlerNativeWaitContext } from './persistent-agent/handler-native-wait-context.mjs';
import { createItemActionAdmission, isPlayerCommandRoute, hasClientPath, createPlayerCommandCap } from './item-action-admission.mjs';
import { activeRequestIntent, noteWorldRead, noteWrite } from './command-request-intent.mjs';
import { admissionVerdict, withAdmission } from './command-admission-mark.mjs';
import { createCommandReplay } from './command-replay.mjs';
import {createQueryCounter, databaseQueueFull, directLoopbackRequest, queryCounterResponse, queueFullResponse} from './dashboard-query-monitor.mjs';
import {createPushReadModel, createConnectionChatCache, createConnectionObservationCache, restrictChatCapability} from './dashboard-push-read-model.mjs';
// P-IR-0: the shared 補給中 wing check, also loaded by the browser (globalThis.SupplyTravelGuard).
// P-ASYNC-1: the same check refuses town travel (not the hub) and character reset.
import './dashboard/supply-travel-guard.js';
const {isSupplyTravelBlocked, isSupplyTravelItemBlocked, isSupplyTownTravelBlocked, SUPPLY_TRAVEL_BLOCKED_TEXT} = globalThis.SupplyTravelGuard;
import { createWorldHealth } from './dashboard/public-world-health.mjs';
import { EventEmitter } from 'node:events';
import {serviceEntryPayload, parseServiceEntryReceipt} from './dashboard/service-entry-contract.mjs';
import {jobChangePayload, parseJobChangeReceipt} from './dashboard/job-change-contract.mjs';
import {readJobChangeModel, readJobChangeReadback} from './dashboard/job-change-server.mjs';
import {newCharacterSql}
  from './persistent-agent/south-gate-spawn.mjs';
import {createServiceEntryAdmission, ENTRY_COOLDOWN_MS} from './service-entry-admission.mjs';
import {passwordLoginEnabledFrom, passwordAccountRejection, codedErrorBody} from './password-account-gate.mjs';
import {serveServiceEntryMedia} from './dashboard/service-entry-media-http.mjs';
import {serveStaticContent} from './dashboard/static-content.mjs';
import {petRouteDisabled, petPreferenceRequest, petsDisabledBody} from './pet-feature.mjs';
import {productionItemDropFile} from './production-item-drop-files.mjs';
import {validFld2, parseRathenaMapCache} from './dashboard/map-field-format.mjs';
import {
  createHmac,
  createHash,
  randomBytes,
  randomInt,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import { execFile } from 'node:child_process';
import { ensureGuardedColumn } from './guarded-column-alter.mjs';
import { createOpsControlPlane } from './ops-control-plane.mjs';
import { createDashboardDatabase } from './dashboard-db.mjs';
import { installUnhandledRejectionLogging, nonOverlappingTask } from './dashboard-background.mjs';
installUnhandledRejectionLogging();
import { createCommandWakeNotifier, createCommandResultWakeReceiver } from './persistent-agent/command-wakeup.mjs';
import { createServerAgentStatQueue, waitForCommandResult } from './persistent-agent/stat-command-queue.mjs';
import { buildCommandView, createCommandResultPush, STATIC_RECEIPT_ACTIONS } from './command-result-push.mjs';
import { awaitLiveRevision as awaitLiveRevisionOnRelay } from './persistent-agent/await-live-revision.mjs';
const notifyPersistentAgentCommand = createCommandWakeNotifier(), persistentAgentResultWake = createCommandResultWakeReceiver();
if (!notifyPersistentAgentCommand.enabled) console.warn('COMMAND_WAKE_DISABLED');
import { merchantSnapshot, parseMerchantReceipt } from './dashboard/merchant-contract.mjs';
import { projectMerchantCategory, merchantSessionScope } from './merchant-category-projection.mjs';
import { kafraSnapshot, kafraItemStorable, kafraServiceProjection, isKafraAction, normalizeKafraPayload, validateKafraSelection, parseKafraReceipt } from './dashboard/kafra-contract.mjs';
import {parseRefineReceipt, validateRefineIntent} from './dashboard/refine-contract.mjs';
import {CHAT_ACTIONS, GLOBAL_CHAT_ACTION, PUBLIC_CHAT_WINDOW_MINUTES, enabledChatActions, globalChatCapability, guildChatCapability, normalizePublicChatRequest, partyChatCapability, publicChatCapability, selectPublicChatFeed, whisperChatCapability} from './dashboard/public-chat-contract.mjs';
import {VOICE_ACTION} from './dashboard/voice-message-contract.mjs';
import {createVoiceMessageService} from './voice-message-service.mjs';
import {readRefineSnapshot as readRefineModel} from './persistent-agent/refine-read-model.mjs';
import {readSocialFeed} from './persistent-agent/system-message-read-model.mjs';
import {EMOTION_ACTIONS, createEmotionFeed, createEmotionSubmit, emotionCapability} from './dashboard/emotion-contract.mjs';
import {readCardSynthesisSnapshot as readCardSynthesisModel} from './persistent-agent/card-synthesis-read-model.mjs';
import {parseCardSynthesisReceipt, validateCardSynthesisIntent} from './dashboard/card-synthesis-contract.mjs';
import {createWorldTreeServer} from './dashboard/world-tree/server.mjs';
import {readGachaEntry, gachaHubLive} from './gacha-media.mjs';
import { GACHA_ACTIONS, isGachaAction, prepareGachaIntent, normalizeGachaIntent, admitGachaIntent, parseGachaReceipt, handleGachaRequest, readGachaNativeModel } from './gacha-transaction.mjs';
import { createTestFixtureCommandTransport, createM1AcceptanceFixtureTransport, fixtureTransportEnabled } from './test-fixture-command.mjs';
import { createAdminTestFixtureContext, createCrSupplyConfigTestRoute } from './cr-supply-config-test.mjs';
import { createAdminRescueRoute } from './dashboard/admin-rescue.mjs';
import { createExternalIdentityStore, hasPasswordCredential, IdentityError } from './account-external-identity.mjs';
import { AUCTION_ACTIONS, auctionCommandRequest, parseAuctionReceipt } from './dashboard/auction-contract.mjs';
import { createAuctionService, readAuctionCharacter, readAuctionEntry } from './auction-service.mjs';
import { serveAuctionMedia } from './auction-media.mjs';
import {
  createDiscordAccountAuth,
  createDiscordRouteHandler,
} from './discord-account-auth.mjs';
import { createGoogleAccountAuth, createGoogleRouteHandler } from './google-account-auth.mjs';
import { characterAutonomyEligibility } from './oauth-account-auth.mjs';
import { createServer } from 'node:http';
import { createFarmOperationLifecycle } from './dashboard/farm-operation-lifecycle.mjs';
import { closeSync, openSync, readFileSync } from 'node:fs';
import {
  mkdir,
  open as openFile,
  readFile,
  readdir,
  rename,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import {
  dirname,
  extname,
  isAbsolute,
  join,
  normalize,
  relative,
  resolve,
} from 'node:path';
import { promisify, isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  PerformanceObserver,
  monitorEventLoopDelay,
  performance,
} from 'node:perf_hooks';
import { gzipSync, gunzipSync, inflateSync } from 'node:zlib';
import {
  isApprovedIsolatedDatabaseName,
  isIsolatedTestMode,
  isolatedWorkerStartRejection,
  normalizeRuntimeMode,
  parseIdentityAllowlist,
} from './isolated-runtime.mjs';
import { QuestRuntimeService } from './quest-runtime/service.mjs';
import { MariaDbQuestRuntimeStore } from './quest-runtime/store.mjs';
import { ServerAgentQuestBridge } from './quest-runtime/server-agent-bridge.mjs';
import {
  firstJobNavigationRoute,
  firstJobResumeTarget,
  firstJobRoute,
  parseFirstJobContent,
  resolveDefaultFarmTarget,
} from './quest-runtime/first-job-content.mjs';
import { AssassinQuestService } from './quest-runtime/assassin-service.mjs';
import { ASSASSIN_JOB_ADAPTER } from './quest-runtime/assassin-adapter.mjs';
import { RogueQuestService } from './quest-runtime/rogue-service.mjs';
import { ROGUE_JOB_ADAPTER } from './quest-runtime/rogue-adapter.mjs';
import { KnightQuestService } from './quest-runtime/knight-service.mjs';
import { KNIGHT_JOB_ADAPTER } from './quest-runtime/knight-adapter.mjs';
import { CrusaderQuestService } from './quest-runtime/crusader-service.mjs';
import { CRUSADER_JOB_ADAPTER } from './quest-runtime/crusader-adapter.mjs';
import {
  createAuthoritativeJobChangeCommitter,
  createJobQuestAdapterRegistry,
} from './quest-runtime/job-adapter-contract.mjs';
import { CommitType } from './quest-runtime/contracts.mjs';
import { JOB_MAPPING_SOURCE, resolveJobName } from './job-name-resolver.mjs';
import { createLoginFailureGate, adminTokenGate } from './web-auth-throttle.mjs';
import { createWebAuthSession } from './web-auth-session.mjs';
import { createSerializedAccountGate } from './account-admission.mjs';
import { httpErrorStatus } from './http-error-status.mjs';
import { buildEdenCourseAQuestJournal } from './persistent-agent/quest-journal-contract.mjs';
import {
  createRolloutGate,
  readEdenCourseARollout,
  readPersistentAgentRollout,
  readRolloutTelemetry,
  recordRolloutEvent,
} from './persistent-agent/rollout-gate.mjs';
import {
  LIVE_STATUS_MAX_AGE_MS,
  LIVE_STATUS_SOURCE,
  FARM_MAP_SOURCE,
  OPENKORE_OWNER,
  SERVER_AGENT_OWNER,
  W1_ACTION,
  buildW1CommandPayload,
  createControllerStatus,
  createLiveStatusView,
  withDashboardSupplyPhase,
  createUnavailableControllerStatus,
  resolveFarmTarget,
  stoppableAgentModes,
} from './persistent-agent/web-canary.mjs';
import {
  AGENT_PHASE,
  FARM_DECISION,
  decideActivation,
  decideFarmStart,
} from './admin-agent-control.mjs';
import {
  assertSpecialTransportHoldSet,
  evaluateFarmMapSelection,
  indexFarmMapAvailability,
} from './persistent-agent/standard-farm-map-availability.mjs';
import { buildPlayerWorldMapProjection } from './persistent-agent/player-world-map-projection.mjs';
import {
  SUPPORT_SESSION_CREATED_FROM,
  SUPPORT_SESSION_MODE,
  classifySupportMutation,
  normalizeSupportActor,
  normalizeSupportSessionInput,
  redactSupportActionAudit,
  redactSupportAuditEvent,
  supportContextView,
} from './support-session.mjs';
import {
  buildPhysicalMapGraph,
  nearestSupplyHubForMap,
  supplyHubs,
} from './grind-hub-routing.mjs';
import {
  buildTerminalRoute,
  loadWarpGraph,
  planFarmMapChange,
  planWebRelocation,
} from './persistent-agent/map-route.mjs';
import {
  loadCanonicalStandardFarmGraph,
  planCanonicalStandardFarmMapChange,
} from './persistent-agent/canonical-standard-farm-route.mjs';
import { kafraContextForPlan } from './persistent-agent/kafra-content.mjs';
import { worldMapTeleportCost, worldMapTeleportDecision } from './persistent-agent/world-map-teleport-policy.mjs';
import { createTeleportRequestDedupe, manualTravelIntent, teleportRequestId,
  teleportStepCommandId } from './persistent-agent/teleport-request-dedupe.mjs';
import { farmMapSupplyPreflight, farmSwitchReachedTarget,
  mayRetryFarmSwitch, paidFarmSwitchResumeDecision } from './persistent-agent/farm-map-supply-preflight.mjs';
import { nativeSupplyPolicy } from './persistent-agent/native-supply-policy.mjs';
import { supplyWeightCommandEnabled, migratePotionWeights, validatePotionWeights, carriedBasisPoints, supplyWeightDisplay } from './dashboard/supply-weight-policy.mjs';
import { SUPPLY_TOWN_SERVICES, SUPPLY_TOWN_STORAGE } from './persistent-agent/supply-town-services.mjs';
import {
  buildWorldMapTeleportCatalog,
  parseBlockedWorldMapFlags,
  parseTownMapFlags,
} from './persistent-agent/world-map-teleport-catalog.mjs';
import {
  decideNormalizationAction,
  resolveSpawnEntry as resolveNoviceSpawnEntry,
} from './persistent-agent/novice-onboarding-spawn.mjs';
import {
  coordinatorDeadlineMsForRouteSteps,
  RELOCATION_REASON,
} from './persistent-agent/relocation-policy.mjs';
import {
  createRelocationProgress,
  relocationStageNeedsCommand,
  nextRelocationAction,
} from './persistent-agent/relocation-executor.mjs';
import {
  existingCommandsForStep,
} from './persistent-agent/relocation-command-surface.mjs';
import {
  applySupplyCycleSettings,
  canonicalToOpenKorePreview,
  validateCanonicalConfig,
} from './dashboard/config-schema.mjs';
import {
  loadCanonicalConfig,
  saveCanonicalConfig,
} from './dashboard/config-storage.mjs';
import { resolveFarmExecutionProfile } from './dashboard/farm-execution-profile.mjs';
import { configWriteAdmission, m1ConfigExecutionCapabilities } from './dashboard/config-capabilities.mjs';
import {
  CharacterProjectionCache,
  CharacterViewerRegistry,
  DomainRevisionTracker,
  OBSERVATION_POLICY,
  ObservationInterest,
  coalesceCombatEventLines,
  coalesceCombatEvents,
  legacyObservationMode,
  nativeFarmEndedAt,
  nativeFarmRunning,
  nativeFarmStartedAt,
  nativeLifeEventLine,
  parseLifeEventFacts,
  projectLivePosition,
  projectGameEntryLeanSnapshot,
  projectLiveSnapshot,
  projectNativeFarmStats,
  publicObservationPolicy,
  revisionKeyForInterest,
  withLiveFreshness,
} from './web-observation.mjs';
import {
  playerGameplayLiveStatus,
  readPlayerCombatEvents,
  decodePlayerCombatCursor,
  encodePlayerCombatCursor,
  readPlayerGameplayCommands,
} from './player-gameplay-log.mjs';
import {
  CombatSseBroker,
  CombatSseRollout,
  gateCombatSseForServerAgent,
} from './combat-sse.mjs';
import { StateSseBroker, StateSseRollout, wakeLoadLimit, safetyMissLine } from './state-sse.mjs';
import { createPaNotifyRelayFromEnv } from './pa-notify-relay.mjs';
import {
  CANARY_ACTIONS as WEB_EXPERIENCE_CANARY_ACTIONS,
  createProductionTelemetry,
  deploymentIdentity,
} from './web-experience/production-telemetry.mjs';
import { createExperienceHealth } from './web-experience/experience-health.mjs';
import {
  buildObservatoryReport,
  createPlayerWebObservatory,
} from './web-experience/player-web-observatory.mjs';
import {
  addWebLatencyDuration,
  currentWebLatencyTrace,
  recordWebDiagnosticQuery,
  runWithWebLatencyTrace,
  withWebLatencyStage,
  webHotPathDiagnosticEnabled,
  webLatencyTraceEnabled,
} from './web-latency-trace.mjs';
import {
  getRoAssetIndexVersion,
  getRoAssetPublicSnapshot,
  resolveItemAsset,
  resolveMonsterDisplayName,
  resolveNpcAsset,
} from './ro-asset-resolver.mjs';

const edenSecretaryName = () =>
  resolveNpcAsset('eden-secretary-lime-evenor').name ?? '秘書萊茵 伊貝努勒';
const edenInstructorName = () =>
  resolveNpcAsset('eden-instructor-boya').name ?? '伊甸園教官 保亞';

const execFileAsync = promisify(execFile);
import {
  buildAdminFixtureNavigationRoute,
  navigationCommandIsPending,
  parseAdminFixtureNavigationInput,
} from './persistent-agent/admin-fixture-navigation.mjs';
const scryptAsync = promisify(scrypt);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const runtime = join(root, '.local', 'ro-stack');
// Production instance root. Isolated tests must point RO_INSTANCE_ROOT at a
// dedicated directory so production control/state/status files are never used.
const defaultInstancesRoot = join(runtime, 'instances');
const instancesRoot = process.env.RO_INSTANCE_ROOT
  ? resolve(process.env.RO_INSTANCE_ROOT)
  : defaultInstancesRoot;
const combatSseRolloutPath = join(
  runtime,
  'dashboard',
  'combat-sse-rollout.json',
);
// G8L-211: {"enabled": false} turns the state stream off; a missing file means on.
const stateSseRolloutPath = join(runtime, 'dashboard', 'state-sse-rollout.json');
const voiceRoot = join(runtime, 'social-voice');
const webRoot = join(dirname(fileURLToPath(import.meta.url)), 'dashboard');
const publicRoot = join(root, 'public');
const skillTreePath = join(publicRoot, 'ro', 'data', 'skill-trees.json');
const mapInfoIndexPath = join(publicRoot, 'ro', 'data', 'map-info.json');
const standardFarmMapRegistryPath = join(
  dirname(fileURLToPath(import.meta.url)),
  'persistent-agent',
  'standard-farm-map-release-registry.json',
);
const webExperienceRegistryPath = join(
  dirname(fileURLToPath(import.meta.url)),
  'web-experience',
  'action-registry.json',
);
const webExperienceTelemetryPath = join(
  runtime,
  'dashboard',
  'web-experience-telemetry.ndjson',
);
const openKorePortalsPath = join(runtime, 'openkore', 'tables', 'portals.txt');
const twroItemTablePath = join(
  runtime,
  'openkore',
  'tables',
  'twRO',
  'items.txt',
);
const edenCourseASequencePath = join(
  dirname(fileURLToPath(import.meta.url)),
  'persistent-agent',
  'quest-sequences',
  'eden-course-a.json',
);
const noviceOnboardingSequencePath = join(
  dirname(fileURLToPath(import.meta.url)),
  'persistent-agent',
  'quest-sequences',
  'novice-onboarding.json',
);
const noviceOnboardingAllowlistPath = join(
  dirname(fileURLToPath(import.meta.url)),
  'persistent-agent',
  'quest-content',
  'novice-onboarding.allowlists.json',
);
const firstJobContentPath = join(
  dirname(fileURLToPath(import.meta.url)),
  'persistent-agent',
  'quest-content',
  'first-job.json',
);
const port = Number(process.env.RO_DASHBOARD_PORT ?? 8788);
const host = process.env.RO_DASHBOARD_HOST ?? '127.0.0.1';
const isolatedLatencyTrace =
  webLatencyTraceEnabled &&
  /^(?:1|true|on)$/i.test(
    String(process.env.WEB_LATENCY_TRACE_ISOLATED ?? '').trim(),
  );
// Isolated test runtime mode. Unset means production: every existing behaviour
// is preserved. RO_RUNTIME_MODE=isolated-test separates cloned fixture DATA
// from execution INTENT so copied desired_running / state.json never launches
// OpenKore on its own.
// Enable only after the matching native command is deployed and accepted.
const nativeSupplyPolicyCommandEnabled = process.env.PA_NATIVE_SUPPLY_POLICY_ENABLED === '1';
const runtimeMode = normalizeRuntimeMode(process.env.RO_RUNTIME_MODE);
const isolatedTestMode = isIsolatedTestMode(runtimeMode);
const isolatedAutomationAccountAllowlist = parseIdentityAllowlist(
  process.env.RO_ISOLATED_AUTOMATION_ALLOWLIST,
);
const isolatedAutomationCharacterAllowlist = parseIdentityAllowlist(
  process.env.RO_ISOLATED_AUTOMATION_CID_ALLOWLIST,
);
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.json': 'application/json; charset=utf-8',
};
const accountPattern = /^[a-zA-Z0-9_]{4,23}$/;
const passwordPattern = /^[a-zA-Z0-9!@#$%^&*_.-]{8,32}$/;
const characterPattern = /^[\p{L}\p{N}_]{2,24}$/u;
const automatedTestAccountPattern = /^(?:jobtest_|gate2_)/i;
const jobQuestAdapters = createJobQuestAdapterRegistry([
  ASSASSIN_JOB_ADAPTER,
  ROGUE_JOB_ADAPTER,
  KNIGHT_JOB_ADAPTER,
  CRUSADER_JOB_ADAPTER,
]);
// rAthena exports every Type: Ammo item as IT_AMMO (10) in the live inventory.
const openKoreAmmoItemTypes = Object.freeze({
  Arrow: 10,
  Dagger: 10,
  Bullet: 10,
  Shell: 10,
  Grenade: 10,
  Shuriken: 10,
  Kunai: 10,
  Cannonball: 10,
  Throwweapon: 10,
});
let databaseQueue = Promise.resolve();
const accountGate = createSerializedAccountGate();
const loginClientAttempts = new Map();
const loginFailures = createLoginFailureGate();
const sessionCache = new Map();
const socialRateLimits = new Map();
const preferenceCache = new Map();
const statusSnapshotCache = new Map();
const statusSnapshotReadState = new Map();
const observationConfigCache = new Map();
const mapPlayerCountCache = new Map();
const taskCommandLocks = new Map();
const statCommandLocks = new Map();
const statCommandResultCache = new Map();
const statDomainRevisionState = new Map();
const mapFieldResponseCache = new Map();
const rankingCache = new Map();
const webPresenceMarkerState = new Map();
const webPresenceUpdateLocks = new Map();
const webViewerRegistry = new CharacterViewerRegistry();
const domainRevisionTracker = new DomainRevisionTracker();
const characterProjectionCache = new CharacterProjectionCache();
const tracedCharacterProjection = (options, builder) =>
  withWebLatencyStage('projection', () =>
    characterProjectionCache.getOrBuild(options, builder),
  );
const combatSseRollout = new CombatSseRollout({
  configPath: combatSseRolloutPath,
});
const combatSseBroker = new CombatSseBroker();
const stateSseRollout = new StateSseRollout({ configPath: stateSseRolloutPath });
// G8L-211: Native TCP hub relay; null without PERSISTENT_AGENT_EVENT_PORT. It connects only
// when the rollout `delta` flag (default true) is on and a viewer subscribes.
const stateSseBroker = new StateSseBroker({
  loadState: loadStateSsePayload,
  checkChanges: readStateSseFingerprints,
  // The stream renews the viewer's presence lease itself (no client heartbeat, no DB read): marker/registry work only.
  onViewerHeartbeat: (viewer) => {
    const interest = webViewerRegistry.current(viewer.characterId, viewer.presenceId);
    if (interest) void updateWebPresence({ accountId: viewer.accountId, characterId: viewer.characterId }, viewer.presenceId, interest).catch(() => {});
  },
  relay: createPaNotifyRelayFromEnv(),
  itemFacts: inventoryItemFacts,
  itemFactsVersion: getRoAssetIndexVersion,
  settingsProvider: () => stateSseRollout.settings(),
  trace: process.env.STATE_SSE_LATENCY_TRACE === '1',
  maximumConcurrentWakeLoads: wakeLoadLimit(process.env.RO_DB_POOL_SIZE),
});
const pushReadModel = createPushReadModel({mirror: id => stateSseBroker.relay?.mirror(id), classify: inventoryItemFacts});
// G8L-211 P-ASYNC-Q: game commands are routed and admitted from the relay mirror only (no DB fallback); without the relay
// every item / stat / skill / dialog command is refused, so say so once at start instead of failing silently per request.
if (!stateSseBroker.relay) console.warn('COMMAND_ADMISSION_RELAY_DISABLED set PERSISTENT_AGENT_EVENT_PORT: game commands are refused without the Native relay mirror');
// G8L-211 W-SETTLE: wait for this character's next Native live push to reach a confirmed revision
// (event-driven on the relay mirror, ≤3 s, no DB read, no SUB). Callers then read once.
function awaitLiveRevision(charId, revision, timeoutMs) {
  assertHandlerNativeWaitAllowed("awaitLiveRevision");
  return withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::awaitLiveRevision::call:awaitLiveRevisionOnRelay", "(stateSseBroker.relay,charId,revision,timeoutMs,{onAbort:wake)", "awaitLiveRevisionOnRelay", () => awaitLiveRevisionOnRelay(stateSseBroker.relay, charId, revision, timeoutMs,
    { onAbort: wake => farmOperations.onSuperseded(wake) }));
}
// TODO(#55): reserved Native gameplay body, consumed directly without log/status reads.
stateSseBroker.relay?.onEvent((event) => {
  pushReadModel.accept(event);
  connectionChatCache.accept(event);
  connectionObservationCache.accept(event);
  if (event.type === 'gameplay' && event.combatFrame)
    combatSseBroker.publish(event.cid, event.combatFrame);
});
// PA_RESULT_V2 names the character (wake only that one); PA_RESULT_V1 has no id (hint-targeted fallback, r12).
persistentAgentResultWake.listen((hint) => {
  stateSseBroker.wake({ characterId: hint?.characterId ?? null });
});
let rathenaMapCachePromise = null;
const mutationMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const rankingClassIds = new Set([0, 1, 2, 3, 4, 5, 6, 21, 23, 24, 25, 4046]);
const rankingCacheDurationMs = 60000;
const webViewerLeaseMs = OBSERVATION_POLICY.leaseMs;
const webPresenceMarkerRefreshMs = OBSERVATION_POLICY.markerRefreshMs;
const logProjectionLineLimit = 100;
const logProjectionInitialLines = 100;
const logProjectionMaximumDelta = 100;
const webPresenceMetrics = {
  markerWrites: 0,
  markerRemovals: 0,
  markerErrors: 0,
};
const securityHeaders = Object.freeze({
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(self), geolocation=()',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
});

async function loadTwroItemNames() {
  try {
    const source = await readFile(twroItemTablePath, 'utf8');
    return new Map(
      source
        .split(/\r?\n/)
        .map((line) => line.match(/^(\d+)#(.+)#$/))
        .filter(Boolean)
        .map((match) => [Number(match[1]), match[2].trim()]),
    );
  } catch {
    return new Map();
  }
}

const dashboardStartupTiming = new Map();
function logDashboardStartupTiming(stage) {
  const mark = {at: new Date().toISOString(), ms: performance.now()};
  dashboardStartupTiming.set(stage, mark);
  console.info(JSON.stringify({event: 'dashboard_startup_timing', stage, at: mark.at,
    processElapsedMs: mark.ms,
    ...Object.fromEntries(['preload_start', 'preload_end', 'first_sql_start'].flatMap(name => {
      const previous = dashboardStartupTiming.get(name);
      return previous ? [[`since_${name}_ms`, mark.ms - previous.ms]] : [];
    }))}));
}
logDashboardStartupTiming('preload_start');
const twroItemNames = await loadTwroItemNames();
const edenCourseASequence = JSON.parse(
  await readFile(edenCourseASequencePath, 'utf8'),
);
const noviceOnboardingSequence = JSON.parse(
  await readFile(noviceOnboardingSequencePath, 'utf8'),
);
const noviceOnboardingAllowlist = JSON.parse(
  await readFile(noviceOnboardingAllowlistPath, 'utf8'),
);
const firstJobContent = parseFirstJobContent(
  JSON.parse(await readFile(firstJobContentPath, 'utf8')),
);
const physicalMapGraph = buildPhysicalMapGraph(
  await readFile(openKorePortalsPath, 'utf8'),
);
const mapRoutingIndex = JSON.parse(await readFile(mapInfoIndexPath, 'utf8'));
const standardFarmMapRegistry = JSON.parse(
  await readFile(standardFarmMapRegistryPath, 'utf8'),
);
const standardFarmMapAvailability = indexFarmMapAvailability(
  standardFarmMapRegistry,
);
assertSpecialTransportHoldSet(standardFarmMapRegistry);
let worldMapTeleportCatalog = null;
let worldMapTownFlagMaps = null;
let playerWorldMapProjection = null;

// W4: physical warp topology of the LIVE rAthena map server, used only to
// resolve a Web-selected SERVER_AGENT destination into an explicit route. The
// map server remains the only movement / transition authority.
const rAthenaRuntimeRoot = process.env.RO_RATHENA_ROOT
  ? resolve(process.env.RO_RATHENA_ROOT)
  : join(runtime, 'rathena');
let serverAgentWarpGraphPromise = null;
function serverAgentWarpGraph() {
  if (!serverAgentWarpGraphPromise)
    serverAgentWarpGraphPromise = loadWarpGraph(rAthenaRuntimeRoot).catch(
      () => new Map(),
    );
  return serverAgentWarpGraphPromise;
}
let standardFarmGraphPromise = null;
function canonicalStandardFarmGraph() {
  if (!standardFarmGraphPromise)
    standardFarmGraphPromise = loadCanonicalStandardFarmGraph(rAthenaRuntimeRoot)
      .catch((error) => { standardFarmGraphPromise = null; throw error; });
  return standardFarmGraphPromise;
}

worldMapTownFlagMaps = new Set([
  ...parseTownMapFlags(await readFile(join(rAthenaRuntimeRoot,
    'npc/mapflag/town.txt'), 'utf8').catch(() => '')),
  ...parseTownMapFlags(await readFile(join(rAthenaRuntimeRoot,
    'npc/re/mapflag/town.txt'), 'utf8').catch(() => '')),
]);
const worldMapSourceIndex = JSON.parse(await readFile(join(root,
  'ops/ro-stack/persistent-agent/world-map-teleport-source.json'), 'utf8'));
const worldMapMapCache = await loadRathenaMapCache();
const worldMapNames = JSON.parse(await readFile(join(publicRoot,
  'ro/data/map-names.json'), 'utf8')).entries;
worldMapTeleportCatalog = await buildWorldMapTeleportCatalog({
  mapInfo: mapRoutingIndex,
  sourceIndex: worldMapSourceIndex,
  mapCache: worldMapMapCache,
  graph: await serverAgentWarpGraph(),
  publicRoot,
  townFlagMaps: worldMapTownFlagMaps,
  blockedFlagMaps: new Set((await Promise.all([
    'npc/mapflag/nowarpto.txt', 'npc/re/mapflag/nowarpto.txt',
    'npc/mapflag/gvg.txt', 'npc/re/mapflag/gvg.txt',
    'npc/mapflag/battleground.txt',
  ].map(async (path) => [...parseBlockedWorldMapFlags(
    await readFile(join(rAthenaRuntimeRoot, path), 'utf8').catch(() => ''),
  )]))).flat()),
  mapNames: worldMapNames,
});
playerWorldMapProjection = buildPlayerWorldMapProjection({
  mapInfo: mapRoutingIndex, catalog: worldMapTeleportCatalog,
  mapCache: worldMapMapCache, townFlagMaps: worldMapTownFlagMaps,
  sourceIndex: worldMapSourceIndex, mapNames: worldMapNames,
  graph: await serverAgentWarpGraph(),
  savedPointSources: await Promise.all([
    'npc/kafras/kafras.txt', 'npc/re/kafras/kafras.txt',
  ].map(async (path) => ({ path, text: await readFile(join(rAthenaRuntimeRoot,
    path), 'utf8').catch(() => '') }))),
});

// Supply uses the rAthena save point for world movement and keeps the existing
// route planner only for the saved town's local shop service leg.

// Farm map eligibility requires authoritative spawn detail plus the canonical
// standard-route release decision. Player Web only projects this registry.
function farmMapEligibility(mapId) {
  const map = mapRoutingIndex.maps?.[String(mapId ?? '')];
  if (!map) return { map: null, farmable: false, reason: 'farm_target_unresolved' };
  const teleport = worldMapTeleportCatalog?.get(String(mapId ?? ''));
  if (teleport) return { map, ...teleport,
    reason: teleport.farmSelectionAvailable ? null : teleport.availabilityReason };
  return {
    map,
    ...evaluateFarmMapSelection({
      mapSummary: map,
      availability: standardFarmMapAvailability.get(String(mapId ?? '')),
    }),
  };
}

async function playerWorldMapAvailability(account) {
  const charId = Number(account.characterId);
  if (!Number.isSafeInteger(charId) || charId <= 0)
    return { maps: [], towns: [], worldMap: playerWorldMapProjection.worldMap,
      destinationList: playerWorldMapProjection.destinationList,
      player: null, cooldownSeconds: 60 };
  const [character, live] = await Promise.all([
    sql(`SELECT c.base_level,c.zeny,COALESCE(r.value,0),c.save_map,c.save_x,c.save_y FROM \`char\` c LEFT JOIN char_reg_num r ON r.char_id=c.char_id AND r.\`key\`='world_teleport_available_at' AND r.\`index\`=0 WHERE c.char_id=${charId} AND c.account_id=${Number(account.accountId)} LIMIT 1;`),
    readPersistentAgentLiveStatusView(charId),
  ]);
  const [levelText, zenyText, availableText, savedMap, savedX, savedY] = String(character ?? '').split('\t');
  const baseLevel = Number(levelText);
  const zeny = live?.fresh ? Number(live.zeny) : Number(zenyText);
  const currentMap = live?.fresh ? String(live.map ?? '') : null;
  const availableAt = Number(availableText) || 0;
  const nowSeconds = Math.floor(Date.now() / 1000);
  const currentIsTown = worldMapTownFlagMaps.has(currentMap) ||
    playerWorldMapProjection.townRows.has(currentMap);
  const savedTownRow = playerWorldMapProjection.townRows.get(savedMap);
  const savedTown = savedMap === 'g8l_hub' && Number(savedX) === 19 && Number(savedY) === 16
    ? { map: savedMap, name: savedTownRow?.name ?? '世界樹',
      x: Number(savedX), y: Number(savedY) } : null;
  const rows = [...playerWorldMapProjection.farmRows.values(),
    ...playerWorldMapProjection.townRows.values()].map((row) => {
    const playerRow = { map: row.map, name: row.name, kind: row.kind,
      locationClass: row.locationClass ?? null,
      farmable: row.kind === 'farm',
      farmSelectionAvailable: row.kind === 'farm',
      minLevel: row.minLevel,
      ...(row.kind === 'town' ? { savedPoint: row.map === 'g8l_hub' ? { x: 19, y: 16 } : null,
        saveAvailable: row.map === 'g8l_hub' } : {}) };
    if (!currentMap || !Number.isSafeInteger(baseLevel) || !Number.isSafeInteger(zeny))
      return { ...playerRow, buttonState: 'PLAYER_STATE_UNAVAILABLE', cost: null };
    const decision = worldMapTeleportDecision({ kind: row.kind,
      currentMap, targetMap: row.map, baseLevel, minLevel: row.minLevel,
      zeny, currentIsTown, availableAt, nowSeconds });
    const sameMapIdleFarmStart = row.kind === 'farm' &&
      decision.reason === 'ALREADY_ON_TARGET_MAP' &&
      live?.agentMode === 'PERSISTENT_IDLE';
    return { ...playerRow, buttonState: sameMapIdleFarmStart ? 'AVAILABLE' : decision.reason,
      cost: decision.cost ?? worldMapTeleportCost({ kind: row.kind, currentMap, baseLevel, minLevel: row.minLevel }),
      cooldownRemaining: decision.cooldownRemaining ?? 0,
      cooldownSeconds: decision.cooldownSeconds ?? 0,
      currentZeny: zeny };
  });
  return { maps: rows.filter((row) => row.kind === 'farm'),
    towns: rows.filter((row) => row.kind === 'town'),
    player: { baseLevel, zeny, currentMap, phase: live?.fresh ? live.phase : null,
      currentX: live?.fresh ? Number(live.x) : null,
      currentY: live?.fresh ? Number(live.y) : null,
      availableAt, savedTown, savedTownSetupRequired: !savedTown },
    worldMap: playerWorldMapProjection.worldMap,
    destinationList: playerWorldMapProjection.destinationList,
    cooldownSeconds: 60 };
}
const webExperienceRegistry = JSON.parse(
  await readFile(webExperienceRegistryPath, 'utf8'),
);
const webExperienceFileHashes = Object.fromEntries(
  [
    ['dashboard.mjs', fileURLToPath(import.meta.url)],
    ['dashboard/app.js', fileURLToPath(new URL('./dashboard/app.js', import.meta.url))],
    ['production-telemetry.mjs', join(dirname(webExperienceRegistryPath), 'production-telemetry.mjs')],
  ].map(([name, path]) => [
    name,
    createHash('sha256').update(readFileSync(path)).digest('hex'),
  ]),
);
const webExperienceTelemetry = createProductionTelemetry({
  registry: webExperienceRegistry,
  enabled: /^(?:1|true|on)$/i.test(
    String(process.env.WEB_EXPERIENCE_CANARY_ENABLED ?? '').trim(),
  ),
  canaryAccountIds: String(process.env.WEB_EXPERIENCE_CANARY_ACCOUNTS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
  canaryCharacterIds: String(process.env.WEB_EXPERIENCE_CANARY_CHARACTERS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
  canaryUsernames: String(process.env.WEB_EXPERIENCE_CANARY_USERS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
  percentage: Number(process.env.WEB_EXPERIENCE_CANARY_PERCENTAGE ?? 0),
  rollingFilePath: webExperienceTelemetryPath,
  deployment: deploymentIdentity({
    gitSha: process.env.WEB_DEPLOYMENT_GIT_SHA ?? process.env.GIT_SHA,
    fileHashes: webExperienceFileHashes,
  }),
});
// WEB_REAL_USER_EXPERIENCE_V1 rolling read model. Fed by the SAME ingest
// endpoint and canary eligibility as production telemetry; no second transport.
const webExperienceHealth = createExperienceHealth();
const playerWebObservatory = createPlayerWebObservatory();

async function loadSkillAutomationDefinitions() {
  const data = JSON.parse(await readFile(skillTreePath, 'utf8'));
  return new Map(
    Object.entries(data.jobs ?? {}).flatMap(([jobId, job]) =>
      (job.skills ?? [])
        .filter((skill) => skill.automationMode)
        .map((skill) => [`${jobId}:${skill.id}`, skill]),
    ),
  );
}

const skillAutomationDefinitions = await loadSkillAutomationDefinitions();
logDashboardStartupTiming('preload_end');

function localizedItemName(itemId, fallback) {
  const officialName = twroItemNames.get(Number(itemId));
  if (/\p{Script=Han}/u.test(officialName ?? '')) return officialName;
  if (/\p{Script=Han}/u.test(fallback ?? '')) return fallback;
  return `道具 #${itemId}`;
}

// PL1-A factual diary projection. This is a read model over the authoritative
// Persistent Life tables; it does not create lifecycle facts or narrative text.
const persistentLifeEventTypes = new Set([
  'SESSION_STARTED',
  'SESSION_ENDED',
  'FARM_SESSION_STARTED',
  'FARM_SESSION_STOPPED',
  'MONSTER_KILL',
  'LOOT_ACQUIRED',
  'MAP_CHANGED',
  'NPC_INTERACTION',
  'PLAYER_DEATH',
]);
const persistentLifeEmptyCounts = () => ({
  total: 0,
  kills: 0,
  loot: 0,
  npcInteractions: 0,
  mapChanges: 0,
  deaths: 0,
});
const persistentLifeProjectionLimit = 120;
const persistentLifeHighlightLimit = 5;

function persistentLifeSchemaUnavailable(error) {
  return /persistent_life_(?:session|event).*(?:doesn't exist|does not exist)|Unknown table/i.test(
    String(error?.message ?? error),
  );
}

function persistentLifeMapLabel(mapId) {
  const id = String(mapId ?? '').trim();
  if (!id) return '';
  return String(mapRoutingIndex.maps?.[id]?.name ?? id);
}

function persistentLifeEventLabel(event) {
  const facts = event.facts ?? {};
  const map = persistentLifeMapLabel(event.map || facts.map);
  switch (event.eventType) {
    case 'SESSION_STARTED':
      return '角色開始活動';
    case 'SESSION_ENDED':
      return '角色結束活動';
    case 'FARM_SESSION_STARTED':
      return '開始自動狩獵';
    case 'FARM_SESSION_STOPPED':
      return '結束自動狩獵';
    case 'MONSTER_KILL': {
      const mobId = Number(facts.mobId);
      const name = Number.isSafeInteger(mobId) && mobId > 0
        ? resolveMonsterDisplayName({ mobId })
        : '';
      return name ? `擊敗${name}` : '擊敗怪物';
    }
    case 'LOOT_ACQUIRED': {
      const itemId = Number(facts.itemId);
      const name = Number.isSafeInteger(itemId) && itemId > 0
        ? localizedItemName(itemId, facts.itemName)
        : '取得物品';
      return `取得${name}`;
    }
    case 'MAP_CHANGED':
      return map ? `移動至${map}` : '地圖變更';
    case 'NPC_INTERACTION': {
      const npc = String(facts.npc ?? facts.npcName ?? '').trim();
      return npc ? `與${npc}互動` : 'NPC 互動';
    }
    case 'PLAYER_DEATH':
      return '角色死亡';
    default:
      return '';
  }
}

function persistentLifeFactsFromHex(hex) {
  const value = String(hex ?? '').trim();
  if (!value) return {};
  if (value.length > 8192) return {};
  return parseLifeEventFacts(Buffer.from(value, 'hex').toString('utf8'));
}

function persistentLifeEventOrder(left, right) {
  return left.sequence - right.sequence || left.eventId - right.eventId;
}

function projectPersistentLifeEvent(row, sessionId) {
  const event = {
    eventId: Number(row[0]),
    sequence: Number(row[1]),
    occurredAt: row[2] || null,
    eventType: row[3] || '',
    map: row[4] || null,
    facts: persistentLifeFactsFromHex(row[5]),
    importance: Number(row[6] ?? 0),
    source: row[7] || '',
    sessionId,
  };
  if (!persistentLifeEventTypes.has(event.eventType)) return null;
  const label = persistentLifeEventLabel(event);
  if (!label) return null;
  return {
    eventId: event.eventId,
    sequence: event.sequence,
    occurredAt: event.occurredAt,
    eventType: event.eventType,
    map: event.map,
    facts: event.facts,
    source: event.source,
    label,
    importance: event.importance,
  };
}

function persistentLifeEmptyProjection() {
  return {
    available: true,
    session: null,
    counts: persistentLifeEmptyCounts(),
    highlights: [],
    events: [],
  };
}

async function readPersistentLifeDiary(account, charId) {
  const accountId = Number(account.accountId);
  const id = Number(charId);
  try {
    const sessionOutput = await sql(
      `SELECT session_id,status,DATE_FORMAT(started_at,'%Y-%m-%d %H:%i:%s.%f'),` +
        `COALESCE(DATE_FORMAT(ended_at,'%Y-%m-%d %H:%i:%s.%f'),'') AS ended_at,` +
        `COALESCE(start_map,''),COALESCE(end_map,''),event_count,` +
        `IF(seen_at IS NULL,0,1),` +
        `DATE_FORMAT(seen_at,'%Y-%m-%d %H:%i:%s.%f') AS seen_at ` +
        `FROM persistent_life_session ` +
        `WHERE char_id=${id} AND account_id=${accountId} ` +
        `AND status IN ('ACTIVE','COMPLETED','INTERRUPTED') ` +
        `ORDER BY IF(status='ACTIVE',0,1),started_at DESC,session_id DESC LIMIT 1;`,
    );
    if (!sessionOutput) return persistentLifeEmptyProjection();
    const sessionRow = sessionOutput.split('\t');
    const sessionId = sessionRow[0];
    const eventOutput = await sql(
      `SELECT event_id,sequence,DATE_FORMAT(occurred_at,'%Y-%m-%d %H:%i:%s.%f'),` +
        `event_type,COALESCE(map,''),HEX(COALESCE(facts,'')),importance,source ` +
        `FROM persistent_life_event e JOIN persistent_life_session s ` +
        `ON s.session_id=e.session_id AND s.char_id=e.char_id ` +
        `WHERE e.session_id='${escapeSql(sessionId)}' AND e.char_id=${id} ` +
        `AND ((s.seen_at IS NULL AND e.occurred_at>=s.started_at) ` +
        `OR (s.seen_at IS NOT NULL AND e.occurred_at>s.seen_at)) ` +
        `ORDER BY sequence ASC,event_id ASC LIMIT ${persistentLifeProjectionLimit};`,
    );
    const seenSequences = new Set();
    const events = (eventOutput ? eventOutput.split(/\r?\n/) : [])
      .filter(Boolean)
      .map((line) => projectPersistentLifeEvent(line.split('\t'), sessionId))
      .filter((event) => {
        if (!event || seenSequences.has(event.sequence)) return false;
        seenSequences.add(event.sequence);
        return true;
      })
      .sort(persistentLifeEventOrder);
    const counts = events.reduce((result, event) => {
      result.total += 1;
      if (event.eventType === 'MONSTER_KILL') result.kills += 1;
      if (event.eventType === 'LOOT_ACQUIRED') result.loot += 1;
      if (event.eventType === 'NPC_INTERACTION') result.npcInteractions += 1;
      if (event.eventType === 'MAP_CHANGED') result.mapChanges += 1;
      if (event.eventType === 'PLAYER_DEATH') result.deaths += 1;
      return result;
    }, persistentLifeEmptyCounts());
    const highlights = events
      .slice()
      .sort((left, right) => right.importance - left.importance || persistentLifeEventOrder(left, right))
      .slice(0, persistentLifeHighlightLimit)
      .sort(persistentLifeEventOrder)
      .map(({ importance, ...event }) => event);
    // An ACTIVE session remains the current lifecycle owner, but an empty
    // acknowledgement window must not reopen an already-read Diary.
    if (events.length === 0 && sessionRow[1] === 'ACTIVE')
      return persistentLifeEmptyProjection();
    return {
      available: true,
      session: {
        sessionId,
        status: sessionRow[1],
        startedAt: sessionRow[2] || null,
        endedAt: sessionRow[3] || null,
        startMap: sessionRow[4] || null,
        endMap: sessionRow[5] || null,
        eventCount: Number(sessionRow[6] ?? 0),
        seen: events.length === 0 ? sessionRow[7] === '1' : false,
      },
      counts,
      highlights,
      events: events.map(({ importance, ...event }) => event),
    };
  } catch (error) {
    if (persistentLifeSchemaUnavailable(error))
      return { ...persistentLifeEmptyProjection(), available: false };
    throw error;
  }
}

class HttpError extends Error {
  // admission: 'refused' only where the throw site knows nothing was stored (W2 fix11; see command-admission-mark.mjs);
  // 'invalid' = refused by a check of the request body alone (fix13): the only mark a resend may trust without a lookup.
  constructor(statusCode, message, retryAfter = 0, publicCode = '', admission = '') {
    super(message);
    this.statusCode = statusCode;
    this.retryAfter = retryAfter;
    this.publicCode = publicCode;
    if (admission) this.admission = admission;
  }
}

const serviceEntryAdmission = createServiceEntryAdmission({ HttpError });
const submitPlayerCommand = createItemActionAdmission({ HttpError,
  recoverReplay: createCommandReplay({ HttpError,
    readAdmission: async (account, charId, id, hash) => ownershipCommandReadback(account, charId,
      await commandResultPush.readAdmission(account, charId, id, hash)),
  }),
});
const playerCommandCap = createPlayerCommandCap({ consume: (...a) => consumeRateLimit(...a), HttpError });

const passwordLoginEnabled = passwordLoginEnabledFrom(process.env);

const secrets = JSON.parse(
  await readFile(join(runtime, 'secrets.json'), 'utf8'),
);
const databaseHost = process.env.RO_DB_HOST ?? '127.0.0.1';
const databasePort = Number(process.env.RO_DB_PORT ?? 3307);
const databaseUser = process.env.RO_DB_USER ?? 'rathena_local';
const databaseName = process.env.RO_DB_NAME ?? 'ragnarok';
const databasePassword =
  process.env.RO_DB_PASSWORD ?? secrets.databasePassword;
const databasePool = createDashboardDatabase({
  host: databaseHost,
  port: databasePort,
  user: databaseUser,
  password: databasePassword,
  database: databaseName,
  poolSize: process.env.RO_DB_POOL_SIZE,
  queueLimit: process.env.RO_DB_QUEUE_LIMIT,
  connectTimeoutMs: process.env.RO_DB_CONNECT_TIMEOUT_MS,
  acquireTimeoutMs: process.env.RO_DB_ACQUIRE_TIMEOUT_MS,
  idleTimeoutMs: process.env.RO_DB_IDLE_TIMEOUT_MS,
});

// Development side (user decision 2026-10-02) keeps absolute account
// registration rights: the Cloudflare Access admin host, a local admin token, or
// a direct local request that did not pass through the Cloudflare tunnel.
function developerRegistrationAllowed(request) {
  if (adminActorFromRequest(request)) return true;
  return loopbackRequest(request);
}
// First Google or Discord sign-in creates the Ghost Island account (the only
// player registration path since 2026-10-02). Runs inside the identity
// transaction; rAthena login is MyISAM, so a later failure can leave an unused
// login row without credentials or identity, which cannot sign in.
const oauthAccountPrefix = Object.freeze({ google: 'g', discord: 'd' });
async function provisionOAuthAccount(query, identity, { request, now, provider }) {
  if (!developerRegistrationAllowed(request)) {
    try {
      await assertRegistrationAllowed(clientAddress(request));
    } catch {
      throw new IdentityError(provider + '_registration_unavailable', 429);
    }
  }
  void identity;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const userid = (oauthAccountPrefix[provider] ?? 'o') + '_' +
      randomBytes(12).toString('hex').slice(0, 14);
    if (!accountPattern.test(userid)) continue;
    const taken = await query('SELECT account_id FROM login WHERE userid=? LIMIT 1', [userid]);
    if (taken[0]) continue;
    const created = await query(
      "INSERT INTO login (userid,user_pass,sex,email,character_slots) VALUES (?,?,'M',?,1)",
      [userid, internalGamePassword(), userid + '@local.invalid'],
    );
    const accountId = Number(created.insertId);
    if (!Number.isSafeInteger(accountId) || accountId <= 0) break;
    await query('INSERT IGNORE INTO web_account_flags (account_id,is_test,updated_at) VALUES (?,0,?)', [accountId, now]);
    return accountId;
  }
  throw new IdentityError(provider + '_registration_unavailable', 503);
}
const discordIdentityStore = createExternalIdentityStore(databasePool.pool, { provider: 'discord' });
const discordAccountAuth = createDiscordAccountAuth({
  store: discordIdentityStore,
  provisionAccount: provisionOAuthAccount,
  env: process.env,
  invalidateSession: (hash) => webAuthSession.invalidate(hash),
});
const discordRouteHandler = createDiscordRouteHandler({
  auth: discordAccountAuth,
  getAccount: (request) => sessionAccount(request),
  originAllowed: (request) => mutationOriginAllowed(request),
  allowStart: (request) => {
    const key = clientAddress(request);
    return consumeRateLimit(loginClientAttempts, 'discord:' + key, 300_000, 20);
  },
});
const googleIdentityStore = createExternalIdentityStore(databasePool.pool, { provider: 'google' });
const googleAccountAuth = createGoogleAccountAuth({
  store: googleIdentityStore,
  env: process.env,
  provisionAccount: provisionOAuthAccount,
  invalidateSession: (hash) => webAuthSession.invalidate(hash),
});
const googleRouteHandler = createGoogleRouteHandler({
  auth: googleAccountAuth,
  getAccount: (request) => sessionAccount(request),
  originAllowed: (request) => mutationOriginAllowed(request),
  allowStart: (request) => {
    const key = clientAddress(request);
    return consumeRateLimit(loginClientAttempts, 'google:' + key, 300_000, 20);
  },
});

const productionMetricsStartedAt = Date.now();
const eventLoopDelay = monitorEventLoopDelay({ resolution: 20 });
eventLoopDelay.enable();
const gcMetrics = { count: 0, durationMs: 0 };
const gcObserver = new PerformanceObserver((list) => {
  for (const entry of list.getEntries()) {
    gcMetrics.count += 1;
    gcMetrics.durationMs += entry.duration;
  }
});
gcObserver.observe({ entryTypes: ['gc'] });

function newRateBuckets() {
  return Array.from({ length: 60 }, () => ({ second: -1, count: 0, bytes: 0 }));
}

function recordRate(buckets, count = 1, bytes = 0, now = Date.now()) {
  const second = Math.floor(now / 1_000),
    bucket = buckets[second % buckets.length];
  if (bucket.second !== second) {
    bucket.second = second;
    bucket.count = 0;
    bucket.bytes = 0;
  }
  bucket.count += count;
  bucket.bytes += bytes;
}

function summarizeRate(buckets, seconds = 10, now = Date.now()) {
  const currentSecond = Math.floor(now / 1_000),
    active = buckets.filter(
      (bucket) =>
        bucket.second >= currentSecond - seconds + 1 &&
        bucket.second <= currentSecond,
    ),
    count = active.reduce((sum, bucket) => sum + bucket.count, 0),
    bytes = active.reduce((sum, bucket) => sum + bucket.bytes, 0);
  return {
    requestsPerSecond: count / seconds,
    bytesPerSecond: bytes / seconds,
  };
}

function percentile(values, ratio) {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(sorted.length * ratio) - 1)];
}

function metricDomain(url) {
  const pathname = url?.pathname ?? '';
  if (pathname === '/api/combat-stream') return 'combat-stream';
  if (pathname === '/api/state-stream') return 'state-stream';
  if (pathname === '/api/events') return 'combat';
  if (/inventory|equipment|item/.test(pathname)) return 'inventory';
  if (pathname === '/api/status-point') return 'stat';
  if (/ownership|persistent-agent/.test(pathname)) return 'ownership';
  if (/social|voice/.test(pathname)) return 'social';
  if (/journal/.test(pathname)) return 'journal';
  if (/quest|eden|onboarding/.test(pathname)) return 'quest';
  if (pathname === '/api/state') {
    const interest = String(url.searchParams.get('interest') ?? '');
    if (interest === ObservationInterest.COMBAT_PAGE) return 'combat';
    if (interest === ObservationInterest.QUEST_PAGE) return 'quest';
    if (interest === ObservationInterest.INVENTORY_PAGE) return 'inventory';
    if (interest === ObservationInterest.SOCIAL_PAGE) return 'social';
  }
  return pathname.startsWith('/api/') ? 'other' : 'static';
}

function newRequestMetric() {
  return { total: 0, errors: 0, bytes: 0, rates: newRateBuckets(), latencies: [] };
}

const requestMetrics = new Map();
function recordRequestMetric(domain, statusCode, durationMs, bytes) {
  const metric = requestMetrics.get(domain) ?? newRequestMetric();
  requestMetrics.set(domain, metric);
  metric.total += 1;
  metric.errors += statusCode >= 400 ? 1 : 0;
  metric.bytes += bytes;
  metric.latencies.push(durationMs);
  if (metric.latencies.length > 2_048)
    metric.latencies.splice(0, metric.latencies.length - 2_048);
  recordRate(metric.rates, 1, bytes);
}

function requestMetricsSummary() {
  return Object.fromEntries(
    [...requestMetrics.entries()].map(([domain, metric]) => [
      domain,
      {
        total: metric.total,
        errors: metric.errors,
        ...summarizeRate(metric.rates),
        p50Ms: percentile(metric.latencies, 0.5),
        p95Ms: percentile(metric.latencies, 0.95),
        p99Ms: percentile(metric.latencies, 0.99),
      },
    ]),
  );
}

function eventLoopLagSummary({ reset = false } = {}) {
  const summary = {
    meanMs: Number(eventLoopDelay.mean) / 1e6 || 0,
    maxMs: Number(eventLoopDelay.max) / 1e6 || 0,
    p95Ms: Number(eventLoopDelay.percentile(95)) / 1e6 || 0,
    p99Ms: Number(eventLoopDelay.percentile(99)) / 1e6 || 0,
  };
  if (reset) eventLoopDelay.reset();
  return summary;
}

const databaseQueryCounter = createQueryCounter();
const databaseMetrics = {
  total: 0,
  errors: 0,
  rates: newRateBuckets(),
  latencies: [],
};

function escapeSql(value) {
  return String(value).replaceAll('\\', '\\\\').replaceAll("'", "''");
}
async function executeSql(statement) {
  return await withWebLatencyStage('db', async () => {
  const started = performance.now();
  const firstSql = !dashboardStartupTiming.has('first_sql_start');
  if (firstSql) logDashboardStartupTiming('first_sql_start');
  databaseMetrics.total += 1;
  recordRate(databaseMetrics.rates);
  try {
    databaseQueryCounter.count(statement);
    return (await databasePool.queryText(statement)).trim();
  } catch (error) {
    databaseMetrics.errors += 1;
    throw error;
  } finally {
    if (firstSql) logDashboardStartupTiming('first_sql_end');
    databaseMetrics.latencies.push(performance.now() - started);
    if (databaseMetrics.latencies.length > 2_048)
      databaseMetrics.latencies.splice(
        0,
        databaseMetrics.latencies.length - 2_048,
      );
  }
  });
}
async function sql(statement, category = 'player_required') {
  noteWorldRead(); // W2 fix11: a refusal after any SQL may be the world answering an earlier copy
  if (webHotPathDiagnosticEnabled)
    recordWebDiagnosticQuery(category === 'player_required' &&
      currentWebLatencyTrace()?.endpoint.startsWith('/api/admin/')
      ? 'admin_data' : category);
  if (/^\s*SELECT\b/i.test(statement)) return await executeSql(statement);
  const task = databaseQueue.then(() => executeSql(statement));
  databaseQueue = task.catch(() => {});
  // A statement the pool refused ("Queue limit reached") never reached the database; any other outcome may have.
  try { const value = await task; noteWrite(); return value; }
  catch (error) { if (!databaseQueueFull(error)) noteWrite(); throw error; }
}

// C3 SERVER OPS: one cached runtime sampler for this Dashboard process. Browser
// requests read the cache; they never spawn PowerShell/CIM themselves.
const opsControlPlane = createOpsControlPlane({
  root,
  canonicalRathenaRoot: join(root, '.local', 'ro-stack', 'rathena'),
  canonicalPorts: { login: 6901, character: 6122, map: 5122 },
  databasePort: Number(databasePort),
  statePath: join(runtime, 'state.json'),
  dashboardPort: Number(port),
  sql,
});
// Ops status is sampled on explicit Admin requests only (G8L-211).

async function readQuestAuthority({ charId, accountId, questId, adapterId }) {
  const requestedQuestId = Number.isSafeInteger(Number(questId)) && Number(questId) > 0
    ? Number(questId)
    : 0;
  const adapter = adapterId
    ? jobQuestAdapters.get(String(adapterId).toUpperCase())
    : [...jobQuestAdapters.values()].find((candidate) =>
        candidate.questStateMapping.questIds?.includes(requestedQuestId),
      );
  const questIds = [...new Set([
    ...(adapter?.questStateMapping?.questIds ?? []),
    ...(requestedQuestId ? [requestedQuestId] : []),
  ])].filter((value) => Number.isSafeInteger(Number(value)) && Number(value) > 0);
  const variableKeys = [...new Set(adapter?.questStateMapping?.variables ?? [])]
    .filter((value) => /^[A-Za-z0-9_]{1,64}$/.test(value));
  const itemIds = [...new Set([
    ...(adapter?.requiredItems ?? []).map((item) => Number(item.itemId)),
    ...(adapter?.equipmentRequirements ?? []).map((item) => Number(item.itemId)),
  ])]
    .filter((value) => Number.isSafeInteger(value) && value > 0);
  const [output, questOutput, variableOutput, itemOutput, equippedItemOutput] = await Promise.all([
    sql(
      `SELECT c.class,c.base_level,c.job_level,c.hp,c.max_hp,c.sp,c.max_sp,c.skill_point,c.last_map,c.last_x,c.last_y,c.online,c.zeny,COALESCE(q.quest_id,''),COALESCE(q.state,'') FROM \`char\` c LEFT JOIN quest q ON q.char_id=c.char_id AND q.quest_id=${requestedQuestId} WHERE c.char_id=${Number(charId)} AND c.account_id=${Number(accountId)} LIMIT 1;`,
    ),
    questIds.length
      ? sql(`SELECT quest_id,state FROM quest WHERE char_id=${Number(charId)} AND quest_id IN (${questIds.join(',')});`)
      : '',
    variableKeys.length
      ? sql(`SELECT \`key\`,value FROM char_reg_num WHERE char_id=${Number(charId)} AND \`key\` IN (${variableKeys.map((key) => `'${key}'`).join(',')});`)
      : '',
    itemIds.length
      ? sql(`SELECT nameid,SUM(amount) FROM inventory WHERE char_id=${Number(charId)} AND nameid IN (${itemIds.join(',')}) GROUP BY nameid;`)
      : '',
    itemIds.length
      ? sql(`SELECT nameid,SUM(amount) FROM inventory WHERE char_id=${Number(charId)} AND equip<>0 AND nameid IN (${itemIds.join(',')}) GROUP BY nameid;`)
      : '',
  ]);
  if (!output) throw new HttpError(404, '角色不存在');
  const row = output.split('\t');
  const liveStatus = row[11] === '1'
    ? await currentStatusSnapshot(instanceId(accountId))
    : null;
  return {
    currentJob: Number(row[0]),
    baseLevel: Number(row[1]),
    jobLevel: Number(row[2]),
    hp: Number(liveStatus?.hp ?? row[3]),
    maxHp: Number(liveStatus?.maxHp ?? row[4]),
    sp: Number(liveStatus?.sp ?? row[5]),
    maxSp: Number(liveStatus?.maxSp ?? row[6]),
    skillPoint: Number(row[7]),
    map: liveStatus?.map ?? row[8],
    x: Number(liveStatus?.playerX ?? row[9]),
    y: Number(liveStatus?.playerY ?? row[10]),
    online: row[11] === '1',
    zeny: Number(liveStatus?.zeny ?? row[12]),
    questId: row[13] ? Number(row[13]) : null,
    questState: row[14] ? Number(row[14]) : null,
    questStates: Object.fromEntries(
      questOutput ? questOutput.split(/\r?\n/).map((line) => line.split('\t').map(Number)) : [],
    ),
    variables: Object.fromEntries(
      variableOutput ? variableOutput.split(/\r?\n/).map((line) => {
        const [key, value] = line.split('\t');
        return [key, Number(value)];
      }) : [],
    ),
    items: Object.fromEntries(
      itemOutput ? itemOutput.split(/\r?\n/).map((line) => line.split('\t').map(Number)) : [],
    ),
    equippedItems: Object.fromEntries(
      equippedItemOutput ? equippedItemOutput.split(/\r?\n/).map((line) => line.split('\t').map(Number)) : [],
    ),
    dead: Number(liveStatus?.hp ?? row[3]) <= 0,
    observedAt: new Date().toISOString(),
  };
}

const jobChangeCommitters = new Map(
  [...jobQuestAdapters].map(([adapterId, adapter]) => [
    adapterId,
    createAuthoritativeJobChangeCommitter({
      adapter,
      queueCharacterCommand,
      sendCommitCommand: sendQuestCommitCommand,
      authorityReader: readQuestAuthority,
    }),
  ]),
);
async function commitRegisteredJobChange(context) {
  const adapterId = String(context.payload?.adapterId ?? '').toUpperCase();
  const committer = jobChangeCommitters.get(adapterId);
  if (!committer) throw new Error('JOB_QUEST_ADAPTER_NOT_REGISTERED');
  return committer(context);
}

const questRuntimeStore = new MariaDbQuestRuntimeStore({ sql });
const questRuntimeService = new QuestRuntimeService({
  store: questRuntimeStore,
  authorityReader: readQuestAuthority,
  authoritativeCommitters: { [CommitType.JOB_CHANGE]: commitRegisteredJobChange },
});
// P2I: native SERVER_AGENT Quest Runtime transport. It enqueues the generic
// `run_server_command` / `start_navigation` primitives on the canonical
// `persistent_agent_command` queue. This is the only Quest Runtime transport.
const serverAgentQuestBridge = new ServerAgentQuestBridge({
  readAgentStateRevision: async (charId) => {
    const row = await readAgentStateRow(charId);
    return row ? Number(row.revision) : Number.NaN;
  },
  enqueueCommand: async ({ charId, accountId, action, payload, expectedRevision, commandId }) => {
    await queueOwnershipCommand(
      { accountId: Number(accountId), characterId: Number(charId) },
      Number(charId),
      { action, ...payload, expectedRevision, commandId },
    );
  },
});
// C4 / OPENKORE_BRIDGE_PRODUCTION_REACHABLE = NO: the legacy
// `OpenKoreQuestBridge` is no longer imported or instantiated. Quest Runtime
// dispatch is native-only. A non-SERVER_AGENT controller has no native Quest
// Runtime primitive, so it fails closed (NATIVE_CAPABILITY_GAP) rather than
// falling back to a filesystem `.cmd` transport.
const questRuntimeWatch = new Map(); // accountId -> lease expiry (in-memory only)
const questRuntimeDispatchBridge = {
  async dispatch(state) {
    const charId = Number(state.charId);
    const account = { accountId: Number(state.accountId), characterId: charId };
    const controller = await readCharacterControllerStatus(account, charId, {
      includeFarmTarget: false,
    });
    if (controller.available && controller.controller === SERVER_AGENT_OWNER)
      return await serverAgentQuestBridge.dispatch(state);
    if (!controller.available && controller.unavailableReason === 'agent_status_unavailable')
      throw new HttpError(503, '系統狀態暫時無法讀取，已停止操作以保護角色');
    throw new HttpError(501, 'NATIVE_CAPABILITY_GAP');
  },
  consumeAccount: async () => [],
  refreshWatchedAccounts: async () => questRuntimeWatch.size,
  consumeWatchedAccounts: async () => [],
  watchedAccountCount: () => questRuntimeWatch.size,
  watchAccount: (accountId) => {
    questRuntimeWatch.set(Number(accountId), Date.now() + 600_000);
  },
};
const assassinQuestService = new AssassinQuestService({
  runtimeService: questRuntimeService,
  bridge: questRuntimeDispatchBridge,
});
const rogueQuestService = new RogueQuestService({
  runtimeService: questRuntimeService,
  bridge: questRuntimeDispatchBridge,
});
const knightQuestService = new KnightQuestService({
  runtimeService: questRuntimeService,
  bridge: questRuntimeDispatchBridge,
});
const crusaderQuestService = new CrusaderQuestService({
  runtimeService: questRuntimeService,
  bridge: questRuntimeDispatchBridge,
});
const jobQuestServices = new Map([
  [ASSASSIN_JOB_ADAPTER.id, assassinQuestService],
  [ROGUE_JOB_ADAPTER.id, rogueQuestService],
  [KNIGHT_JOB_ADAPTER.id, knightQuestService],
  [CRUSADER_JOB_ADAPTER.id, crusaderQuestService],
]);

function registeredJobQuestService(adapterId) {
  const service = adapterId
    ? jobQuestServices.get(String(adapterId).toUpperCase())
    : null;
  if (!service) throw new HttpError(422, '二轉職業 Adapter 尚未註冊');
  return service;
}

// P2-OPENKORE-EXIT-MAINLINE: second-job automation is CLOSED_TEST only.
// All registered Quest Runtime job adapters (ASSASSIN/ROGUE/KNIGHT/CRUSADER)
// are second-job automation. The first-job / public native flow does NOT use
// these adapters and is intentionally NOT covered by this gate.
// Reuses existing authorization only: isolated automation allowlists and the
// existing web_account_flags.is_test privileged-test flag.
async function isSecondJobClosedTestAuthorized(account) {
  const accountId = Number(account?.accountId);
  const characterId = Number(account?.characterId);
  if (Number.isSafeInteger(accountId) && accountId > 0 && isolatedAutomationAccountAllowlist.has(accountId))
    return true;
  if (Number.isSafeInteger(characterId) && characterId > 0 && isolatedAutomationCharacterAllowlist.has(characterId))
    return true;
  if (!Number.isSafeInteger(accountId) || accountId <= 0) return false;
  const row = await sql(
    `SELECT is_test FROM web_account_flags WHERE account_id=${accountId} LIMIT 1;`,
  );
  return String(row ?? '').split('\t')[0].trim() === '1';
}
// Second-job routes fail closed with HTTP 403 { code: 'CLOSED_TEST_ONLY' }
// BEFORE any queueCharacterCommand / OpenKoreQuestBridge.dispatch / startWorker
// / .cmd creation / OpenKore controller activation.
let questCallbackPumpActive = false;
let questCallbackRecoveryDiscoveryComplete = false;
async function consumeQuestRuntimeCallbacks() {
  if (questCallbackPumpActive) return;
  questCallbackPumpActive = true;
  try {
    if (!questCallbackRecoveryDiscoveryComplete) {
      await questRuntimeDispatchBridge.refreshWatchedAccounts();
      questCallbackRecoveryDiscoveryComplete = true;
    }
    await questRuntimeDispatchBridge.consumeWatchedAccounts();
  } catch (error) {
    if (error?.code !== 'ENOENT')
      console.error('Quest callback pump failed:', error);
  } finally {
    questCallbackPumpActive = false;
  }
}
// Retired no-op Quest callback pump removed (G8L-211).

// G8L-211 Q1: viewing only reads. peekPublicState never INSERTs and project
// never saves or dispatches; a projection whose reconcile would write is kept
// in pendingQuestAdvance, keyed by the cached object, for the quest page to advance.
async function readQuestRuntimeForAccount(account) {
  try {
    const identity = {
      charId: Number(account.characterId),
      accountId: Number(account.accountId),
    };
    const current = await questRuntimeService.peekPublicState(identity);
    const initialProjection = await withAvailableCareerTargets(identity, current);
    const detailAdapterId = initialProjection.careerDetail?.adapterId;
    if (!detailAdapterId) return initialProjection;
    const service = registeredJobQuestService(detailAdapterId);
    const { questRuntime, advance } = await service.project(identity);
    const projected = await withAvailableCareerTargets(
      identity,
      questRuntime,
      service.adapter.id,
    );
    if (advance) pendingQuestAdvance.set(projected, service.adapter.id);
    return projected;
  } catch (error) {
    if (/web_quest_runtime|doesn't exist|does not exist/i.test(String(error?.message ?? error))) {
      return { available: false, reason: 'QUEST_RUNTIME_SCHEMA_NOT_INSTALLED' };
    }
    throw error;
  }
}

// G8L-211 Q1: the only write left on a view. When the quest page (explicit
// view=full&interest=QUEST_PAGE) is opened, an authorized closed-test character runs
// the original reconcile once, BEFORE the response is built: the cached projection is
// replaced in place, so the response and every later read carry the saved revision and
// the first quest button is not STALE_REVISION (409). Only the explicit quest-page
// request may call this; entry, lean, other pages and stream connects never do.
// TODO(B): once the admission gate is live, run this inside als.exit and after the
// weight is returned, or it creates a gatedWrite inside the gate (design 3.2).
// An epoch change swaps the cache entry, so old objects stay unreachable.
const pendingQuestAdvance = new WeakMap();
const questAdvanceInFlight = new Map();
const retryableQuestAdvance = /STALE_REVISION|DB_QUEUE_FULL/;
async function advanceQuestPageRuntime(account, questRuntime) {
  if (!questRuntime) return;
  const identity = {
    charId: Number(account.characterId),
    accountId: Number(account.accountId),
  };
  const key = `${identity.accountId}:${identity.charId}`;
  // A run in flight may be advancing this very object: wait for it, then decide.
  for (let running; (running = questAdvanceInFlight.get(key)); ) await running;
  const adapterId = pendingQuestAdvance.get(questRuntime);
  if (!adapterId) return;
  pendingQuestAdvance.delete(questRuntime);
  const run = (async () => {
    let authorized = false;
    const swapIn = (advanced) => {
      for (const field of Object.keys(questRuntime)) delete questRuntime[field];
      Object.assign(questRuntime, advanced);
    };
    try {
      if (!(await isSecondJobClosedTestAuthorized(account))) return;
      authorized = true;
      const service = registeredJobQuestService(adapterId);
      swapIn(
        await withAvailableCareerTargets(
          identity,
          await service.reconcile(identity),
          service.adapter.id,
        ),
      );
    } catch (error) {
      // Reconcile may have saved (revision moved) before dispatch threw (e.g. 501/503):
      // re-read the stored state read-only so the shown revision matches the DB and the
      // first quest button is not STALE_REVISION. The lease is saved, so no re-dispatch.
      if (authorized) {
        try {
          const service = registeredJobQuestService(adapterId);
          const { questRuntime: stored } = await service.project(identity);
          swapIn(await withAvailableCareerTargets(identity, stored, service.adapter.id));
        } catch (rereadError) {
          console.error('Quest page advance re-read failed:', rereadError);
        }
      }
      // Busy or raced: keep it pending for the next quest page. Anything else is logged only.
      if (retryableQuestAdvance.test(`${error?.code ?? ''} ${error?.message ?? ''}`))
        pendingQuestAdvance.set(questRuntime, adapterId);
      console.error('Quest page advance failed:', error);
    }
  })();
  questAdvanceInFlight.set(key, run);
  try {
    await run;
  } finally {
    if (questAdvanceInFlight.get(key) === run) questAdvanceInFlight.delete(key);
  }
}

async function withAvailableCareerTargets(identity, questRuntime, adapterId) {
    const authority = await readQuestAuthority({
      ...identity,
      questId: questRuntime.questId,
      adapterId,
    });
    const projection = jobQuestAdapters.careerProjection(authority, questRuntime);
    return {
      ...questRuntime,
      ...projection,
    };
}

const ownershipActions = new Set([
  ...Object.keys(AUCTION_ACTIONS),
  'claim_agent',
  'release_agent',
  'start_farm',
  'start_navigation',
  'prepare_farm_switch',
  'configure_supply_policy',
  'resume_paid_farm_switch',
  'world_map_teleport',
  'set_saved_town',
  'equip_item',
  'unequip_item',
  'allocate_stat_point',
  'allocate_skill_point',
  'reset_character_stat',
  'reset_character_skill',
  'use_item',
  'card_insert',
  'talk_to_npc',
    'dialog_next',
    'dialog_select',
    'dialog_input',
  'dialog_close',
  'service_enter',
  'service_shop_buy',
  'service_shop_sell',
  'service_refine_item',
  'service_card_synthesis',
  'service_job_change',
  'service_storage_deposit',
  'service_storage_withdraw',
  'service_save_point',
  'service_transport',
  'start_quest',
  'start_quest_sequence',
  'run_server_command',
  'cancel_task',
  'stop',
  'stop_farm',
  // G8L-71 / G8L-239 / G8L-240 / G8L-241 / G8L-251: server-constructed only; see submitPublicChat.
  ...CHAT_ACTIONS,
  VOICE_ACTION, // G8L-244
]);
const rolloutGatedActions = new Set([
  ...Object.keys(AUCTION_ACTIONS),
  'claim_agent',
  'start_farm',
  'start_navigation',
  'prepare_farm_switch',
  'configure_supply_policy',
  'resume_paid_farm_switch',
  'world_map_teleport',
  'set_saved_town',
  'talk_to_npc',
  'service_enter',
  'service_shop_buy',
  'service_shop_sell',
  'service_refine_item',
  'service_card_synthesis',
  'service_job_change',
  'service_storage_deposit',
  'service_storage_withdraw',
  'service_save_point',
  'service_transport',
  'start_quest',
  'start_quest_sequence',
  'run_server_command',
]);
// CI-824-TW World Tree generated services (ops/ro-stack/world-tree-services). Only OPEN
// services with a READY handler become actions; closed or fee-pending ones stay invalid.
const worldTree = createWorldTreeServer({
  readState: (charId) => readAgentStateRow(charId),
  readLive: (charId) => readPersistentAgentLiveStatusRow(charId),
  readModel: (charId) => readServerAgentReadModel(charId),
  maxAgeMs: () => LIVE_STATUS_MAX_AGE_MS,
  HttpError,
});
for (const action of worldTree.actions) { ownershipActions.add(action); rolloutGatedActions.add(action); }
for (const action of [...GACHA_ACTIONS, ...EMOTION_ACTIONS]) ownershipActions.add(action); // G8L-239: social_emotion via submitEmotion.
// G8L-211 W2-A: Web-side command result push until Native sends command frames (指令結果推送合約 v0.4 §7). A result
// wake reads only the in-flight ids of a watched character (never on a timer); works for PA_RESULT_V1 and V2.
// G8L-211 P-ASYNC-Q: one rollout gate for the whole server (policy <= 1 read / 5 s, allowed pairs kept in memory).
const rolloutGate = createRolloutGate({ sql });
const commandResultPush = createCommandResultPush({ sql, broker: stateSseBroker,
  // The admission read only needs a hint flag for the length of one SELECT, never a wait: hand over `listen` alone (not the receiver, whose
  // subscribe().wait is a Native wait) behind an exact internal permit, so the runtime tripwire on listen stays armed for everything else.
  resultWake: { listen: (callback) => withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::commandResultPush::call:persistentAgentResultWake.listen", "", "commandResultWake.listen", () => persistentAgentResultWake.listen(callback)) },
  conflictError: () => new HttpError(409, 'idempotency_conflict', 0, 'idempotency_conflict'),
  receiptActions: [...STATIC_RECEIPT_ACTIONS, ...worldTree.actions],
  // W2 fix16/fix20: a start_farm that reached a terminal result is no longer "accepted but not yet effective": manual travel's
  // "previous trip" and 停止掛機's snapshot (startSnapshot / settledBefore) both read this.
  onSettled: (row) => { if (row.action === 'start_farm') farmOperations.settleActivation(row.charId, row.commandId); } });
persistentAgentResultWake.listen((hint) => void commandResultPush.wake(hint));
const commandIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const questSequenceStepTypes = new Set([
  'GO_NPC', 'TALK_NPC', 'DIALOG_NEXT', 'DIALOG_MENU_SELECT',
  'ACCEPT_QUEST', 'WAIT_QUEST_STATE', 'GO_MAP', 'USE_ITEM', 'KILL_MONSTER',
  'COLLECT_ITEM', 'RETURN_NPC', 'COMPLETE_QUEST', 'CONFIRM_REWARD', 'FARM_UNTIL',
  // Native Quest Engine CP1-1/CP1-2 control flow + generic skill allocation.
  // Web is validator/dispatcher only; the native PA is the sole executor.
  // Restores the lost last-good `sendAddSkillPoint` semantics on top of the
  // existing native allocate_skill_point capability (skill-agnostic; NV_BASIC
  // is content, not code).
  'CONDITION', 'BRANCH', 'REPEAT_UNTIL', 'ALLOCATE_SKILL',
]);
const questSequenceStates = new Set(['ABSENT', 'ACTIVE', 'COMPLETE', 'HUNTING_COMPLETE']);
// Mirrors native persistent_agent_quest_condition.inc readers/operators.
const questConditionReaders = new Set([
  'job_level', 'base_level', 'skill_level', 'skill_point',
  'hp_percent', 'item_amount', 'quest_state',
]);
const questConditionOperators = new Set(['eq', 'ne', 'lt', 'lte', 'gt', 'gte']);
// Mirrors native CP1-0/CP1-2 bounds
// (persistent_agent_quest_sequence_step_parser.inc).
const MAX_QUEST_SEQUENCE_NESTING_DEPTH = 4;
const MAX_QUEST_NESTED_STEPS = 128;
const MAX_QUEST_REPEAT_ITERATIONS = 1000;
const MAX_QUEST_REPEAT_DEADLINE_MS = 3600000;
const MAX_QUEST_ALLOCATE_SKILL_LEVEL = 10;
const rAthenaNpcNamePattern = /^[\p{L}\p{N}_# ]{1,31}$/u;
// rAthena map names may contain '-' (new_1-3) and '@' (instance maps); the
// native executor resolves maps via map_mapname2mapid, so the Web validator
// must not reject a legitimate map before dispatch.
const sequenceMapPattern = /^[a-z0-9_@-]{1,31}$/;

// Native CP1-1 CONDITION schema: { read, op, value, skillId?/itemId?/questId? }.
function normalizeQuestCondition(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new HttpError(422, 'invalid_transition');
  const read = String(input.read ?? '');
  const op = String(input.op ?? '');
  const value = Number(input.value);
  if (!questConditionReaders.has(read) || !questConditionOperators.has(op) ||
      !Number.isSafeInteger(value))
    throw new HttpError(422, 'invalid_transition');
  const condition = { type: 'CONDITION', read, op, value };
  if (read === 'skill_level') {
    const skillId = Number(input.skillId);
    if (!Number.isSafeInteger(skillId) || skillId <= 0 || skillId > 65535)
      throw new HttpError(422, 'invalid_transition');
    condition.skillId = skillId;
  } else if (read === 'item_amount') {
    const itemId = Number(input.itemId);
    if (!Number.isSafeInteger(itemId) || itemId <= 0 || itemId > 4294967295)
      throw new HttpError(422, 'invalid_transition');
    condition.itemId = itemId;
  } else if (read === 'quest_state') {
    const questId = Number(input.questId);
    if (!Number.isSafeInteger(questId) || questId <= 0)
      throw new HttpError(422, 'invalid_transition');
    condition.questId = questId;
  }
  return condition;
}

function normalizeQuestSequenceStep(input, depth = 0) {
  if (!Number.isSafeInteger(depth) || depth < 0 || depth > MAX_QUEST_SEQUENCE_NESTING_DEPTH)
    throw new HttpError(422, 'invalid_transition');
  const type = String(input?.type ?? '');
  if (!questSequenceStepTypes.has(type))
    throw new HttpError(422, 'invalid_transition');
  const step = { type };
  const npcTypes = new Set(['GO_NPC', 'TALK_NPC', 'RETURN_NPC']);
  if (npcTypes.has(type)) {
    const npcName = String(input.npcName ?? '');
    const map = String(input.map ?? '');
    if (!rAthenaNpcNamePattern.test(npcName) || !/^[a-z0-9_@-]{1,31}$/.test(map))
      throw new HttpError(422, 'invalid_transition');
    step.npcName = npcName;
    step.map = map;
  }
  if (type === 'DIALOG_NEXT' || type === 'DIALOG_MENU_SELECT') {
    const expectedDialogState = String(input.expectedDialogState ?? '');
    if (!/^[A-Z_]{1,32}$/.test(expectedDialogState))
      throw new HttpError(422, 'invalid_transition');
    step.expectedDialogState = expectedDialogState;
  }
  if (type === 'DIALOG_MENU_SELECT') {
    const index = Number(input.index);
    if (!Number.isSafeInteger(index) || index < 1 || index > 254)
      throw new HttpError(422, 'invalid_transition');
    step.index = index;
  }
  if (['ACCEPT_QUEST', 'WAIT_QUEST_STATE', 'COMPLETE_QUEST'].includes(type)) {
    const questId = Number(input.questId);
    const expectedState = String(input.expectedState ?? '');
    if (!Number.isSafeInteger(questId) || questId <= 0 || !questSequenceStates.has(expectedState))
      throw new HttpError(422, 'invalid_transition');
    step.questId = questId;
    step.expectedState = expectedState;
  }
  if (type === 'GO_MAP') {
    const map = String(input.map ?? '');
    const x = Number(input.x ?? 0);
    const y = Number(input.y ?? 0);
    if (!/^[a-z0-9_@-]{1,31}$/.test(map) || !Number.isSafeInteger(x) || x < 0 || x > 32767 ||
        !Number.isSafeInteger(y) || y < 0 || y > 32767)
      throw new HttpError(422, 'invalid_transition');
    Object.assign(step, { map, x, y });
  }
  if (['GO_NPC', 'GO_MAP', 'RETURN_NPC'].includes(type)) {
    const destinationType = String(input.destinationType ?? '');
    const expectedArrivalCondition = String(input.expectedArrivalCondition ?? '');
    const npcDestination = type !== 'GO_MAP';
    if ((npcDestination && (destinationType !== 'NPC' || expectedArrivalCondition !== 'NPC_INTERACTION_RANGE')) ||
        (!npcDestination && (destinationType !== 'MAP_POSITION' || expectedArrivalCondition !== 'MAP_POSITION')) ||
        !Array.isArray(input.route) || input.route.length < 1 || input.route.length > 16)
      throw new HttpError(422, 'invalid_transition');
    const route = input.route.map((entry) => {
      const map = String(entry?.map ?? '');
      const x = Number(entry?.x);
      const y = Number(entry?.y);
      const portalTo = String(entry?.portalTo ?? '');
      if (!/^[a-z0-9_@-]{1,31}$/.test(map) || !Number.isSafeInteger(x) || x < 0 || x > 32767 ||
          !Number.isSafeInteger(y) || y < 0 || y > 32767 ||
          (portalTo && !/^[a-z0-9_@-]{1,31}$/.test(portalTo)))
        throw new HttpError(422, 'invalid_transition');
      return portalTo ? { map, x, y, portalTo } : { map, x, y };
    });
    const maxRetries = Number(input.retryPolicy?.maxRetries);
    const timeoutMs = Number(input.retryPolicy?.timeoutMs);
    if (!Number.isSafeInteger(maxRetries) || maxRetries < 0 || maxRetries > 10 ||
        !Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000)
      throw new HttpError(422, 'invalid_transition');
    Object.assign(step, {
      destinationType,
      route,
      retryPolicy: { maxRetries, timeoutMs },
      expectedArrivalCondition,
    });
  }
  if (type === 'FARM_UNTIL') {
    const map = String(input.map ?? '');
    if (!sequenceMapPattern.test(map)) throw new HttpError(422, 'invalid_transition');
    step.map = map;
    step.condition = normalizeQuestCondition(input.condition);
  }
  if (type === 'KILL_MONSTER') {
    const map = String(input.map ?? '');
    const questId = Number(input.questId);
    const mobId = Number(input.mobId);
    const count = Number(input.count);
    if (!/^[a-z0-9_@-]{1,31}$/.test(map) || !Number.isSafeInteger(questId) || questId <= 0 ||
        !Number.isSafeInteger(mobId) || mobId <= 0 || !Number.isSafeInteger(count) || count < 1 || count > 1000)
      throw new HttpError(422, 'invalid_transition');
    Object.assign(step, { map, questId, mobId, count });
    const hasLeash =
      input.leashX !== undefined ||
      input.leashY !== undefined ||
      input.leashRange !== undefined;
    if (hasLeash) {
      const leashX = Number(input.leashX);
      const leashY = Number(input.leashY);
      const leashRange = Number(input.leashRange);
      if (
        !Number.isSafeInteger(leashX) || leashX < 0 || leashX > 32767 ||
        !Number.isSafeInteger(leashY) || leashY < 0 || leashY > 32767 ||
        !Number.isSafeInteger(leashRange) || leashRange < 1 || leashRange > 200
      )
        throw new HttpError(422, 'invalid_transition');
      Object.assign(step, { leashX, leashY, leashRange });
    }
  }
  if (type === 'USE_ITEM') {
    const itemId = Number(input.itemId);
    if (!Number.isSafeInteger(itemId) || itemId <= 0 || itemId > 4294967295)
      throw new HttpError(422, 'invalid_transition');
    step.itemId = itemId;
  }
  if (type === 'COLLECT_ITEM') {
    const itemId = Number(input.itemId);
    const count = Number(input.count);
    if (!Number.isSafeInteger(itemId) || itemId <= 0 || itemId > 4294967295 ||
        !Number.isSafeInteger(count) || count < 1 || count > 30000)
      throw new HttpError(422, 'invalid_transition');
    Object.assign(step, { itemId, count });
  }
  if (type === 'ALLOCATE_SKILL') {
    // Generic: the executor reads the authoritative current level, confirms a
    // real skill point, dispatches native allocate_skill_point, waits for the
    // server-confirmed read-model change, and repeats until targetLevel or a
    // blocked condition. No DB skill mutation is permitted.
    const skillId = Number(input.skillId);
    const targetLevel = Number(input.targetLevel);
    if (!Number.isSafeInteger(skillId) || skillId <= 0 || skillId > 65535 ||
        !Number.isSafeInteger(targetLevel) || targetLevel < 1 ||
        targetLevel > MAX_QUEST_ALLOCATE_SKILL_LEVEL)
      throw new HttpError(422, 'invalid_transition');
    Object.assign(step, { skillId, targetLevel });
  }
  if (type === 'CONFIRM_REWARD') {
    if (!Array.isArray(input.expectedRewards) || input.expectedRewards.length < 1 || input.expectedRewards.length > 16)
      throw new HttpError(422, 'invalid_transition');
    step.expectedRewards = input.expectedRewards.map((reward) => {
      const itemId = Number(reward?.itemId);
      const count = Number(reward?.count);
      if (!Number.isSafeInteger(itemId) || itemId <= 0 || itemId > 4294967295 ||
          !Number.isSafeInteger(count) || count < 1 || count > 30000)
        throw new HttpError(422, 'invalid_transition');
      return { itemId, count };
    });
    for (const field of ['minimumBaseExpDelta', 'minimumJobExpDelta', 'minimumZenyDelta']) {
      const value = Number(input[field] ?? 0);
      if (!Number.isSafeInteger(value) || value < 0)
        throw new HttpError(422, 'invalid_transition');
      step[field] = value;
    }
  }
  if (input.expectedDestinationMap !== undefined) {
    const expectedDestinationMap = String(input.expectedDestinationMap);
    if (!sequenceMapPattern.test(expectedDestinationMap))
      throw new HttpError(422, 'invalid_transition');
    step.expectedDestinationMap = expectedDestinationMap;
  }
  // Native CP1-1 CONDITION: read authoritative PA/native state only.
  if (type === 'CONDITION') return normalizeQuestCondition(input);
  // Native CP1-2 BRANCH: nested children recurse through the SAME vocabulary.
  if (type === 'BRANCH') {
    if (!Array.isArray(input.thenSteps) || !Array.isArray(input.elseSteps) ||
        input.thenSteps.length > MAX_QUEST_NESTED_STEPS ||
        input.elseSteps.length > MAX_QUEST_NESTED_STEPS)
      throw new HttpError(422, 'invalid_transition');
    step.condition = normalizeQuestCondition(input.condition);
    step.thenSteps = input.thenSteps.map((child) =>
      normalizeQuestSequenceStep(child, depth + 1));
    step.elseSteps = input.elseSteps.map((child) =>
      normalizeQuestSequenceStep(child, depth + 1));
    return step;
  }
  // Native CP1-2 REPEAT_UNTIL: bounded iterations + optional deadline; the
  // native executor waits for authoritative state change between passes.
  if (type === 'REPEAT_UNTIL') {
    const maxIterations = Number(input.maxIterations);
    if (!Number.isSafeInteger(maxIterations) || maxIterations < 1 ||
        maxIterations > MAX_QUEST_REPEAT_ITERATIONS)
      throw new HttpError(422, 'invalid_transition');
    if (!Array.isArray(input.bodySteps) || input.bodySteps.length < 1 ||
        input.bodySteps.length > MAX_QUEST_NESTED_STEPS)
      throw new HttpError(422, 'invalid_transition');
    step.condition = normalizeQuestCondition(input.condition);
    step.bodySteps = input.bodySteps.map((child) =>
      normalizeQuestSequenceStep(child, depth + 1));
    step.maxIterations = maxIterations;
    if (input.deadlineMs !== undefined) {
      const deadlineMs = Number(input.deadlineMs);
      if (!Number.isSafeInteger(deadlineMs) || deadlineMs < 0 ||
          deadlineMs > MAX_QUEST_REPEAT_DEADLINE_MS)
        throw new HttpError(422, 'invalid_transition');
      step.deadlineMs = deadlineMs;
    }
    return step;
  }
  return step;
}

function noviceOnboardingPayload() {
  const env = noviceOnboardingAllowlist?.env;
  if (
    noviceOnboardingSequence?.schema !== 'ro-quest-sequence/v1' ||
    noviceOnboardingSequence.sequenceId !== 'novice_onboarding' ||
    Number(noviceOnboardingSequence.taskId) !== 7100001 ||
    noviceOnboardingSequence.enabled !== true ||
    noviceOnboardingSequence.engineStatus !== 'READY' ||
    !env ||
    !Array.isArray(env.PERSISTENT_AGENT_QUEST_TASKS) ||
    !env.PERSISTENT_AGENT_QUEST_TASKS.includes(7100001) ||
    !Array.isArray(env.PERSISTENT_AGENT_QUEST_SEQUENCES) ||
    !env.PERSISTENT_AGENT_QUEST_SEQUENCES.includes('novice_onboarding')
  )
    throw new HttpError(409, 'novice_sequence_unavailable');

  const steps = noviceOnboardingSequence.steps.map((input) =>
    normalizeQuestSequenceStep(input, 0),
  );
  const npcAllowlist = new Set(env.PERSISTENT_AGENT_NPCS ?? []);
  const npcMapAllowlist = new Set(env.PERSISTENT_AGENT_NPC_MAPS ?? []);
  const navigationMapAllowlist = new Set(env.PERSISTENT_AGENT_NAVIGATION_MAPS ?? []);
  const farmMapAllowlist = new Set(env.PERSISTENT_AGENT_FARM_MAPS ?? []);
  const questAllowlist = new Set(env.PERSISTENT_AGENT_QUEST_IDS ?? []);
  for (const step of steps) {
    if (step.npcName && !npcAllowlist.has(step.npcName))
      throw new HttpError(409, 'novice_sequence_not_allowlisted');
    if (step.type === 'FARM_UNTIL') {
      if (!farmMapAllowlist.has(step.map))
        throw new HttpError(409, 'novice_sequence_not_allowlisted');
    } else if (step.map && !npcMapAllowlist.has(step.map) &&
      !navigationMapAllowlist.has(step.map)) {
      throw new HttpError(409, 'novice_sequence_not_allowlisted');
    }
    if (step.questId && !questAllowlist.has(step.questId))
      throw new HttpError(409, 'novice_sequence_not_allowlisted');
    if (step.expectedDestinationMap &&
      !npcMapAllowlist.has(step.expectedDestinationMap) &&
      !navigationMapAllowlist.has(step.expectedDestinationMap))
      throw new HttpError(409, 'novice_sequence_not_allowlisted');
  }
  return {
    taskId: 7100001,
    sequenceId: 'novice_onboarding',
    steps,
  };
}

function parseOwnershipCommandRow(output) {
  if (!output) return null;
  const row = output.split('\t');
  return {
    commandId: row[0],
    charId: Number(row[1]),
    action: row[2],
    expectedRevision: Number(row[3]),
    status: row[4],
    reasonCode: row[5] || null,
    resultingRevision: row[6] ? Number(row[6]) : null,
    acceptedAt: row[7] || null,
    confirmedAt: row[8] || null,
  };
}

async function getOwnershipStatus(account, charId) {
  if (Number(account.characterId) !== charId)
    throw new HttpError(403, 'ownership_conflict');
  const output = await sql(
    `SELECT char_id,account_id,control_owner,ownership_state,agent_enabled,agent_mode,revision,COALESCE(last_command_id,''),COALESCE(last_error_code,''),updated_at,COALESCE(task_type,''),COALESCE(task_phase,''),COALESCE(target_map,''),COALESCE(target_rules,'') FROM persistent_agent_state WHERE char_id=${charId} AND account_id=${Number(account.accountId)} LIMIT 1;`,
  );
  if (!output) throw new HttpError(404, 'ownership_not_found');
  const row = output.split('\t');
  return {
    charId: Number(row[0]),
    accountId: Number(row[1]),
    owner: row[2],
    ownershipState: row[3],
    agentEnabled: row[4] === '1',
    agentMode: row[5],
    revision: Number(row[6]),
    lastCommandId: row[7] || null,
    lastErrorCode: row[8] || null,
    updatedAt: row[9],
    taskType: row[10] || null,
    taskPhase: row[11] || null,
    targetMap: row[12] || null,
    targetRules: row[13] ? JSON.parse(row[13]) : null,
  };
}

async function getOwnershipStatusOrNull(account, charId) {
  try {
    return await getOwnershipStatus(account, charId);
  } catch (error) {
    if (error instanceof HttpError && error.statusCode === 404) return null;
    // Fail-safe: a missing/unavailable SERVER_AGENT state source must never
    // take down the rest of the character page (OpenKore path stays usable).
    if (agentStateSchemaUnavailable(error)) return null;
    throw error;
  }
}

// --- Web <-> SERVER_AGENT canary adapter (read-only) -----------------------
// The browser must render the authoritative controller of a character instead
// of inferring it from page mode. These helpers only read the existing agent
// ownership row and the existing rollout allowlist gate; they never mutate
// ownership. A failure of the agent state source is surfaced as an explicit
// unavailable status so one canary can never break the rest of the dashboard.

function parseAgentStateRow(output) {
  if (!output) return null;
  const row = output.split('\t');
  return {
    charId: Number(row[0]),
    accountId: Number(row[1]),
    agentEnabled: row[2] === '1',
    controlOwner: row[3],
    ownershipState: row[4],
    agentMode: row[5],
    revision: Number(row[6]),
    runtimeState: row[7] || 'INACTIVE',
    taskType: row[8] || null,
    taskPhase: row[9] || null,
    targetMap: row[10] || null,
    targetRules: row[11] || null,
    lastCommandId: row[12] || null,
    lastErrorCode: row[13] || null,
  };
}

async function readAgentStateRow(charId) {
  const output = await sql(
    `SELECT char_id,account_id,agent_enabled,control_owner,ownership_state,agent_mode,revision,COALESCE(runtime_state,'INACTIVE'),COALESCE(task_type,''),COALESCE(task_phase,''),COALESCE(target_map,''),COALESCE(target_rules,''),COALESCE(last_command_id,''),COALESCE(last_error_code,'') FROM persistent_agent_state WHERE char_id=${Number(charId)} LIMIT 1;`,
  );
  return parseAgentStateRow(output);
}

function agentStateSchemaUnavailable(error) {
  return /persistent_agent_state.*(?:doesn't exist|does not exist)|Unknown table/i.test(
    String(error?.message ?? error),
  );
}

// --- SERVER_AGENT live-status READ MODEL (observation only) ----------------
// The map-server Persistent Agent exports authoritative live rAthena state into
// `persistent_agent_live_status`. The Dashboard only reads it. A missing row,
// a non-resident character or an old `updated_at` is surfaced as an explicit
// unavailable/stale status and the page keeps the save-driven values instead of
// pretending they are live.
function persistentAgentLiveStatusSchemaUnavailable(error) {
  return /persistent_agent_live_status.*(?:doesn't exist|does not exist)|Unknown table/i.test(
    String(error?.message ?? error),
  );
}

function parsePersistentAgentLiveStatusRow(output) {
  if (!output) return null;
  const row = output.split('\t');
  return {
    charId: Number(row[0]),
    accountId: Number(row[1]),
    revision: Number(row[2]),
    resident: row[3] === '1',
    hp: Number(row[4]),
    maxHp: Number(row[5]),
    sp: Number(row[6]),
    maxSp: Number(row[7]),
    zeny: Number(row[8]),
    map: row[9] || null,
    x: Number(row[10]),
    y: Number(row[11]),
    runtimePhase: row[12] || 'IDLE',
    supplyItemId: Number(row[13]),
    supplyItemAmount: Number(row[14]),
    controlOwner: row[15] || null,
    ownershipState: row[16] || null,
    runtimeState: row[17] || null,
    agentMode: row[18] || null,
    updatedAt: row[19] || null,
    ageMs: Number(row[20]),
    weight: Number(row[21]),
    maxWeight: Number(row[22]),
    targetRules: row[23] || null,
  };
}

async function readPersistentAgentLiveStatusRow(charId) {
  try {
    const output = await sql(
      `SELECT char_id,account_id,revision,resident,hp,max_hp,sp,max_sp,zeny,COALESCE(map,''),x,y,COALESCE(runtime_phase,'IDLE'),supply_item_id,supply_item_amount,COALESCE(control_owner,''),COALESCE(ownership_state,''),COALESCE(runtime_state,''),COALESCE(agent_mode,''),updated_at,ROUND(TIMESTAMPDIFF(MICROSECOND,updated_at,CURRENT_TIMESTAMP(3))/1000),weight,max_weight,(SELECT s.target_rules FROM persistent_agent_state s WHERE s.char_id=persistent_agent_live_status.char_id AND s.account_id=persistent_agent_live_status.account_id AND s.revision=persistent_agent_live_status.revision LIMIT 1) FROM persistent_agent_live_status WHERE char_id=${Number(charId)} LIMIT 1;`,
    );
    return parsePersistentAgentLiveStatusRow(output);
  } catch (error) {
    // Fail-soft: a missing read model must never break the character page.
    if (persistentAgentLiveStatusSchemaUnavailable(error)) return null;
    throw error;
  }
}

// The live view of one row already read. W2 fix23 (review22 M-1): the manual teleport takes its position from the row whose revision it
// compared with the state row, not from the earlier parallel read in readCharacterControllerStatus.
function liveStatusViewOf(charId, row) {
  const view = createLiveStatusView(row, {
    maxAgeMs: LIVE_STATUS_MAX_AGE_MS,
  });
  return withDashboardSupplyPhase(view, pendingRelocations.get(Number(charId))?.stage);
}
async function readPersistentAgentLiveStatusView(charId) {
  return liveStatusViewOf(charId, await readPersistentAgentLiveStatusRow(charId));
}
// M1 map-switch admission reads a native decision from the same authoritative
// live-status exporter. The native stop_farm and teleport commands recheck it;
// this read only prevents an avoidable stop when service is already required.
const supplyPreflightWarningChars = new Set();
async function readFarmMapSupplyPreflight(account, controller) {
  const charId = Number(account.characterId);
  let snapshot = null;
  try {
    const output = await sql(
      `SELECT char_id,account_id,revision,resident,COALESCE(map,''),ROUND(TIMESTAMPDIFF(MICROSECOND,updated_at,CURRENT_TIMESTAMP(3))/1000),inventory_slots,inventory_max_slots,weight,max_weight,supply_required,COALESCE(supply_reason,'') FROM persistent_agent_live_status WHERE char_id=${charId} AND account_id=${Number(account.accountId)} LIMIT 1;`,
    );
    if (output) {
      const row = output.split('\t');
      const integer = (value) => /^\d+$/.test(String(value ?? '')) ? Number(value) : null;
      snapshot = {
        charId: integer(row[0]), accountId: integer(row[1]), revision: integer(row[2]),
        resident: row[3] === '1', map: row[4], ageMs: integer(row[5]),
        inventorySlots: integer(row[6]), inventoryMaxSlots: integer(row[7]),
        weight: integer(row[8]), maxWeight: integer(row[9]),
        supplyRequired: row[10] === '1' ? true : row[10] === '0' ? false : null,
        supplyReason: row[11] || null,
      };
    }
  } catch (error) {
    // Older schema and read failures are both an unavailable preflight. They
    // cannot authorize a destructive map switch.
    if (!supplyPreflightWarningChars.has(charId)) {
      supplyPreflightWarningChars.add(charId);
      console.warn(`FARM_MAP_SUPPLY_PREFLIGHT_UNAVAILABLE char=${charId}: ${error?.message ?? error}`);
    }
  }
  return farmMapSupplyPreflight(snapshot, { accountId: Number(account.accountId),
    charId, revision: Number(controller.revision),
    currentMap: controller.liveStatus?.map ?? null,
    maxAgeMs: LIVE_STATUS_MAX_AGE_MS });
}

async function loadNativeSupplyPolicy(account) {
  try {
    const { config } = await loadCanonicalConfig({ instancesRoot,
      accountId: Number(account.accountId), characterId: Number(account.characterId),
      persistMigration: true });
    return nativeSupplyPolicy(config);
  } catch (error) {
    console.warn(`SUPPLY_POLICY_UNAVAILABLE char=${Number(account.characterId)}: ${error?.message ?? error}`);
    throw new HttpError(503, 'SUPPLY_POLICY_UNAVAILABLE');
  }
}

async function buildCanonicalFarmRules(account, base) {
  const charId = Number(account.characterId);
  const { config } = await loadCanonicalConfig({ instancesRoot,
    accountId: Number(account.accountId), characterId: charId,
    persistMigration: false });
  const requested = { ...base };
  if (requested.skillEnabled === undefined)
    requested.skillEnabled = ['SKILL_CAST', 'HYBRID_DAMAGE'].includes(config.combat.profile);
  const executionProfile = resolveFarmExecutionProfile(config, requested);
  if (!executionProfile.ok)
    throw new HttpError(409, executionProfile.reason);
  const farmRules = { ...requested, ...executionProfile.payload };
  if (farmRules.skillEnabled &&
      (!Number.isSafeInteger(farmRules.skillId) || farmRules.skillId <= 0))
    throw new HttpError(422, 'invalid_transition');
  if (nativeSupplyPolicyCommandEnabled) {
    try { farmRules.supplyPolicy = nativeSupplyPolicy(config); }
    catch { throw new HttpError(503, 'SUPPLY_POLICY_UNAVAILABLE'); }
  }
  // Normal supply always uses World Tree, including the legacy low-item path.
  const services = await nativeSupplyServicePlan(account);
  Object.assign(farmRules, services);
  farmRules.supplyServiceRoute = services.shopServiceRoute;
  farmRules.supplyNpcName = services.shopNpcName;
  // Death maintenance uses the same authoritative Hub services as normal supply.
  farmRules.deathSupplyServicePlan = await nativeDeathSupplyServicePlan(account);
  return farmRules;
}

async function nativeSupplyServicePlan(account) {
  // Canonical World Tree merchant/kafra metadata: NPC cells 14,20 / 19,24.
  // Native owns arrival at g8l_hub,19,16; these are the in-map approach legs.
  const graph = new Map();
  const storageServiceRoute = buildTerminalRoute(graph, 'g8l_hub', 'g8l_hub', 19, 23);
  const shopServiceRoute = buildTerminalRoute(graph, 'g8l_hub', 'g8l_hub', 14, 19);
  return { storageNpcName: '#G8L_HubStorage', shopNpcName: 'G8L_HubMerchant',
    storageMenuIndex: 1, storageServiceRoute, shopServiceRoute };
}

async function nativeDeathSupplyServicePlan(account) {
  const services = await nativeSupplyServicePlan(account);
  return { ...services, supplyServiceRoute: services.shopServiceRoute,
    supplyNpcName: services.shopNpcName };
}

// True when the character is owned by the native SERVER_AGENT controller. Used
// by the combat terminal to pick the native Event Ledger source instead of the
// OpenKore worker text log. Tolerates a missing read model and never throws.
function characterIsServerAgentControlled(account) {
  const f = stateSseBroker.relay?.mirror(Number(account?.characterId))?.f;
  return Boolean(f && f.owner === SERVER_AGENT_OWNER && f.own === SERVER_AGENT_OWNER);
}

// Native SERVER_AGENT combat terminal source. A SERVER_AGENT-owned character
// has no OpenKore worker text log, so the last-good text-log projection is
// always empty for it. The combat terminal is fed from the authoritative
// independent Native combat observation outlet. Read-only, bounded, and only
// used when the character is owned by SERVER_AGENT.
function persistentLifeEventSchemaUnavailable(error) {
  return /persistent_life_event.*(?:doesn't exist|does not exist)|Unknown table/i.test(
    String(error?.message ?? error),
  );
}

function nativeCombatEventLineForRow(event) {
  let mobName = '';
  let itemName = '';
  if (event.eventType.startsWith('MONSTER_')) {
    const mobId = Number(event.facts.mobId);
    if (Number.isSafeInteger(mobId) && mobId > 0)
      mobName = resolveMonsterDisplayName({ mobId }) ?? '';
  } else if (event.eventType === 'LOOT_ACQUIRED') {
    const itemId = Number(event.facts.itemId);
    if (Number.isSafeInteger(itemId) && itemId > 0)
      itemName = localizedItemName(itemId) ?? '';
  }
  return nativeLifeEventLine({ ...event, mobName, itemName });
}

async function readNativeCombatLog(
  account,
  requestedCursor,
  limit = logProjectionInitialLines,
) {
  const cursor = decodePlayerCombatCursor(requestedCursor);
  try {
    const result = await readPlayerCombatEvents(
      sql, account, cursor, limit, nativeCombatEventLineForRow,
    );
    return { ...result, cursor: encodePlayerCombatCursor(result.cursor) };
  } catch (error) {
    if (/persistent_agent_combat_event.*(?:doesn't exist|does not exist)|Unknown table.*persistent_agent_combat_event/i.test(String(error?.message ?? error)))
      return { available: false, events: [], lines: [], cursor: encodePlayerCombatCursor(cursor ?? '0'), reset: cursor === null, reason: 'COMBAT_OUTLET_UNAVAILABLE' };
    throw error;
  }
}

// Farm Statistics PA projection source (Farm Stats PA Migration). A
// SERVER_AGENT-owned character has no OpenKore worker text log, so the legacy
// logProjectionSummary() is always empty for it. This reads the authoritative
// farm session (FARM_SESSION_STARTED / FARM_SESSION_STOPPED, boundary =
// start_farm -> stop_farm), the authoritative Event Ledger aggregates and the
// persisted EXP baseline. It never parses a text log, never starts OpenKore and
// creates no second statistics engine.
const farmStatsLootItemName = (itemId) => {
  const name = localizedItemName(Number(itemId));
  return name || `Item #${Number(itemId) || 0}`;
};

async function readNativeFarmStats(characterId) {
  const charId = Number(characterId);
  if (!Number.isSafeInteger(charId) || charId <= 0) return { available: false };
  let startRow;
  let stopRow;
  let killsRaw;
  let deathsRaw;
  let lootRaw;
  try {
    startRow = await sql(
      `SELECT e.event_id,ROUND(UNIX_TIMESTAMP(e.occurred_at)*1000),e.facts,s.status,` +
        `ROUND(UNIX_TIMESTAMP(s.ended_at)*1000),e.session_id FROM persistent_life_event e ` +
        `JOIN persistent_life_session s ON s.session_id=e.session_id ` +
        `WHERE e.char_id=${charId} AND e.event_type='FARM_SESSION_STARTED' ` +
        `ORDER BY e.event_id DESC LIMIT 1;`,
    );
    const start = (startRow ? startRow.split(/\r?\n/) : []).filter(Boolean)[0];
    if (!start) return { available: false };
    const startColumns = start.split('\t');
    const startId = Number(startColumns[0]);
    if (!Number.isSafeInteger(startId) || startId <= 0) return { available: false };
    const startedAt = Number(startColumns[1]);
    const startFacts = parseLifeEventFacts(startColumns[2]);
    const sessionStatus = startColumns[3] || '';
    const sessionEndedAt =
      startColumns[4] && startColumns[4] !== 'NULL' ? Number(startColumns[4]) : null;
    stopRow = await sql(
      `SELECT event_id,ROUND(UNIX_TIMESTAMP(occurred_at)*1000),facts FROM persistent_life_event ` +
        `WHERE char_id=${charId} AND event_type='FARM_SESSION_STOPPED' AND event_id > ${startId} ` +
        `ORDER BY event_id ASC LIMIT 1;`,
    );
    const stop = (stopRow ? stopRow.split(/\r?\n/) : []).filter(Boolean)[0];
    let stopId = 0;
    let stopMs = null;
    let stopFacts = {};
    if (stop) {
      const stopColumns = stop.split('\t');
      stopId = Number(stopColumns[0]) || 0;
      stopMs = stopColumns[1] && stopColumns[1] !== 'NULL' ? Number(stopColumns[1]) : null;
      stopFacts = parseLifeEventFacts(stopColumns[2]);
    }
    const upperBound = stopId ? ` AND event_id <= ${stopId}` : '';
    killsRaw = await sql(
      `SELECT COUNT(*) FROM persistent_life_event WHERE char_id=${charId} ` +
        `AND event_type='MONSTER_KILL' AND event_id >= ${startId}${upperBound};`,
    );
    deathsRaw = await sql(
      `SELECT COUNT(*) FROM persistent_life_event WHERE char_id=${charId} ` +
        `AND event_type='PLAYER_DEATH' AND event_id >= ${startId}${upperBound};`,
    );
    lootRaw = await sql(
      `SELECT CAST(JSON_EXTRACT(facts,'$.itemId') AS UNSIGNED),` +
        `SUM(CAST(JSON_EXTRACT(facts,'$.amount') AS UNSIGNED)) FROM persistent_life_event ` +
        `WHERE char_id=${charId} AND event_type='LOOT_ACQUIRED' ` +
        `AND event_id >= ${startId}${upperBound} GROUP BY 1;`,
    );
    const active = sessionStatus === 'ACTIVE' && !stopId;
    const endedAt = stopMs ?? (sessionStatus === 'ACTIVE' ? null : sessionEndedAt);
    const items = (lootRaw ? lootRaw.split(/\r?\n/) : [])
      .filter(Boolean)
      .map((line) => {
        const columns = line.split('\t');
        return {
          name: farmStatsLootItemName(columns[0]),
          amount: Number(columns[1]) || 0,
        };
      })
      .filter((item) => item.amount > 0)
      .sort((left, right) => right.amount - left.amount);
    return {
      available: true,
      active,
      sessionId: startColumns[5] || null,
      sessionStatus,
      startId,
      stopId: stopId || null,
      startedAt: Number.isFinite(startedAt) ? startedAt : null,
      endedAt: Number.isFinite(endedAt) ? endedAt : null,
      baseExp: Number(startFacts.baseExp ?? 0),
      jobExp: Number(startFacts.jobExp ?? 0),
      endBaseExp: Number.isFinite(Number(stopFacts.baseExp)) ? Number(stopFacts.baseExp) : null,
      endJobExp: Number.isFinite(Number(stopFacts.jobExp)) ? Number(stopFacts.jobExp) : null,
      kills: Math.max(0, Number(String(killsRaw).trim()) || 0),
      deaths: Math.max(0, Number(String(deathsRaw).trim()) || 0),
      items,
    };
  } catch (error) {
    if (persistentLifeEventSchemaUnavailable(error)) return { available: false };
    throw error;
  }
}

// --- SERVER_AGENT authoritative read model (P2F) ---------------------------
// Written by the map-server Persistent Agent from authoritative rAthena state.
// Read-only here. These are the authoritative projections for SERVER_AGENT
// characters: the Web must NOT fall back to OpenKore status.json for them.
function persistentAgentReadModelSchemaUnavailable(error) {
  return /persistent_agent_live_(?:character|inventory|skill|entity|quest).*(?:doesn't exist|does not exist)|Unknown table/i.test(
    String(error?.message ?? error),
  );
}

function parseLiveCharacterRow(output) {
  if (!output) return null;
  const row = output.split('\t');
  const optionalNumber = (value) => value == null || value === '' || value === 'NULL' ? null : Number(value);
  return {
    revision: Number(row[0]),
    inventoryGeneration: Number(row[1]),
    baseLevel: Number(row[2]),
    jobLevel: Number(row[3]),
    classId: Number(row[4]),
    baseExp: Number(row[5]),
    jobExp: Number(row[6]),
    str: Number(row[7]),
    agi: Number(row[8]),
    vit: Number(row[9]),
    int: Number(row[10]),
    dex: Number(row[11]),
    luk: Number(row[12]),
    statusPoint: Number(row[13]),
    skillPoint: Number(row[14]),
    baseExpMax: optionalNumber(row[15]),
    jobExpMax: optionalNumber(row[16]),
    baseLevelMaxed: row[17] === '1',
    jobLevelMaxed: row[18] === '1',
  };
}

function parseLiveInventoryRows(output) {
  if (!output) return [];
  return output.split(/\r?\n/).map((line) => {
    const row = line.split('\t');
    return {
      inventoryIndex: Number(row[0]),
      inventoryGeneration: Number(row[1]),
      itemId: Number(row[2]),
      amount: Number(row[3]),
      equipMask: Number(row[4]),
      identified: row[5] === '1',
      refine: Number(row[6]),
      cardIds: row.slice(7, 11).map(Number),
    };
  });
}

function parseLiveSkillRows(output) {
  if (!output) return [];
  return output.split(/\r?\n/).map((line) => {
    const row = line.split('\t');
    return {
      skillId: Number(row[0]),
      level: Number(row[1]),
      upgradable: row[2] === '1',
      handle: row[3] || '',
    };
  });
}

function parseLiveEntityRows(output) {
  if (!output) return [];
  return output.split(/\r?\n/).map((line) => {
    const row = line.split('\t');
    return {
      kind: row[0] || '',
      entityId: Number(row[1]),
      classId: Number(row[2]),
      x: Number(row[3]),
      y: Number(row[4]),
      hp: Number(row[5]),
      maxHp: Number(row[6]),
      name: row[7] || '',
    };
  });
}

function parseLiveQuestRows(output) {
  if (!output) return [];
  return output.split(/\r?\n/).map((line) => {
    const row = line.split('\t');
    return {
      questId: Number(row[0]),
      state: Number(row[1]),
      mobId: Number(row[2]),
      goal: Number(row[3]),
      count: Number(row[4]),
    };
  });
}

// --- SERVER_AGENT native NPC dialog projection (P2H) ------------------------
// Captured by the map-server from the exact strings the native script VM emits.
// The Web only presents it and returns the chosen index over the generic dialog
// command; it never reconstructs NPC rules, cost or text.
function decodeHexText(value) {
  const hex = String(value ?? '').trim();
  if (!hex) return '';
  return Buffer.from(hex, 'hex').toString('utf8');
}

function splitNativeDialogMenu(options) {
  const text = String(options ?? '');
  if (!text) return [];
  return text
    .split(':')
    .map((part) => part.replace(/\^[0-9A-Fa-f]{6}/g, '').trim())
    .filter((part) => part.length > 0);
}

// Map the authoritative dialog row to the same browser-facing shape the page
// already renders for OpenKore (`npcDialog.active/stage/message/responses`).
// `source` lets the UI route the buttons through the SERVER_AGENT dialog
// command instead of the legacy OpenKore `.cmd` path.
function serverAgentNpcDialog(dialog) {
  if (!dialog) return { active: false, source: 'persistent_agent' };
  const responses = splitNativeDialogMenu(dialog.menuOptions);
  if (!dialog.active)
    return {
      active: false,
      source: 'persistent_agent',
      npcName: dialog.npcName,
      npcMap: dialog.npcMap,
      phase: dialog.phase,
    };
  const stage =
    dialog.waitingForInput && responses.length > 0
      ? 'select'
      : dialog.canNext
        ? 'next'
        : 'close';
  return {
    active: true,
    source: 'persistent_agent',
    npcId: dialog.npcId,
    npcName: dialog.npcName,
    npcMap: dialog.npcMap,
    phase: dialog.phase,
    message: dialog.message,
    responses,
    menuCount: dialog.menuCount,
    canNext: dialog.canNext,
    canClose: dialog.canClose,
    waitingForInput: dialog.waitingForInput,
    stage,
  };
}

async function readServerAgentReadModel(charId, includeItemIdentity = false) {
  try {
    const [characterOut, inventoryOut, skillOut, entityOut, questOut] =
      await Promise.all([
        sql(
          `SELECT revision,inventory_generation,base_level,job_level,class_id,base_exp,job_exp,str,agi,vit,\`int\`,dex,luk,status_point,skill_point,base_exp_next,job_exp_next,base_level_maxed,job_level_maxed FROM persistent_agent_live_character WHERE char_id=${Number(charId)} LIMIT 1;`,
        ).catch((error) => {
          if (!/Unknown column '(?:base_exp_next|job_exp_next|base_level_maxed|job_level_maxed)'/i.test(String(error?.message ?? error))) throw error;
          return sql(`SELECT revision,inventory_generation,base_level,job_level,class_id,base_exp,job_exp,str,agi,vit,\`int\`,dex,luk,status_point,skill_point FROM persistent_agent_live_character WHERE char_id=${Number(charId)} LIMIT 1;`);
        }),
        sql(
          `SELECT inventory_index,inventory_generation,item_id,amount,equip_mask,identified,refine,card0,card1,card2,card3${includeItemIdentity ? ',HEX(identity_json)' : ''} FROM persistent_agent_live_inventory WHERE char_id=${Number(charId)} ORDER BY inventory_index;`,
        ),
        sql(
          `SELECT skill_id,level,upgradable,handle FROM persistent_agent_live_skill WHERE char_id=${Number(charId)} ORDER BY skill_id;`,
        ),
        sql(
          `SELECT entity_kind,entity_id,class_id,x,y,hp,max_hp,name FROM persistent_agent_live_entity WHERE char_id=${Number(charId)} ORDER BY entity_kind,entity_id;`,
        ),
        sql(
          `SELECT quest_id,state,mob_id,goal,count1 FROM persistent_agent_live_quest WHERE char_id=${Number(charId)} ORDER BY quest_id;`,
        ),
      ]);
    return {
      character: parseLiveCharacterRow(characterOut),
      inventory: parseLiveInventoryRows(inventoryOut).map((row, i) => includeItemIdentity
        ? { ...row, itemIdentity: JSON.parse(decodeHexText(inventoryOut.split('\n')[i].split('\t')[11])) }
        : row),
      skills: parseLiveSkillRows(skillOut),
      entities: parseLiveEntityRows(entityOut),
      quests: parseLiveQuestRows(questOut),
    };
  } catch (error) {
    if (persistentAgentReadModelSchemaUnavailable(error)) return null;
    throw error;
  }
}

// Map the authoritative inventory rows to the browser-facing item shape the
// existing inventory renderer already consumes. Identity is the rAthena
// inventory index + generation (NOT OpenKore binId/itemKey).
function serverAgentInventoryItems(readModel, jobId = 0) {
  return readModel.inventory.map((row) => {
    const facts = inventoryItemFacts(row.itemId);
    const category = facts.category;
    const equipRestriction = equipmentRestriction(
      row.itemId,
      jobId,
      row.identified,
    );
    return {
      itemId: row.itemId,
      itemKey: '',
      binId: null,
      inventoryIndex: row.inventoryIndex,
      inventoryGeneration: row.inventoryGeneration,
      amount: row.amount,
      equipped: row.equipMask !== 0,
      equipMask: row.equipMask,
      equipTarget: Number(facts.equipTarget ?? row.equipMask),
      itemType: -1,
      weaponType: '',
      identified: row.identified,
      refine: row.refine,
      slotCount: facts.slotCount,
      equipLocations: facts.equipLocations,
      cardIds: row.cardIds,
      aegisName: facts.aegisName,
      name: facts.name,
      category,
      usable: category === 'consumable',
      equippable: category === 'equipment',
      canEquip: category === 'equipment' && !equipRestriction,
      equipRestriction,
      mergeable: category === 'card',
    };
  });
}
// ---------------------------------------------------------------------------

// Presentation-only merge of a fresh live observation onto the character object
// the page already renders. Stale/unavailable snapshots keep the save-driven
// values and only add explicit freshness metadata.
async function applyLiveStatusToCharacter(account, character) {
  if (!character) return { character, liveStatus: null };
  const charId = Number(account.characterId);
  if (!Number.isSafeInteger(charId) || charId <= 0)
    return { character, liveStatus: null };
  let controller;
  try {
    controller = pushedControllerStatus(account);
  } catch {
    return { character, liveStatus: null };
  }
  if (!controller.available || controller.controller !== SERVER_AGENT_OWNER)
    return { character, liveStatus: null };
  const live = controller.liveStatus;
  if (!live?.available)
    return { character, liveStatus: live ?? null };
  if (!live.fresh) {
    return {
      character: {
        ...character,
        liveSource: LIVE_STATUS_SOURCE,
        liveFresh: false,
        liveStaleReason: live.reason,
        runtimePhase: live.phase ?? null,
      },
      liveStatus: live,
    };
  }
  return {
    character: {
      ...character,
      hp: live.hp,
      maxHp: live.maxHp,
      sp: live.sp,
      maxSp: live.maxSp,
      zeny: live.zeny,
      map: live.map ?? character.map,
      x: live.x,
      y: live.y,
      online: live.resident,
      liveSource: LIVE_STATUS_SOURCE,
      liveFresh: true,
      liveObservedAt: live.updatedAt,
      liveAgeMs: live.ageMs,
      runtimePhase: live.phase,
      supplyItemId: live.supplyItemId,
      supplyItemAmount: live.supplyItemAmount,
    },
    liveStatus: live,
  };
}

// Live observation is the accepted Native mirror, including pushed dialog/cold fields.
// Missing Native fields stay unavailable (#55); a viewer never fans out into DB reads.
function pushedControllerStatus(account) {
  const f = stateSseBroker.relay?.mirror(Number(account.characterId))?.f;
  const snapshot = pushReadModel.snapshot(account);
  return {available: Boolean(f), controller: f?.owner ?? null, agentMode: f?.mode ?? null,
    revision: f?.rev ?? null, liveStatus: snapshot ? {available: true, fresh: true,
      resident: f.resident === true || f.resident === 1, revision: f.rev ?? null,
      freshness: {authoritativeAt: snapshot.updatedAt}, hp: snapshot.hp, maxHp: snapshot.maxHp,
      sp: snapshot.sp, maxSp: snapshot.maxSp, zeny: snapshot.zeny, phase: snapshot.runtimePhase,
      updatedAt: snapshot.updatedAt, ageMs: Math.max(0, Date.now() - snapshot.updatedAt),
      supplyItemId: snapshot.supplyItemId, supplyItemAmount: snapshot.supplyItemAmount,
      map: snapshot.map, x: snapshot.playerX, y: snapshot.playerY} : null};
}
// Command routing uses only an accepted, current relay mirror. Missing/gapped/down is unavailable, never a DB fallback.
function commandControllerStatus(account) {
  const relay = stateSseBroker.relay;
  const owner = relay?.healthy && relay.mirror(Number(account.characterId))?.f?.owner;
  return owner ? { available: true, controller: String(owner), source: 'mirror' }
    : { available: false, controller: null, unavailableReason: 'agent_status_unavailable' };
}
const pushApplyMissAt = new Map();
function recordPushApplyMiss(characterId, event, now = Date.now()) {
  const id = Number(characterId);
  if (!Number.isSafeInteger(id) || now - (pushApplyMissAt.get(id) ?? 0) < 1_000) return false;
  pushApplyMissAt.set(id, now);
  const mirror = stateSseBroker.relay?.mirror(id);
  try {
    stateSseBroker.log(safetyMissLine({characterId: id, field: 'client.push_apply', server: 'APPLY_FAILED',
      native: String(event?.errorCode ?? 'PUSH_APPLY_FAILED'), detectedAt: now, epoch: mirror?.epoch ?? null, seq: mirror?.seq ?? null}));
  } catch {}
  return true;
}
function optionalNumber(value) {
  return value === undefined || value === null ? undefined : Number(value);
}
// Counters carried by the Native frame (relay mirror); absent ones are omitted, never zeroed.
function liveFrameCounters(snapshot) {
  const counters = {};
  for (const key of ['kills', 'baseExpGained', 'jobExpGained'])
    if (Number.isFinite(Number(snapshot?.[key])) && snapshot[key] !== null) counters[key] = Number(snapshot[key]);
  return counters;
}
async function currentCharacterLiveSnapshot(account, _id, _maximumAgeMs) {
  return pushReadModel.snapshot(account);
}
// ---------------------------------------------------------------------------

async function readCharacterControllerStatus(
  account,
  charId,
  { includeFarmTarget = false, allowFarmTargetFallback = true } = {},
) {
  try {
    // One concurrent read wave: state, rollout and the live-status view are
    // independent and each costs one Database CLI round trip. Keeping them in
    // the same Promise.all keeps the rapid minimap poll path bounded by the
    // slowest single query instead of the sum of the waves.
    const [stateRow, rollout, liveStatus, nativeFarm] = await Promise.all([
      readAgentStateRow(charId),
      rolloutGate.read(account.accountId, charId),
      readPersistentAgentLiveStatusView(charId),
      readNativeFarmStats(charId),
    ]);
    let farmTarget = null;
    if (includeFarmTarget && rollout.allowed) {
      const persistedTarget = await readGrindTarget(account);
      const policyTarget = await ensureDefaultGrindTarget(account, persistedTarget);
      farmTarget = resolveFarmTarget({
        stateRow,
        grindTarget: policyTarget,
        allowFarmTargetFallback,
      });
    }
    const status = createControllerStatus({
      charId,
      stateRow,
      rollout,
      farmTarget,
      liveStatus,
      farmRunning: nativeFarm.available ? nativeFarm.active === true : null,
      farmSession: nativeFarm.available ? {
        sessionId: nativeFarm.sessionId, status: nativeFarm.sessionStatus,
        startId: nativeFarm.startId, stopId: nativeFarm.stopId,
      } : null,
    });
    if (status.controller === SERVER_AGENT_OWNER && status.ownershipState === SERVER_AGENT_OWNER &&
        status.canary && status.agentEnabled && status.liveStatus?.fresh && status.liveStatus.resident === true &&
        pendingRelocations.has(charId)) {
      status.actions.stopFarm = true;
      delete status.actionBlockers.stopFarm;
    }
    return status;
  } catch (error) {
    return createUnavailableControllerStatus(
      charId,
      agentStateSchemaUnavailable(error)
        ? 'agent_schema_unavailable'
        : 'agent_status_unavailable',
    );
  }
}

// SERVER_AGENT characters take the fixed W1 intent path. The browser sends
// only "start"/"stop"; the server resolves the farm target and the command
// payload, and rAthena remains the only owner of the transition.
async function queueCanaryAutomation(account, controller, body) {
  assertHandlerNativeWaitAllowed("queueCanaryAutomation");
  const charId = Number(account.characterId);
  if (!farmOperations.owns(charId)) {
    if (body.action === 'stop') {
      // W2 fix19 (DECISIONS 2026-10-19「review18 後改變 nothing_to_stop 的做法」): a stop is idempotent ("make sure nothing is farming"),
      // so it always runs the original flow: cancel fence, cancel marker, a controller read inside cancel. Only when that fresh read
      // proves nothing is farming and no start is in flight does the answer carry settled:'noop' (the stop changed nothing; NOT
      // admission:'refused', the marker is already written). Anything unsure (read failed, odd mode, a CONFIRMED start the read
      // does not show, an error anywhere) carries nothing: 結果未定, as before. No decision from the possibly stale route read.
      const hadPending = pendingRelocations.has(charId) || relocationRequests.has(charId) || deferredFarmResume.has(charId);
      // W2 fix20: the start (if any) that had not settled when this stop came in. Memory only, taken before the fence.
      const startAtEntry = farmOperations.startSnapshot(charId);
      return farmOperations.cancel(charId, async () => {
        pendingRelocations.delete(charId);
        deferredFarmResume.delete(charId);
        const persisted = await readPersistedRelocation(account.accountId);
        await writeJsonAtomic(persistedRelocationPath(account.accountId), {
          cancelled: true, characterId: charId, createdAt: Date.now(),
        });
        const activationId = farmOperations.activation(charId);
        let startStatus = null;
        // A start that had already settled before this stop came in (its terminal push, or an earlier stop that waited for it) is
        // history: nothing to wait for, and its CONFIRMED says nothing about now. Only the fresh read below decides.
        if (activationId && !farmOperations.settledBefore(charId, startAtEntry)) {
          const settled = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueCanaryAutomation::call:waitForResetCommand", "(account,charId,activationId) @if(!farmOperations.owns(cha)>if(body.action==='stop')>if(activationId&&!farmOpera)", "waitForResetCommand", () => waitForResetCommand(account, charId, activationId))
            .catch((error) => {
              if (error.message === 'command_not_found') return { status: 'NOT_FOUND' };
              throw error;
            });
          if (!['CONFIRMED', 'REJECTED', 'FAILED', 'NOT_FOUND'].includes(settled.status))
            throw new HttpError(409, 'farm_activation_settling');
          startStatus = settled.status;
          farmOperations.settleActivation(charId, activationId);
        }
        const current = await readCharacterControllerStatus(account, charId,
          { includeFarmTarget: true });
        if ((hadPending || persisted?.targetMap) && current.available && current.controller === SERVER_AGENT_OWNER &&
            current.agentMode === 'PERSISTENT_IDLE')
          return { executor: SERVER_AGENT_OWNER, reason: 'PENDING_FARM_CANCELLED',
            ownership: await getOwnershipStatus(account, charId), controller: current };
        // A start that was still unsettled when the stop came in, and ended CONFIRMED while the stop waited, means a farm exists; an idle read
        // next to it is a contradiction, not proof. A start already settled before the stop is history (settledBefore) and is not waited for.
        if (current.available === true && current.controller === SERVER_AGENT_OWNER && current.agentMode === 'PERSISTENT_IDLE' &&
            current.actionBlockers?.stopFarm === 'nothing_to_stop' && current.farmRunning !== true && startStatus !== 'CONFIRMED' &&
            // a manual map / teleport press still before its fence will cancel this stop's effect and go on to move and farm
            !manualRainbowAdmissions.has(charId))
          return { executor: SERVER_AGENT_OWNER, settled: 'noop', reason: 'nothing_to_stop', message: '目前沒有進行中的掛機。',
            ownership: await getOwnershipStatus(account, charId), controller: current };
        return withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueCanaryAutomation::call:queueCanaryAutomation", "(account,current,body) @if(!farmOperations.owns(cha)>if(body.action==='stop')", "queueCanaryAutomation", () => queueCanaryAutomation(account, current, body));
      });
    }
    return farmOperations.run(charId,
      () => withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueCanaryAutomation::call:queueCanaryAutomation", "(account,controller,body) @if(!farmOperations.owns(cha)", "queueCanaryAutomation", () => queueCanaryAutomation(account, controller, body)), { explicit: true });
  }
  const action =
    body.action === 'start'
      ? W1_ACTION.START_FARM
      : body.action === 'stop'
        ? W1_ACTION.STOP_FARM
        : null;
  if (!action) throw new HttpError(400, '無效操作');
  const allowed =
    action === W1_ACTION.START_FARM
      ? controller.actions.startFarm
      : controller.actions.stopFarm;
  if (!allowed) {
    const blocker = (action === W1_ACTION.START_FARM
      ? controller.actionBlockers.startFarm
      : controller.actionBlockers.stopFarm) ?? 'invalid_transition';
    // W2 fix15 (整合預演 r3 §3): a refused start is decided from the controller read and wrote nothing, so it is a refusal
    // (the page maps task_already_active etc. to its plain text). A refused stop is not: its cancel already wrote the marker.
    const error = new HttpError(409, blocker, 0, '', action === W1_ACTION.START_FARM ? 'refused' : '');
    if (blocker === 'task_already_active') error.automationController = controller;
    throw error;
  }
  // A farm target that is not the character's authoritative current map is a
  // relocation, not a direct start: rAthena only accepts start_farm on the
  // target map, so reuse the W4 coordinator (STOP_FARM -> START_NAVIGATION ->
  // arrival -> START_FARM). An unavailable live position fails closed.
  if (action === W1_ACTION.START_FARM) {
    // FARMABLE_MAP_REQUIRED: a persisted map with no monster spawn is an explicit
    // blocker, never silently rewritten to another map.
    const targetMap = String(controller.farmTarget?.targetMap ?? '');
    const eligibility = farmMapEligibility(targetMap);
    if (!eligibility.map) throw new HttpError(409, 'farm_target_unresolved', 0, '', 'refused');
    if (!eligibility.farmable) throw new HttpError(409, 'farm_map_not_farmable', 0, '', 'refused');
    if (!eligibility.farmSelectionAvailable)
      throw new HttpError(409, 'farm_map_not_released', 0, '', 'refused');
    const live = controller.liveStatus ?? null;
    const currentMap = live?.fresh && live.map ? String(live.map) : null;
    if (!currentMap) throw new HttpError(409, 'agent_position_unavailable', 0, '', 'refused');
    // W2 fix11 M6: the relocation's ids come from the request id, so a resend that reaches another process (or a
    // restarted one) hits the same INSERT IGNORE keys instead of teleporting a second time.
    const requestId = teleportRequestId(body.commandId, () => new HttpError(422, 'invalid_request_id'));
    if (currentMap !== targetMap)
      return await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueCanaryAutomation::call:queuePlayerWorldMapTeleport", "(account,controller,targetMap,'farm',{requestId}) @if(action===W1_ACTION.START)>if(currentMap!==targetMap)", "queuePlayerWorldMapTeleport", () => queuePlayerWorldMapTeleport(account, controller, targetMap, 'farm', { requestId }));
  }
  const command = await queueOwnershipCommand(account, charId, {
    action,
    expectedRevision: controller.revision,
    ...buildW1CommandPayload(action, { farmTarget: controller.farmTarget }),
    commandId: body.commandId,
  });
  if (action === W1_ACTION.START_FARM)
    await clearPersistedRelocation(account);
  return {
    executor: SERVER_AGENT_OWNER,
    command,
    ...(action === W1_ACTION.STOP_FARM ? {
      ownership: await getOwnershipStatus(account, charId),
      controller: await readCharacterControllerStatus(account, charId, {includeFarmTarget: true}),
    } : {}),
  };
}

function parseNoviceCommandRow(output) {
  if (!output) return null;
  const row = output.split('\t');
  let payload = null;
  try {
    payload = JSON.parse(row[2] || '{}');
  } catch {
    payload = null;
  }
  return {
    commandId: row[0],
    action: row[1],
    payload,
    status: row[3],
    reasonCode: row[4] || null,
  };
}

async function readLatestNoviceCommand(charId, action) {
  const output = await sql(
    `SELECT command_id,action,payload,command_status,COALESCE(reason_code,'') FROM persistent_agent_command WHERE char_id=${Number(charId)} AND action='${escapeSql(action)}' ORDER BY requested_at DESC LIMIT 1;`,
  );
  return parseNoviceCommandRow(output);
}

function commandStatusIsLive(command) {
  return ['QUEUED', 'ACCEPTED', 'CONFIRMED'].includes(command?.status);
}

// W4 server-side relocation coordinator.
//
// The rAthena Persistent Agent deliberately forces CONTRACT navigation to resume
// PERSISTENT_IDLE: a navigation started while farming is a pause/resume of the
// SAME farm map (its resume fields are overwritten server-side), and one started
// while idle ends idle. A Web farm-map CHANGE therefore cannot be a single
// `start_navigation`. The server orchestrates only existing lifecycle commands:
//
//   STOP_FARM -> START_NAVIGATION(server-resolved route) -> (arrival) -> START_FARM(new target)
//
// The browser still sends only `mapId`. The Dashboard never walks the character,
// never invents waypoints and never overrides ownership/revision CAS.
const pendingRelocations = new Map();
const farmOperations = createFarmOperationLifecycle();
const persistedRelocationFileName = 'relocation-pending.json';

function persistedRelocationPath(accountId) {
  return join(
    instancesRoot,
    instanceId(accountId),
    persistedRelocationFileName,
  );
}

async function writePersistedRelocation(account, targetMap, kind = 'route-farm',
  { parentFarmMap = null, blockedReason = null, retryAfter = 0,
    attemptRevision = null, attempts = 0,
    paidResumeAttempted = false, activation = null, requestId = null } = {}) {
  if (!activation && kind === 'world-map-farm') {
    const prior = await readPersistedRelocation(account.accountId);
    if (prior?.targetMap === targetMap) activation = prior.activation ?? null;
  }
  farmOperations.assertCurrent();
  await writeJsonAtomic(persistedRelocationPath(account.accountId), {
    characterId: Number(account.characterId) || null,
    targetMap,
    kind,
    parentFarmMap,
    blockedReason,
    retryAfter,
    attemptRevision,
    attempts,
    paidResumeAttempted,
    activation,
    requestId,
    createdAt: Date.now(),
  });
}

async function readRefineSnapshot(account) {
  return readRefineModel(account, { sql, readState: readAgentStateRow,
    readLive: readPersistentAgentLiveStatusRow, readModel: readServerAgentReadModel,
    maxAgeMs: LIVE_STATUS_MAX_AGE_MS });
}

const jobChangeReaders = {
  sql: (...args) => sql(...args), readState: readAgentStateRow,
  readLive: async (charId) => {
    const row = await readPersistentAgentLiveStatusRow(charId);
    return {...createLiveStatusView(row, {maxAgeMs: LIVE_STATUS_MAX_AGE_MS}), accountId: row?.accountId, charId: row?.charId};
  }, readModel: readServerAgentReadModel, decodeHex: decodeHexText,
};
async function readJobChangeSnapshot(account) {
  return readJobChangeModel(account, jobChangeReaders);
}
const gachaLive = gachaHubLive((id) => stateSseBroker.relay?.mirror(id), jobChangeReaders.readLive, (id) => stateSseBroker.relay?.released(id) ?? null);

async function readCardSynthesisSnapshot(account) {
  return readCardSynthesisModel(account, { readState: readAgentStateRow,
    readLive: readPersistentAgentLiveStatusRow,
    // Identity adds bound/rental/favorite for presentation filtering; older schemas fall back.
    readModel: async (charId) => {
      try { return await readServerAgentReadModel(charId, true); }
      catch { return readServerAgentReadModel(charId); }
    },
    maxAgeMs: LIVE_STATUS_MAX_AGE_MS });
}

async function readMerchantSnapshot(account) {
  const charId = Number(account?.characterId);
  const accountId = Number(account?.accountId);
  if (!Number.isSafeInteger(charId) || charId <= 0 ||
      !Number.isSafeInteger(accountId) || accountId <= 0)
    throw new HttpError(409, 'merchant_character_unavailable');
  const unavailable = (reason) => ({ charId, available: false, consistent: false, reason });
  const schema = await sql(
    `SELECT (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='persistent_agent_live_shop'),(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='persistent_agent_command' AND COLUMN_NAME='result_json');`,
  );
  if (schema !== '1\t1') return unavailable('MERCHANT_SCHEMA_UNAVAILABLE');
  const [state, liveRow, model, catalogOut] = await Promise.all([
    readAgentStateRow(charId),
    readPersistentAgentLiveStatusRow(charId),
    readServerAgentReadModel(charId),
    sql(`SELECT revision,inventory_generation,HEX(catalog_json) FROM persistent_agent_live_shop WHERE char_id=${charId} AND account_id=${accountId} LIMIT 1;`),
  ]);
  let catalogRow = null;
  if (catalogOut) {
    const [revision, inventoryGeneration, catalogHex] = catalogOut.split('\t');
    try {
      catalogRow = {
        revision: Number(revision),
        inventoryGeneration: Number(inventoryGeneration),
        catalog: JSON.parse(decodeHexText(catalogHex)),
      };
    } catch { return unavailable('MERCHANT_CATALOG_INVALID'); }
  }
  const live = { ...createLiveStatusView(liveRow, { maxAgeMs: LIVE_STATUS_MAX_AGE_MS }),
    accountId: liveRow?.accountId };
  return merchantSnapshot({ charId, accountId, state, live, model, catalogRow });
}

async function readKafraSnapshot(account) {
  const charId = Number(account?.characterId), accountId = Number(account?.accountId);
  if (!Number.isSafeInteger(charId) || charId <= 0 || !Number.isSafeInteger(accountId) || accountId <= 0)
    throw new HttpError(409, 'KAFRA_OWNER_UNAVAILABLE');
  const unavailable = reason => ({ charId, accountId, consistent: false, available: false, reason });
  const schema = await sql("SELECT (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='persistent_agent_live_storage'),(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='persistent_agent_live_inventory' AND COLUMN_NAME='identity_json');");
  if (schema !== '1\t1') return unavailable('KAFRA_SCHEMA_UNAVAILABLE');
  try {
    const [state, liveRow, model, out] = await Promise.all([
      readAgentStateRow(charId), readPersistentAgentLiveStatusRow(charId), readServerAgentReadModel(charId, true),
      sql(`SELECT revision,storage_generation,available,COALESCE(active_command_id,''),ROUND(UNIX_TIMESTAMP(updated_at)*1000),HEX(snapshot_json) FROM persistent_agent_live_storage WHERE account_id=${accountId} AND stor_id=0 LIMIT 1;`),
    ]);
    if (!out) return unavailable('KAFRA_READBACK_STALE');
    const [revision, generation, available, activeCommandId, updatedAt, hex] = out.split('\t');
    const live = { ...createLiveStatusView(liveRow, { maxAgeMs: LIVE_STATUS_MAX_AGE_MS }), accountId: liveRow?.accountId };
    const storageSnapshot = JSON.parse(decodeHexText(hex));
    const snapshot = kafraSnapshot({ charId, accountId, state, live, model,
      service: kafraServiceProjection(live.map, storageSnapshot, SUPPLY_TOWN_STORAGE[live.map] ?? null),
      storageRow: { revision: Number(revision), generation: Number(generation), available: available === '1',
        activeCommandId, updatedAt: Number(updatedAt), snapshot: storageSnapshot } });
    if (snapshot.consistent) for (const row of [...snapshot.inventory, ...snapshot.storage])
      row.name = catalogEntry(row.itemId)?.name || `物品 #${row.itemId}`;
    if (snapshot.consistent) for (const row of snapshot.inventory)
      row.storable = kafraItemStorable(row, resolveItemAsset(row.itemId));
    return snapshot;
  } catch (error) {
    if (persistentAgentReadModelSchemaUnavailable(error)) return unavailable('KAFRA_SCHEMA_UNAVAILABLE');
    if (error instanceof SyntaxError) return unavailable('KAFRA_READBACK_STALE');
    throw error;
  }
}

async function readPersistedRelocation(accountId) {
  try {
    const value = JSON.parse(
      await readFile(persistedRelocationPath(accountId), 'utf8'),
    );
    if (value?.cancelled === true) return { cancelled: true, characterId: Number(value.characterId),
      manualIntent: value.manualIntent };
    return /^[a-z0-9_]{1,31}$/.test(String(value?.targetMap ?? ''))
      ? { targetMap: String(value.targetMap), kind: String(value.kind ?? 'route-farm'),
        characterId: Number(value.characterId) || null,
        parentFarmMap: String(value.parentFarmMap ?? '') || null,
        blockedReason: String(value.blockedReason ?? '') || null,
        retryAfter: Number(value.retryAfter) || 0,
        attemptRevision: Number.isSafeInteger(value.attemptRevision)
          ? value.attemptRevision : null,
        attempts: Number.isSafeInteger(value.attempts) ? value.attempts : 0,
        paidResumeAttempted: value.paidResumeAttempted === true,
        activation: value.activation ?? null, requestId: value.requestId ?? null }
      : null;
  } catch {
    return null;
  }
}

async function clearPersistedRelocation(account) {
  await unlink(persistedRelocationPath(account.accountId)).catch(() => {});
}

const persistedRelocationRecoveryRunning = new Set();
async function tryResumePaidFarmSwitch(account, intent, ownership, live) {
  if (!nativeSupplyPolicyCommandEnabled) return null;
  if (ownership?.owner !== SERVER_AGENT_OWNER ||
      ownership.ownershipState !== SERVER_AGENT_OWNER ||
      ownership.agentEnabled !== true)
    return null;
  const receipt = ownership?.targetRules?._pendingFarmSwitch;
  const original = receipt?.commandId
    ? await readOwnershipCommand(account, Number(account.characterId),
      receipt.commandId).catch(() => null) : null;
  const decision = paidFarmSwitchResumeDecision({ intent, pending: receipt,
    command: original, live, revision: Number(ownership?.revision) });
  if (!decision.allowed) return null;
  // Persist the one-shot attempt before dispatch. A Web restart cannot replay
  // a paid arrival and Native independently checks the durable receipt.
  await writePersistedRelocation(account, intent.targetMap, 'world-map-farm', {
    parentFarmMap: intent.parentFarmMap,
    blockedReason: 'SUPPLY_PAID_ARRIVAL_RESUME_PENDING',
    retryAfter: Date.now() + 300_000,
    attemptRevision: Number(ownership.revision),
    attempts: intent.attempts,
    paidResumeAttempted: true,
  });
  const command = await queueOwnershipCommand(account, Number(account.characterId),
    { action: 'resume_paid_farm_switch', expectedRevision: Number(ownership.revision) },
    { targetMap: intent.targetMap });
  pendingRelocations.set(Number(account.characterId), {
    accountId: Number(account.accountId), charId: Number(account.characterId),
    targetMap: intent.targetMap, parentFarmMap: intent.parentFarmMap,
    stage: 'WAIT_PAID_FARM_RESUME', commandId: command.commandId,
    commandRevision: Number(ownership.revision), attempts: 0, busy: false,
    deadline: Date.now() + 60_000,
  });
  return command;
}
// The coordinator deadline is route-aware (relocation-policy.mjs). A flat budget
// would abandon a multi-map Web relocation before the native navigation runtime
// (120000 ms per route step) can legitimately arrive, so arrival would never
// dispatch start_farm.

function relocationAccount(pending) {
  return { accountId: pending.accountId, characterId: pending.charId };
}

// R2 AUTO_FARM deferred-restore resume. Native (AUTO_FARM_RESTORE_DEFERRED)
// keeps the authoritative target_map / target_rules and loads PERSISTENT_IDLE
// when a restart happens off the farm map. This server-side loop returns the
// character with the SAME canonical relocation coordinator
// (queueServerAgentRelocation) and resumes the ORIGINAL farm intent. It never
// rewrites the target, never farms the current map, and never plans its own
// route. Native alone grants _farmRestore DEFERRED after an off-target restart.
// Safety standby and legacy idle keep their selected map without auto-resuming.
const deferredFarmResume = new Map(); // charId -> { revision, targetMap, retryAt, attempts }
const deferredFarmResumeRunning = new Set();

// W4 server-side adapter: turn a Web world-map selection into a SERVER_AGENT
// relocation. The browser sends only `mapId`; the server validates that the map
// is a real farmable map and resolves STANDARD_FARM through the canonical
// weighted route model over current rAthena portal evidence,
// then hands the orchestration to reconcileRelocations() above. The player never
// selects a monster; no mobId is resolved, generated or persisted. No route
// waypoint, portal sequence or raw command ever comes from the browser.
const relocationRequests = new Set();

async function farmSelectionActivation(account, targetMap, recovering, requestId = null) {
  const prior = recovering ? await readPersistedRelocation(account.accountId) : null;
  if (prior?.targetMap === targetMap && prior.activation) return prior.activation;
  return { commandId: requestId ? teleportStepCommandId(requestId, 'farm-activation') : randomUUID(), rules: await buildCanonicalFarmRules(account, {
    targetMap, lootEnabled: true, survivalEnabled: true, deathRecoveryEnabled: true,
  }) };
}

async function queueArrivedFarmActivation(account, pending, revision) {
  const live = await readPersistentAgentLiveStatusView(Number(account.characterId));
  farmOperations.assertCurrent();
  if (!live?.fresh || live.map !== pending.targetMap) return null;
  pending.activation ??= await farmSelectionActivation(account, pending.targetMap, true);
  const activation = pending.activation;
  if (!commandIdPattern.test(String(activation.commandId ?? '')) ||
      activation.rules?.targetMap !== pending.targetMap)
    throw new HttpError(409, 'farm_activation_invalid');
  activation.expectedRevision ??= revision;
  // Persist the exact ID/revision/rules before submission. An uncertain SQL
  // response or Dashboard restart retries the same command, never a new start.
  await writePersistedRelocation(account, pending.targetMap, 'world-map-farm', { activation });
  return queueOwnershipCommand(account, Number(account.characterId), {
    action: 'start_farm', expectedRevision: activation.expectedRevision,
    commandId: activation.commandId,
  }, activation.rules, activation);
}

async function ensureIdleFarmSupplyPolicy(account, controller) {
  assertHandlerNativeWaitAllowed("ensureIdleFarmSupplyPolicy");
  if (controller.agentMode !== 'PERSISTENT_IDLE') return controller;
  const charId = Number(account.characterId);
  const ownership = await getOwnershipStatus(account, charId);
  if (Number(ownership.revision) !== Number(controller.revision))
    throw new HttpError(409, 'revision_conflict');
  if (Object.hasOwn(ownership.targetRules ?? {}, 'supplyPolicy')) return controller;
  // W2 fix23 (review22 m-2): from here a Native command is queued, so a refusal below is not a refusal with 0 side effects. The error carries
  // manualTravelWrote (claimManualRefusal never marks it refused); on success the caller sees a new object instead of `controller`.
  try {
    // An idle agent without target_rules exports no configured supply reason.
    // Confirm the saved policy through the existing Native command before using
    // that readback to authorize farm travel. Do not infer need from Web inventory.
    const applied = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::ensureIdleFarmSupplyPolicy::call:configureSavedNativeSupplyPolicy", "(account,{editable:true}) @try", "configureSavedNativeSupplyPolicy", () => configureSavedNativeSupplyPolicy(account, { editable: true }));
    if (!applied.applied || applied.command?.status !== 'CONFIRMED')
      throw new HttpError(503, applied.reason || 'SUPPLY_POLICY_UNAVAILABLE');
    const confirmedRevision = Number(applied.command.resultingRevision);
    if (applied.command.resultingRevision == null || !Number.isSafeInteger(confirmedRevision))
      throw new HttpError(503, 'SUPPLY_POLICY_UNAVAILABLE');
    // Confirmation can precede the live export. Wait for the next Native live push that
    // carries this revision (Native exports the row before it pushes), then read once.
    // No push within the cap: fail closed. Never re-read the DB after a timed wait.
    const pushed = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::ensureIdleFarmSupplyPolicy::call:awaitLiveRevision", "(charId,confirmedRevision) @try", "awaitLiveRevision", () => awaitLiveRevision(charId, confirmedRevision));
    farmOperations.assertCurrent();
    if (!pushed) throw new HttpError(503, 'SUPPLY_PREFLIGHT_UNAVAILABLE');
    const fresh = await readCharacterControllerStatus(account, charId, { includeFarmTarget: false });
    if (fresh.agentMode !== 'PERSISTENT_IDLE' ||
        fresh.controller !== SERVER_AGENT_OWNER || !fresh.available)
      throw new HttpError(409, 'WORLD_MAP_BUSY');
    if (Number(fresh.revision) !== confirmedRevision)
      throw new HttpError(409, 'revision_conflict');
    if (fresh.liveStatus?.fresh && Number(fresh.liveStatus.revision) === confirmedRevision &&
        fresh.liveStatus.map === controller.liveStatus.map) return fresh;
    throw new HttpError(503, 'SUPPLY_PREFLIGHT_UNAVAILABLE');
  } catch (error) {
    if (error && typeof error === 'object') error.manualTravelWrote = true;
    throw error;
  }
}

// G8L-197: one press = one request id. A duplicate never cancels or re-queues the first press;
// it returns the original result. The first teleport command's command_id is the request id.
const teleportRequests = createTeleportRequestDedupe();
const manualRainbowAdmissions = new Map();
function queueManualRainbowIntent(account, mapId, kind, options = null) {
  assertHandlerNativeWaitAllowed("queueManualRainbowIntent");
  // G8L-220 admin rescue passes { expectedRevision }; G8L-197 routes pass the raw request id.
  const { expectedRevision, requestId: rawRequestId = null, preservePendingTeleport = false } = options && typeof options === 'object'
    ? options : { requestId: options };
  const charId = Number(account.characterId);
  const requestId = teleportRequestId(rawRequestId, () => new HttpError(422, 'invalid_request_id'));
  if (!requestId) return withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueManualRainbowIntent::call:queueManualRainbowIntentOnce", "(account,mapId,kind,null,expectedRevision,preservePendingTele) @if(!requestId)", "queueManualRainbowIntentOnce", () => queueManualRainbowIntentOnce(account, mapId, kind, null, expectedRevision, preservePendingTeleport));
  return teleportRequests.run(`${Number(account.accountId)}:${charId}:${requestId}`,
    () => withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueManualRainbowIntent::call:queueManualRainbowIntentOnce", "(account,mapId,kind,requestId,expectedRevision,preservePendin)", "queueManualRainbowIntentOnce", () => queueManualRainbowIntentOnce(account, mapId, kind, requestId, expectedRevision, preservePendingTeleport)),
    { retryFailure: error => error?.manualTravelUnqueued === true, findDurable: async () => {
      // After a restart, read back every step this request id already created.
      for (const step of ['teleport', 'switch-stop']) {
        const command = await teleportStepCommand(account, charId, requestId, step);
        if (command) return { reason: 'WORLD_MAP_TELEPORT_DUPLICATE', targetMap: String(mapId ?? '').trim(), command };
      }
      // A refused first stop is the original failure: replay it, never stop or teleport again.
      const stop = await teleportStepCommand(account, charId, requestId, 'stop');
      if (['REJECTED', 'FAILED', 'CANCELLED'].includes(stop?.status))
        throw new HttpError(409, manualStopRefusalCode(stop.reasonCode));
      return null;
    } });
}
function teleportStepCommand(account, charId, requestId, step) {
  return getOwnershipCommand(account, charId, teleportStepCommandId(requestId, step)).catch(
    (error) => { if (error?.statusCode === 404) return null; throw error; });
}
// W2 fix22 (review21 M-3): the reason Native gives for refusing the stop reaches the page only when the page has a plain text for it;
// any other Native code becomes MANUAL_TRAVEL_STOP_UNCONFIRMED (which has one) instead of the generic line. scripts/lib/w2-refused-codes.mjs
// reads this list, so a code added here cannot be missing its text.
function manualStopRefusalCode(reasonCode) {
  const known = ['revision_conflict', 'stale_revision', 'not_resident', 'agent_quarantined', 'ownership_conflict', 'agent_not_owner',
    'invalid_transition', 'nothing_to_stop'];
  return known.includes(reasonCode) ? reasonCode : 'MANUAL_TRAVEL_STOP_UNCONFIRMED';
}
// W2 fix15 (整合預演 r3 §3): a manual press writes its intent marker (a file, not SQL) before the world can refuse it. Such a
// refusal is claimed only with the evidence clearUnqueuedIntent gathers: no stop / teleport / switch-stop row exists for this
// request id and the marker was cleared again (manualTravelUnqueued). Without it any claim an inner site made is withdrawn.
// W2 fix17 (DECISIONS 2026-10-19「review15 B1」, layer 2): the fence has already cancelled the earlier trip, so a refusal that is
// only known after it is a refusal only when there was no earlier trip to cancel.
// W2 fix21 (整合預演 r4 M2, DECISIONS 2026-10-19「整合預演 r4 的三個 W2 退步」): "an earlier trip" now means one that is alive in this process
// (pending, deferred, an unsettled start) and was cancelled by the fence. A trip that is only a durable record is put back byte for byte
// when the refusal is proven (nothing queued, our marker cleared), so it was not cancelled and the refusal is a refusal.
// `prepared`: the failure happened in the prepare phase, before the teleport could be queued. A press that ends there and cannot be
// called refused (it cancelled an earlier trip, or its stop may be in flight) still ends: the body says settled:'ended' and the page
// closes the wait (no row is ever pushed for the request id). The teleport phase may have queued a command: no such claim there.
// W2 fix22 (review21 M-2, DECISIONS 2026-10-19「review21 的三個 major」): a stop of this press that Native confirmed (or that may still be in
// flight) already changed the world, so the press had side effects: never refused, whatever else was proven (error.manualTravelStopped).
// The press still has to end: a proven-unqueued 4xx after the prepare phase also ends it (no teleport row can come), and when the stop is
// involved the body says settled:'closed' (ended, but the stop's result is not "nothing happened") instead of settled:'ended' (review21 m-1).
function claimManualRefusal(error, hadPrevious = false, prepared = false) {
  const stopped = error?.manualTravelStopped === true, unqueued = error?.manualTravelUnqueued === true;
  // W2 fix23 (review22 m-2): a Native command of this press (the supply-policy configuration) was already sent: not a 0-side-effect refusal.
  const wrote = error?.manualTravelWrote === true;
  const status = Number(error?.statusCode);
  if (unqueued && !hadPrevious && !stopped && !wrote) {
    if (error instanceof HttpError && status >= 400 && status < 500 && !error.admission) error.admission = 'refused';
  } else if (error?.admission === 'refused') delete error.admission;
  const ends = prepared || (unqueued && error instanceof HttpError && status >= 400 && status < 500);
  if (ends && error && typeof error === 'object' && error.admission !== 'refused') {
    error.pressEnded = true;
    // a confirmed stop is a known result: settled:'ended'; a confirmed stop whose rows cannot say the character may be teleported yet (fix27) -> settled:'stopped_only'
    if (error.manualTravelStoppedOnly === true) error.pressStoppedOnly = true;
    else if (stopped && error.manualTravelStopConfirmed !== true) error.pressStopped = true;
  }
  return error;
}
// What the fence would cancel: a pending/deferred trip, a durable trip intent (a stop's bare cancelled marker is not a trip), a
// start still accepted or being admitted (a start that already ended is not). Memory plus the marker the caller already read: no extra IO.
// 'alive': something in this process the fence cancels for good. 'durable': only a record on disk (nothing in memory follows it).
function manualTravelPrevious(charId, durable) {
  if (pendingRelocations.has(charId) || deferredFarmResume.has(charId) || farmOperations.pendingStart(charId) || farmOperations.busy(charId))
    return 'alive';
  return durable?.characterId === charId && !(durable.cancelled && !durable.manualIntent) ? 'durable' : null;
}
// The state check shared by the fence loop and the refusal before the fence: a character that is neither farming nor in a
// stoppable phase cannot take a teleport (and a stop would not change that).
function manualTravelBusyByState(current, live) {
  return current.agentMode !== 'AUTO_FARM' && !/^(DEATH_|SUPPLY|INVENTORY_MAINTENANCE|RETURN_TO_FARM)/.test(live.runtimePhase);
}
// The cooldown / level / Zeny / state verdict for one destination (also used after the fence by queuePlayerWorldMapTeleport).
function worldMapSelectionRefusal(selection, refusal = 'refused') {
  if (selection && selection.buttonState === 'AVAILABLE') return null;
  const reason = selection?.buttonState ?? 'PLAYER_STATE_UNAVAILABLE';
  return new HttpError(409, reason === 'INSUFFICIENT_ZENY'
    ? `INSUFFICIENT_ZENY required=${selection.cost} current=${selection.currentZeny}` : reason, 0, '', refusal);
}
// W2 fix17 (review15 B1, layer 1): every refusal that needs only reads is decided BEFORE the fence, so a refused press changes
// nothing (the earlier trip keeps going). Mirrors the post-fence order in the fence loop and queuePlayerWorldMapTeleport; whatever
// depends on the stop (a blocked-standby phase, an incoherent live row) is left to the post-fence code. Returns the error or null.
async function manualTravelReadRefusal(account, charId, mapId, kind) {
  const current = await readCharacterControllerStatus(account, charId, { includeFarmTarget: false });
  if (!current.available || current.controller !== SERVER_AGENT_OWNER)
    return new HttpError(409, 'SERVER_AGENT_REQUIRED', 0, '', 'refused');
  const live = await readPersistentAgentLiveStatusRow(charId);
  const coherent = live?.resident === true && Number.isFinite(live.ageMs) && live.ageMs >= 0 && live.ageMs <= LIVE_STATUS_MAX_AGE_MS &&
    Number.isSafeInteger(current.revision) && Number(live.revision) === current.revision;
  if (coherent && Number(live.hp) > 0 && !(current.agentMode === 'PERSISTENT_IDLE' &&
      (live.runtimePhase === 'IDLE' || ['FREQUENT_DEATH_STANDBY', 'RECOVERY_BLOCKED', 'INV_MAINT_BLOCKED',
        'SUPPLY_RETURN_FUNDS_BLOCKED', 'DEATH_RETURN_FUNDS_BLOCKED', 'DEATH_RETURN_BLOCKED_INSUFFICIENT_ZENY'].includes(live.runtimePhase))) &&
      manualTravelBusyByState(current, live))
    return new HttpError(409, 'WORLD_MAP_BUSY', 0, '', 'refused');
  const currentMap = current.liveStatus?.fresh ? current.liveStatus.map : null;
  if (!currentMap) return new HttpError(503, 'agent_position_unavailable', 0, '', 'refused');
  // Only a mode the stop cannot change is refused here; a stoppable one in a supply / death-return phase is stopped first, after the fence.
  const mode = String(current.agentMode ?? '');
  if (mode !== 'PERSISTENT_IDLE' && !stoppableAgentModes.has(mode)) return new HttpError(409, 'WORLD_MAP_BUSY', 0, '', 'refused');
  if (currentMap === mapId) return null; // same map is the start-farm / already-there path, not a refusal
  // The supply branch (preflight not allowed) never looks at the cooldown, before or after the fence.
  if (nativeSupplyPolicyCommandEnabled && kind === 'farm' && !(await readFarmMapSupplyPreflight(account, current)).allowed) return null;
  const availability = await playerWorldMapAvailability(account);
  return worldMapSelectionRefusal((kind === 'town' ? availability.towns : availability.maps).find((entry) => entry.map === mapId));
}
// Explicit Browser intent cancels the old generation before waiting for Native.
// Keep a cancelled marker on timeout: background recovery must not revive it.
async function queueManualRainbowIntentOnce(account, mapId, kind, requestId, expectedRevision, preservePendingTeleport) {
  assertHandlerNativeWaitAllowed("queueManualRainbowIntentOnce");
  const charId = Number(account.characterId);
  const refusePending = (durable = null) => {
    // After preparation, the count includes this request; another admission belongs to manual travel.
    if (preservePendingTeleport && (durable || pendingRelocations.has(charId) || relocationRequests.has(charId) ||
        (manualRainbowAdmissions.get(charId) ?? 0) > 1))
      throw new HttpError(409, 'WORLD_MAP_BUSY', 0, '', 'refused'); // before the fence: nothing of this press exists yet
  };
  // Claim synchronously before any await or cancellation. Independent tabs share this character admission.
  refusePending();
  if (preservePendingTeleport && manualRainbowAdmissions.has(charId))
    throw new HttpError(409, 'WORLD_MAP_BUSY', 0, '', 'refused');
  manualRainbowAdmissions.set(charId, (manualRainbowAdmissions.get(charId) ?? 0) + 1);
  try {
    return await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueManualRainbowIntentOnce::call:queueManualRainbowIntentPrepared", "(account,mapId,kind,requestId,expectedRevision,refusePending,) @try", "queueManualRainbowIntentPrepared", () => queueManualRainbowIntentPrepared(account, mapId, kind, requestId, expectedRevision, refusePending, preservePendingTeleport));
  } finally {
    const remaining = manualRainbowAdmissions.get(charId) - 1;
    if (remaining) manualRainbowAdmissions.set(charId, remaining);
    else manualRainbowAdmissions.delete(charId);
  }
}
async function queueManualRainbowIntentPrepared(account, mapId, kind, requestId, expectedRevision, refusePending, preservePendingTeleport) {
  assertHandlerNativeWaitAllowed("queueManualRainbowIntentPrepared");
  const charId = Number(account.characterId);
  mapId = String(mapId ?? '').trim();
  const row = (kind === 'farm' ? playerWorldMapProjection.farmRows
    : playerWorldMapProjection.townRows).get(mapId);
  if (!row || row.kind !== kind || !(kind === 'farm'
    ? row.farmSelectionAvailable : row.townTeleportAvailable))
    throw new HttpError(409, 'WORLD_MAP_DESTINATION_UNAVAILABLE', 0, '', 'refused');
  if (expectedRevision !== undefined) {
    const admitted = await readAgentStateRow(charId);
    if (admitted?.revision !== expectedRevision) throw new HttpError(409, 'stale_revision', 0, '', 'refused');
  }
  const durable = await readPersistedRelocation(account.accountId);
  const { intent: manualIntent, replay } = manualTravelIntent(requestId
    ? durable : null, { charId, targetMap: mapId, kind, requestId }, randomUUID);
  // Recovery may not yet have rebuilt pendingRelocations. Protect unknown/in-flight intents,
  // but a cancelled intent whose stop definitively failed no longer owns pending travel.
  let pendingDurable = !replay && (!durable?.characterId || durable.characterId === charId) &&
    (!durable?.cancelled || durable.manualIntent) ? durable : null;
  if (preservePendingTeleport && pendingDurable?.cancelled && pendingDurable.manualIntent?.requestId) {
    const stop = await teleportStepCommand(account, charId, pendingDurable.manualIntent.requestId, 'stop');
    if (['REJECTED', 'FAILED', 'CANCELLED'].includes(stop?.status)) pendingDurable = null;
  }
  refusePending(pendingDurable);
  // A resend of a press whose cancel already ran has nothing left to protect; any other press is checked first.
  if (!replay) {
    const refusal = await manualTravelReadRefusal(account, charId, mapId, kind);
    if (refusal) throw refusal;
  }
  const intentId = manualIntent.intentId;
  // The same press after a restart: its cancel already ran, and its first stop may already exist.
  // Settle on that stop row instead of cancelling again (findDurable replayed a refused stop).
  const priorStop = replay ? await teleportStepCommand(account, charId, requestId, 'stop') : null;
  let stopDispatchUnknown = false;
  // W2 fix22 (review21 M-2): true once a stop of THIS press was confirmed (or its row is anything but a clean REJECTED): the farm may be
  // stopped, so nothing after it is a refusal with 0 side effects and the earlier trip's record is not put back.
  let stopSideEffect = false;
  // W2 fix23 (review22 m-1): the stop of THIS press was CONFIRMED (a known result, unlike a pending / failed / unread one). The refusal body then
  // says settled:'ended' with the real reason; the farm stop itself reaches the page through the normal state push.
  let stopConfirmed = false;
  const settleStop = async (commandId) => {
  assertHandlerNativeWaitAllowed("settleStop");
    const receipt = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueManualRainbowIntentPrepared>settleStop::call:waitForResetCommand", "(account,charId,commandId)", "waitForResetCommand", () => waitForResetCommand(account, charId, commandId));
    farmOperations.assertCurrent();
    if (['CONFIRMED', 'REJECTED', 'FAILED', 'CANCELLED'].includes(receipt?.status)) stopDispatchUnknown = false;
    if (receipt?.status === 'CONFIRMED') stopSideEffect = stopConfirmed = true;
    if (receipt?.status !== 'CONFIRMED') {
      const error = new HttpError(409, manualStopRefusalCode(receipt?.reasonCode));
      throw error; // A refused stop remains the durable result of this request id.
    }
    if (!Number.isSafeInteger(receipt.resultingRevision))
      throw new HttpError(503, 'MANUAL_TRAVEL_REVISION_UNAVAILABLE');
    return receipt.resultingRevision;
  };
  // W2 fix27 (整合預演 r6 M-A, DECISIONS 2026-10-19「r6 M-A」): the stop is CONFIRMED but the rows cannot say the character may be teleported yet (r6: the supply
  // is still being cancelled, Native settles it 0.7~1.2 s later). The handler does not wait for Native (鐵律 2): the press ends here with its own terminal, not a
  // refusal (the stop is a side effect) and not 結果未定: the body says settled:'stopped_only' and the page tells the player to press the teleport again.
  const stoppedOnly = () => Object.assign(new HttpError(409, 'MANUAL_TRAVEL_STOPPED_ONLY'), { manualTravelStoppedOnly: true });
  const clearUnqueuedIntent = async () => {
    if (!requestId || stopDispatchUnknown) return;
    // Stop/activation may have settled, but unknown or in-flight work still owns the marker.
    const terminal = command => ['CONFIRMED', 'REJECTED', 'FAILED', 'CANCELLED'].includes(command?.status);
    const activationId = farmOperations.activation(charId);
    const settledWork = await Promise.all([
      teleportStepCommand(account, charId, requestId, 'stop'),
      activationId ? getOwnershipCommand(account, charId, activationId) : null,
    ]).catch(() => null);
    if (settledWork?.[0] && settledWork[0].status !== 'REJECTED') stopSideEffect = true;
    if (!settledWork || (settledWork[0] !== null && !terminal(settledWork[0])) ||
        (activationId && !terminal(settledWork[1]))) return;
    // Only proven unqueued outcomes release this intent. Lookup failure is unknown.
    const steps = await Promise.all(['teleport', 'switch-stop'].map(step =>
      teleportStepCommand(account, charId, requestId, step))).catch(() => null);
    if (steps?.every(command => command === null)) {
      const settled = await readPersistedRelocation(account.accountId);
      farmOperations.assertCurrent();
      if (settled?.cancelled && settled.characterId === charId &&
          settled.manualIntent?.requestId === requestId && settled.manualIntent.intentId === intentId) {
        await clearPersistedRelocation(account);
        return true;
      }
    }
  };
  // A trip that was only a durable record: the fence overwrote it with the cancel marker and a proven refusal cleared that marker, so put the
  // record back as it was. If that fails the trip is lost and the refusal cannot be claimed.
  const restoreDurableTrip = async () => {
    if (previous !== 'durable') return true;
    try { await writeJsonAtomic(persistedRelocationPath(account.accountId), durable); return true; } catch { return false; }
  };
  const fence = (work) => {
    const prepare = async () => {
      try { return await work(); }
      catch (error) {
        // Every preparation exit checks evidence while still owning the character fence.
        // Unknown/in-flight work is protected by the check, regardless of error code.
        error.manualTravelUnqueued = await clearUnqueuedIntent().catch(() => false) === true;
        error.manualTravelStopped = stopSideEffect || stopDispatchUnknown;
        error.manualTravelStopConfirmed = stopConfirmed;
        if (error.manualTravelUnqueued && !stopSideEffect && !(await restoreDurableTrip())) error.manualTravelUnqueued = false;
        throw claimManualRefusal(error, hadPrevious, true);
      }
    };
    return replay ? farmOperations.run(charId, prepare, { allowStopped: true })
      : farmOperations.cancel(charId, prepare);
  };
  refusePending();
  // Decided here, right before the fence cancels: the reads above can take a while and another tab may have started something.
  const previous = replay ? null : manualTravelPrevious(charId, durable);
  const hadPrevious = previous === 'alive';
  const fresh = await fence(async () => {
    pendingRelocations.delete(charId);
    deferredFarmResume.delete(charId);
    if (!replay) await writeJsonAtomic(persistedRelocationPath(account.accountId), {
      cancelled: true, characterId: charId, createdAt: Date.now(), manualIntent });
    const activationId = farmOperations.activation(charId);
    if (activationId) {
      const activation = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueManualRainbowIntentPrepared::call:waitForResetCommand", "(account,charId,activationId) @if(activationId)", "waitForResetCommand", () => waitForResetCommand(account, charId, activationId));
      farmOperations.assertCurrent();
      if (!['CONFIRMED', 'REJECTED', 'FAILED', 'CANCELLED'].includes(activation?.status))
        throw new HttpError(409, 'farm_activation_settling');
    }
    let confirmedRevision = null, stopped = false, deadKnown = false; // deadKnown: the last round's live row was at the state revision and says hp <= 0
    if (priorStop) { confirmedRevision = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueManualRainbowIntentPrepared::call:settleStop", "(priorStop.commandId) @if(priorStop)", "settleStop", () => settleStop(priorStop.commandId)); stopped = true; }
    // At most 2 rounds: round 1 stops a farming character, round 2 checks again. After a confirmed
    // Stop, wait for the Native live push carrying its revision (event-driven, ≤3 s), then read once.
    for (let round = 0; round < 2; round++) {
      if (confirmedRevision !== null) await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueManualRainbowIntentPrepared::call:awaitLiveRevision", "(charId,confirmedRevision) @loop>if(confirmedRevision!==null)", "awaitLiveRevision", () => awaitLiveRevision(charId, confirmedRevision));
      farmOperations.assertCurrent();
      const current = await readCharacterControllerStatus(account, charId, { includeFarmTarget: false });
      farmOperations.assertCurrent();
      if (!current.available || current.controller !== SERVER_AGENT_OWNER)
        throw new HttpError(409, 'SERVER_AGENT_REQUIRED');
      let live = await readPersistentAgentLiveStatusRow(charId);
      farmOperations.assertCurrent();
      // W2 fix26 (整合預演 r5 M-A, DECISIONS 2026-10-19「整合預演 r5 的兩個 major」①): after a CONFIRMED stop the stop receipt is the authority that the
      // farm stopped. Native then moves the state row on by itself (cancelling a supply: r5 N3 state 1085 -> 1087), so "the rows equal the stop's result
      // revision" can never be required. What is needed is a live row at the state row's OWN revision (phase, hp, position): when it trails, wait once for the
      // live push of that revision (event-driven, ≤3 s, the same helper) and read the live row once more; the teleport then rechecks that revision in Native.
      if (confirmedRevision !== null && Number.isSafeInteger(current.revision) && current.revision > confirmedRevision &&
          !(Number(live?.revision) >= current.revision)) {
        // I-59 (dated exception, W-HUNT-a, 2026-11-15): a real wait for Native inside the handler; see handler-native-wait-allowlist.json.
        await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueManualRainbowIntentPrepared::call:awaitLiveRevision", "(charId,current.revision) @loop>if(confirmedRevision!==null)", "awaitLiveRevision", () => awaitLiveRevision(charId, current.revision));
        farmOperations.assertCurrent();
        live = await readPersistentAgentLiveStatusRow(charId);
        farmOperations.assertCurrent();
      }
      // W2 fix21 (整合預演 r4 M2): the state row is the authority. Native writes the live row every 500 ms, so right after a change it
      // trails by 1~3 revisions (r4: state 340 / live 337) and "both rows equal" failed exactly then. The live row is read for two fields
      // only, hp and runtimePhase (the state row has neither), and they count only when it IS this state revision; otherwise they are
      // unknown (phase === null) and the decision is made from the state row alone: Native rechecks the revision on the stop and on the
      // teleport command. No waiting. A live row that is missing, not resident or too old (liveUsable false) still cannot be judged.
      const liveUsable = live?.resident === true && Number.isFinite(live.ageMs) &&
        live.ageMs >= 0 && live.ageMs <= LIVE_STATUS_MAX_AGE_MS &&
        Number.isSafeInteger(current.revision) && (confirmedRevision === null || current.revision >= confirmedRevision);
      const liveSame = liveUsable && Number(live.revision) === current.revision;
      deadKnown = liveSame && Number(live.hp) <= 0;
      const phase = liveSame ? live.runtimePhase : null;
      // Dead (hp 0, known) or an unusable live row: refuse with 409 now, no wait loop. Stop is sent at most once.
      if (liveUsable && (!liveSame || Number(live.hp) > 0)) {
        // W2 fix22 (review21 M-1, DECISIONS 2026-10-19「review21 的三個 major」): a standby character whose live row trails the state row has
        // an unknown phase (standby, death, hp) AND an old position; neither may be guessed. The standby facts come from the state row
        // (authoritative, one primary-key read, only on this rare path), a stale hp <= 0 counts as dead, and the position needs a live row
        // at the same revision, so a lagging row never goes straight to the teleport. A stop would change nothing for a standby character.
        if (current.agentMode === 'PERSISTENT_IDLE' && phase === null) {
          const state = await readAgentStateRow(charId);
          farmOperations.assertCurrent();
          let rules = null;
          try { rules = JSON.parse(state?.targetRules ?? 'null'); } catch {}
          const waiting = rules?._farmRestore?.state === 'STANDBY' || (rules?._pendingFarmSwitch && rules._pendingFarmSwitch.stage !== 'BLOCKED');
          if (waiting || Number(live.hp) <= 0) throw new HttpError(409, 'WORLD_MAP_BUSY');
          throw stopConfirmed ? stoppedOnly() : new HttpError(409, 'WORLD_MAP_STATUS_SYNCING');
        }
        // W2 fix23 (review22 M-1): from here liveSame holds (phase is known), so `live` IS this state revision. The position the teleport uses
        // is that row's; current.liveStatus came from an earlier parallel read that nothing compared with the revision and may be an older one.
        const sameRevision = () => ({ ...current, liveStatus: liveStatusViewOf(charId, live) });
        if (current.agentMode === 'PERSISTENT_IDLE' && phase === 'IDLE') return sameRevision();
        if (current.agentMode === 'PERSISTENT_IDLE' &&
            ['FREQUENT_DEATH_STANDBY', 'RECOVERY_BLOCKED', 'INV_MAINT_BLOCKED',
              'SUPPLY_RETURN_FUNDS_BLOCKED', 'DEATH_RETURN_FUNDS_BLOCKED',
              'DEATH_RETURN_BLOCKED_INSUFFICIENT_ZENY'].includes(phase)) {
          const state = await readAgentStateRow(charId);
          farmOperations.assertCurrent();
          let rules = null;
          try { rules = JSON.parse(state?.targetRules ?? 'null'); } catch {}
          const restore = rules?._farmRestore, pending = rules?._pendingFarmSwitch;
          const standby = state?.charId === charId && state.accountId === Number(account.accountId) &&
            state.agentEnabled && state.controlOwner === SERVER_AGENT_OWNER &&
            state.ownershipState === SERVER_AGENT_OWNER && state.runtimeState === 'ACTIVE' &&
            state.agentMode === 'PERSISTENT_IDLE' && state.revision === current.revision &&
            restore?.version === 1 && restore.state === 'STANDBY' &&
            ['FREQUENT_DEATH_STANDBY', 'SUPPLY_RETURN_FUNDS_BLOCKED',
              'DEATH_RETURN_FUNDS_BLOCKED', 'DEATH_RETURN_BLOCKED_INSUFFICIENT_ZENY'].includes(restore.reason) &&
            typeof state.targetMap === 'string' && state.targetMap.length > 0 &&
            restore.targetMap === state.targetMap && rules.targetMap === state.targetMap &&
            !rules._farmContinuationCancelled && (!pending || pending.stage === 'BLOCKED') &&
            (phase === restore.reason ||
              ['RECOVERY_BLOCKED', 'INV_MAINT_BLOCKED'].includes(phase));
          if (standby) {
            const ids = [...new Set([state.lastCommandId, pending?.commandId].filter(Boolean))];
            const commands = await Promise.all(ids.map(id => getOwnershipCommand(account, charId, id)));
            farmOperations.assertCurrent();
            if (commands.every(command => ['CONFIRMED', 'REJECTED', 'FAILED', 'CANCELLED'].includes(command?.status)))
              return sameRevision(); // Native rechecks this revision before consuming the explicit intent.
          }
          throw new HttpError(409, 'WORLD_MAP_BUSY');
        }
        if (!stopped) {
          if (phase !== null ? manualTravelBusyByState(current, live)
            : current.agentMode !== 'AUTO_FARM' && !stoppableAgentModes.has(current.agentMode)) throw new HttpError(409, 'WORLD_MAP_BUSY');
          stopDispatchUnknown = true;
          const command = await queueOwnershipCommand(account, charId,
            { action: 'stop_farm', expectedRevision: current.revision,
              commandId: teleportStepCommandId(requestId, 'stop') });
          stopped = true;
          confirmedRevision = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueManualRainbowIntentPrepared::call:settleStop", "(command.commandId) @loop>if(liveUsable&&(!liveSame||)>if(!stopped)", "settleStop", () => settleStop(command.commandId));
          continue;
        }
      }
      break;
    }
    // a character known to be dead keeps its real reason; every other confirmed-stop case is "the stop is done, press the teleport again"
    throw stopConfirmed && !deadKnown ? stoppedOnly() : new HttpError(409, 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT');
  });
  return farmOperations.run(charId, async () => {
    const marker = await readPersistedRelocation(account.accountId);
    farmOperations.assertCurrent();
    if (marker?.manualIntent?.intentId !== intentId)
      throw new HttpError(409, 'farm_intent_cancelled');
    try {
      const result = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueManualRainbowIntentPrepared::call:queuePlayerWorldMapTeleport", "(account,fresh,mapId,kind,{requestId}) @try", "queuePlayerWorldMapTeleport", () => queuePlayerWorldMapTeleport(account, fresh, mapId, kind, { requestId }));
      if (result?.reason === 'ALREADY_ON_TARGET_MAP') await clearUnqueuedIntent();
      return result;
    } catch (error) {
      // Every dispatch failure uses the same ownership and queue evidence as preparation.
      error.manualTravelUnqueued = await clearUnqueuedIntent().catch(() => false) === true;
      error.manualTravelStopped = stopSideEffect || stopDispatchUnknown;
      error.manualTravelStopConfirmed = stopConfirmed;
      if (error.manualTravelUnqueued && !stopSideEffect && !(await restoreDurableTrip())) error.manualTravelUnqueued = false;
      throw claimManualRefusal(error, hadPrevious);
    }
  }, { explicit: true });
}

async function queuePlayerWorldMapTeleport(account, controller, requestedMapId,
  kind = 'farm', { recovering = false, requestId = null } = {}) {
  assertHandlerNativeWaitAllowed("queuePlayerWorldMapTeleport");
  const charId = Number(account.characterId);
  if (!farmOperations.owns(charId))
    return farmOperations.run(charId,
      () => withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queuePlayerWorldMapTeleport::call:queuePlayerWorldMapTeleport", "(account,controller,requestedMapId,kind,{recovering,requestId) @if(!farmOperations.owns(cha)", "queuePlayerWorldMapTeleport", () => queuePlayerWorldMapTeleport(account, controller, requestedMapId, kind, { recovering, requestId })),
      { explicit: !recovering });
  const commandId = teleportStepCommandId(requestId, 'teleport'); // undefined: a random id as before
  const mapId = String(requestedMapId ?? '').trim();
  if (!/^[a-z0-9_]{1,31}$/.test(mapId) || !['farm', 'town'].includes(kind))
    throw new HttpError(400, 'WORLD_MAP_DESTINATION_UNAVAILABLE');
  await releaseSettledTownPending(account, charId);
  const previous = pendingRelocations.get(charId);
  let replacementActivation = null;
  if (!recovering && previous?.kind === 'farm' && kind === 'farm' &&
      previous.targetMap !== mapId && previous.stage === 'WAIT_WORLD_MAP_ARRIVAL' &&
      controller.agentMode === 'PERSISTENT_IDLE' && controller.liveStatus?.fresh) {
    const row = playerWorldMapProjection.farmRows.get(mapId);
    const selection = (await playerWorldMapAvailability(account)).maps
      .find((entry) => entry.map === mapId);
    if (row?.farmSelectionAvailable && selection?.buttonState === 'AVAILABLE' &&
        (!nativeSupplyPolicyCommandEnabled ||
          (await readFarmMapSupplyPreflight(account, controller)).allowed)) {
      replacementActivation = await farmSelectionActivation(account, mapId, false, requestId);
      farmOperations.replaceCurrent();
      pendingRelocations.delete(charId);
      await clearPersistedRelocation(account);
    }
  }
  // W2 fix15 (整合預演 r3 §3): every refusal below is decided from reads and memory before the first write of this function
  // (writePersistedRelocation, the grind target, the command row). Only a replaced pending farm switch wrote earlier.
  const refusal = replacementActivation ? '' : 'refused';
  if (pendingRelocations.has(charId) || relocationRequests.has(charId))
    throw new HttpError(409, 'farm_relocation_in_progress', 0, '', refusal);
  relocationRequests.add(charId);
  let policyWritten = false; // W2 fix23 (review22 m-2): ensureIdleFarmSupplyPolicy sent a Native configuration command
  try {
    const row = kind === 'town'
      ? playerWorldMapProjection.townRows.get(mapId)
      : playerWorldMapProjection.farmRows.get(mapId);
    if (!row || row.kind !== kind ||
        (kind === 'farm' && !row.farmSelectionAvailable) ||
        (kind === 'town' && !row.townTeleportAvailable))
      throw new HttpError(409, 'WORLD_MAP_DESTINATION_UNAVAILABLE', 0, '', refusal); // the prepare phase already refused an unavailable map; a catalog reason is not a text the page has
    const currentMap = controller.liveStatus?.fresh ? controller.liveStatus.map : null;
    if (!currentMap) throw new HttpError(503, 'agent_position_unavailable', 0, '', refusal);
    const mode = String(controller.agentMode ?? '');
    if (mode !== 'PERSISTENT_IDLE' && mode !== 'AUTO_FARM')
      throw new HttpError(409, 'WORLD_MAP_BUSY', 0, '', refusal);
    if (currentMap === mapId && (kind === 'town' || mode === 'AUTO_FARM'))
      return { reason: 'ALREADY_ON_TARGET_MAP', message: '已經在該地圖',
        targetMap: mapId, grindTarget: await readGrindTarget(account) };
    if (kind === 'farm' && currentMap === mapId) {
      const grindTarget = {
        mapId, name: row.name ?? mapId,
        levelRange: mapRoutingIndex.maps?.[mapId]?.levelRange ?? null,
        source: FARM_MAP_SOURCE.PLAYER_OVERRIDE, updatedAt: Date.now(),
      };
      const activation = replacementActivation ?? await farmSelectionActivation(account, mapId, recovering, requestId);
      if (!recovering) await writePersistedRelocation(account, mapId, 'world-map-farm', { activation });
      let command;
      try {
        await writeJsonAtomic(join(instancesRoot, instanceId(account.accountId),
          'grind-target.json'), grindTarget);
        observationConfigCache.delete(`grind:${Number(account.accountId)}`);
        command = await queueArrivedFarmActivation(account,
          { targetMap: mapId, activation }, Number(controller.revision));
        if (!command) throw new HttpError(409, 'farm_arrival_not_confirmed');
      } catch (error) {
        if (!recovering && farmOperations.activation(charId) !== activation.commandId)
          await clearPersistedRelocation(account);
        throw error;
      }
      pendingRelocations.set(charId, {
        accountId: Number(account.accountId), charId, targetMap: mapId,
        activation,
        stage: 'WAIT_FARM', commandId: command.commandId,
        attempts: 0, busy: false,
        deadline: Date.now() + coordinatorDeadlineMsForRouteSteps(1),
      });
      return { reason: 'WORLD_MAP_FARM_START_QUEUED', targetMap: mapId,
        cost: 0, cooldownSeconds: 0, command };
    }
    if (nativeSupplyPolicyCommandEnabled && kind === 'farm') {
      const ensured = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queuePlayerWorldMapTeleport::call:ensureIdleFarmSupplyPolicy", "(account,controller) @try>if(nativeSupplyPolicyComman)", "ensureIdleFarmSupplyPolicy", () => ensureIdleFarmSupplyPolicy(account, controller));
      policyWritten = ensured !== controller;
      controller = ensured;
      const preflight = await readFarmMapSupplyPreflight(account, controller);
      if (!preflight.allowed) {
        // prepare_farm_switch still requires an authored anchor. Keep this
        // supply branch fail-closed; ordinary travel uses Native's 0,0 mode.
        if (!row.landing)
          throw new HttpError(409, 'WORLD_MAP_SUPPLY_LANDING_UNAVAILABLE');
        if (!recovering)
          await writePersistedRelocation(account, mapId, 'world-map-farm',
            { parentFarmMap: controller.targetMap ?? null });
        if (preflight.reason !== 'SUPPLY_REQUIRED')
          throw new HttpError(503, preflight.reason);
        const [services, supplyPolicy] = await Promise.all([
          nativeSupplyServicePlan(account), loadNativeSupplyPolicy(account),
        ]);
        const farmRules = mode === 'PERSISTENT_IDLE'
          ? await buildCanonicalFarmRules(account, { targetMap: mapId,
              lootEnabled: true, survivalEnabled: true,
              deathRecoveryEnabled: true }) : null;
        const command = await queueOwnershipCommand(account, charId,
          { action: 'prepare_farm_switch', expectedRevision: Number(controller.revision), commandId },
          { targetMap: mapId, anchorX: row.landing?.x ?? 0, anchorY: row.landing?.y ?? 0,
            kind: 'farm', supplyPolicy, ...services,
            ...(farmRules ? { farmRules } : {}) });
        pendingRelocations.set(charId, {
          accountId: Number(account.accountId), charId, targetMap: mapId,
          parentFarmMap: controller.targetMap ?? null,
          stage: 'WAIT_PREPARED_FARM', commandId: command.commandId,
          commandRevision: Number(controller.revision),
          attempts: 0, busy: false, deadline: Date.now() + 300_000,
        });
        return { reason: 'WORLD_MAP_SUPPLY_QUEUED', targetMap: mapId,
          command, supplyReason: preflight.supplyReason };
      }
    }
    const availability = await playerWorldMapAvailability(account);
    const selection = (kind === 'town' ? availability.towns : availability.maps)
      .find((candidate) => candidate.map === mapId);
    const unavailable = worldMapSelectionRefusal(selection, refusal);
    if (unavailable) throw unavailable;
    const grindTarget = kind === 'farm' ? {
      mapId, name: row.name ?? mapId,
      levelRange: mapRoutingIndex.maps?.[mapId]?.levelRange ?? null,
      source: FARM_MAP_SOURCE.PLAYER_OVERRIDE,
      updatedAt: Date.now(),
    } : null;
    const intentKind = `world-map-${kind}`;
    const activation = kind === 'farm'
      ? replacementActivation ?? await farmSelectionActivation(account, mapId, recovering, requestId) : null;
    if (!recovering) await writePersistedRelocation(account, mapId, intentKind, { activation, requestId });
    let command;
    try {
      command = mode === 'AUTO_FARM'
        ? await queueOwnershipCommand(account, charId,
          { action: 'stop_farm', expectedRevision: Number(controller.revision),
            commandId: teleportStepCommandId(requestId, 'switch-stop') },
          nativeSupplyPolicyCommandEnabled && kind === 'farm'
            ? { nextFarmMap: mapId } : null)
        : await queueOwnershipCommand(account, charId,
          { action: 'world_map_teleport', expectedRevision: Number(controller.revision), commandId },
          { targetMap: mapId, kind, anchorX: row.landing?.x ?? 0, anchorY: row.landing?.y ?? 0,
            ...(nativeSupplyPolicyCommandEnabled && kind === 'farm'
              ? { supplyPolicy: await loadNativeSupplyPolicy(account) } : {}) });
    } catch (error) {
      if (!recovering) await clearPersistedRelocation(account);
      throw error;
    }
    pendingRelocations.set(charId, {
      accountId: Number(account.accountId), charId, targetMap: mapId,
      kind, landing: row.landing, grindTarget, activation, commandId: command.commandId, requestId,
      stage: mode === 'AUTO_FARM' ? 'WAIT_WORLD_MAP_IDLE' : 'WAIT_WORLD_MAP_ARRIVAL',
      attempts: 0, busy: false, deadline: Date.now() + 60_000,
    });
    return { reason: 'WORLD_MAP_TELEPORT_QUEUED', targetMap: mapId,
      cost: selection.cost, cooldownSeconds: selection.cooldownSeconds, command };
  } catch (error) {
    if (policyWritten && error && typeof error === 'object') error.manualTravelWrote = true;
    throw error;
  } finally {
    relocationRequests.delete(charId);
  }
}

// G8L-211 W-RELOC: a town / World Tree teleport pending ends with its command, but nothing else clears it any more
// (reconcileRelocations is gone). The player's next press reads that one command once (no loop, no timer): a
// terminal command releases the pending and its durable intent; anything else, or an unreadable row, keeps the guard.
async function releaseSettledTownPending(account, charId) {
  const pending = pendingRelocations.get(charId);
  if (!pending || pending.kind !== 'town' || pending.stage !== 'WAIT_WORLD_MAP_ARRIVAL' || !pending.commandId) return;
  const command = await getOwnershipCommand(account, charId, pending.commandId).catch(() => null);
  if (!['CONFIRMED', 'REJECTED', 'FAILED', 'CANCELLED'].includes(command?.status)) return;
  if (pendingRelocations.get(charId) !== pending) return;
  pendingRelocations.delete(charId);
  const durable = await readPersistedRelocation(account.accountId);
  if (durable?.kind === 'world-map-town' && durable.characterId === charId && durable.targetMap === pending.targetMap)
    await clearPersistedRelocation(account);
}

async function queueServerAgentRelocation(account, controller, requestedMapId) {
  const charId = Number(account.characterId);
  // W-RELOC: one settle read here; the has/add admission check below stays synchronous after it.
  if (!relocationRequests.has(charId)) await releaseSettledTownPending(account, charId);
  // Serialize admission before the first async read or intent write.
  if (pendingRelocations.has(charId) || relocationRequests.has(charId))
    throw new HttpError(409, 'farm_relocation_in_progress');
  relocationRequests.add(charId);
  try {
    return await queueServerAgentRelocationPrepared(account, controller, requestedMapId);
  } finally {
    relocationRequests.delete(charId);
  }
}

async function queueServerAgentRelocationPrepared(account, controller, requestedMapId) {
  const charId = Number(account.characterId);
  const mapId = String(requestedMapId ?? '').trim();
  if (!/^[a-z0-9_]{1,31}$/.test(mapId))
    throw new HttpError(400, 'farm_target_unresolved');
  const eligibility = farmMapEligibility(mapId);
  if (!eligibility.map) throw new HttpError(409, 'farm_target_unresolved');
  // All maps stay visible; the release registry independently gates commands.
  if (!eligibility.farmable)
    throw new HttpError(409, 'farm_map_not_farmable');
  if (!eligibility.farmSelectionAvailable)
    throw new HttpError(409, 'farm_map_not_released');
  const map = eligibility.map;

  // The authoritative current position comes from the PA live-status read model.
  const live = controller.liveStatus ?? null;
  const currentMap = live?.fresh && live.map ? String(live.map) : null;
  if (!currentMap) throw new HttpError(409, 'agent_position_unavailable');

  const readModel = await readServerAgentReadModel(charId);
  const inventory = {};
  for (const row of readModel?.inventory ?? []) {
    const itemId = String(row.itemId);
    inventory[itemId] = Number(inventory[itemId] ?? 0) + Number(row.amount ?? 0);
  }
  const savePoint = await readCharacterSavePoint(account.accountId);
  // STANDARD_FARM has one route authority: the accepted weighted model and
  // PA step adapter. Other service-routing domains keep their existing seam.
  let plan;
  if (eligibility.availability?.routeClass === 'STANDARD') {
    let bundle;
    try { bundle = await canonicalStandardFarmGraph(); }
    catch (error) {
      console.warn(`WEB_STANDARD_FARM_GRAPH_UNAVAILABLE char=${charId}: ${error?.message ?? error}`);
      throw new HttpError(409, RELOCATION_REASON.FARM_ROUTE_UNAVAILABLE);
    }
    plan = planCanonicalStandardFarmMapChange(bundle, currentMap, mapId);
    const route = plan.steps.find((step) => step.kind === 'DIRECT_TO_TARGET')?.route ?? null;
    const routeDigest = route
      ? createHash('sha256').update(JSON.stringify(route)).digest('hex').toUpperCase()
      : null;
    plan.routeDigest = routeDigest;
    console.info('WEB_STANDARD_FARM_WEIGHTED_ROUTE ' + JSON.stringify({
      charId, fromMap: currentMap, targetMap: mapId,
      engine: plan.routeEngine, sourceDigest: plan.sourceDigest ?? null,
      cost: plan.routeCost ?? null, edgeSources: plan.edgeSources,
      route, routeDigest,
      reason: plan.reason,
    }));
  } else {
    plan = planFarmMapChange(
      await serverAgentWarpGraph(), currentMap, mapId,
      { inventory, savePoint, mapSummary: map },
    );
  }
  const grindTarget = {
    mapId,
    name: map.name ?? mapId,
    levelRange: map.levelRange ?? null,
    source: FARM_MAP_SOURCE.PLAYER_OVERRIDE,
    updatedAt: Date.now(),
  };
  // P5 write safety: starting AUTO_FARM must not rewrite grind-target.json.
  // The file is written only when the resolved target actually differs from the
  // persisted one (a genuine user change or first selection), never merely
  // because start/target resolution ran. A blocked selection never persists:
  // an unreachable map must not overwrite the last good farm target.
  const persistedGrindTarget = await readGrindTarget(account);
  const targetChanged =
    !persistedGrindTarget
    || String(persistedGrindTarget.mapId ?? '') !== mapId
    || persistedGrindTarget.source !== FARM_MAP_SOURCE.PLAYER_OVERRIDE;
  const grindTargetPath = join(instancesRoot, instanceId(account.accountId), 'grind-target.json');
  const priorTargetBytes = targetChanged
    ? await readFile(grindTargetPath, 'utf8').catch((error) => {
        if (error?.code === 'ENOENT') return null;
        throw error;
      })
    : null;
  const persistGrindTarget = async () => {
    if (!targetChanged) return;
    await writeJsonAtomic(grindTargetPath, grindTarget);
    observationConfigCache.delete(`grind:${Number(account.accountId)}`);
  };
  const dispatchWithIntent = async (action, persistRelocation) => {
    try {
      await persistGrindTarget();
      if (persistRelocation) await writePersistedRelocation(account, mapId);
      return action ? await action() : null;
    } catch (error) {
      if (persistRelocation) await clearPersistedRelocation(account);
      if (targetChanged) {
        if (priorTargetBytes === null) {
          await unlink(grindTargetPath).catch((unlinkError) => {
            if (unlinkError?.code !== 'ENOENT') throw unlinkError;
          });
        } else {
          const rollbackPath = `${grindTargetPath}.rollback-${randomUUID()}`;
          try {
            await writeFile(rollbackPath, priorTargetBytes, 'utf8');
            await rename(rollbackPath, grindTargetPath);
          } catch (rollbackError) {
            await unlink(rollbackPath).catch(() => {});
            throw rollbackError;
          }
        }
        observationConfigCache.delete(`grind:${Number(account.accountId)}`);
      }
      throw error;
    }
  };

  if (plan.mode === 'UNREACHABLE') {
    console.warn(`WEB_RELOCATION_UNREACHABLE char=${charId} map=${mapId} reason=${plan.reason}`);
    throw new HttpError(409, RELOCATION_REASON.FARM_ROUTE_UNAVAILABLE);
  }
  if (plan.mode === 'ALREADY_AT_DESTINATION') {
    pendingRelocations.delete(charId);
    await clearPersistedRelocation(account);
    // The current map can equal the newly selected target while an old farm
    // session is still active. Native start_farm accepts only PERSISTENT_IDLE;
    // reuse the existing stop/idle/start coordinator without a navigation leg.
    if (controller.agentMode !== 'PERSISTENT_IDLE') {
      const command = await dispatchWithIntent(
        () => queueOwnershipCommand(account, charId, {
          action: 'stop_farm', expectedRevision: Number(controller.revision),
        }),
        true,
      );
      pendingRelocations.set(charId, {
        accountId: Number(account.accountId), charId, targetMap: mapId,
        stage: 'WAIT_START_FARM', attempts: 0, busy: false,
        deadline: Date.now() + coordinatorDeadlineMsForRouteSteps(1),
      });
      return {
        policy: plan.policy,
        route: null,
        reason: plan.reason,
        targetMap: mapId,
        command,
        grindTarget,
      };
    }
    const command = await dispatchWithIntent(
      () => queueOwnershipCommand(
        account,
        charId,
        { action: 'start_farm', expectedRevision: Number(controller.revision) },
        {
          targetMap: mapId,
          lootEnabled: true,
          survivalEnabled: true,
          deathRecoveryEnabled: true,
        },
      ),
      true,
    );
    // A queued command is not an authoritative farm transition. Keep the
    // durable intent and let the same coordinator confirm AUTO_FARM.
    pendingRelocations.set(charId, {
      accountId: Number(account.accountId), charId, targetMap: mapId,
      stage: 'WAIT_FARM', commandId: command.commandId,
      attempts: 0, busy: false,
      deadline: Date.now() + coordinatorDeadlineMsForRouteSteps(1),
    });
    return {
      policy: plan.policy,
      route: null,
      reason: plan.reason,
      targetMap: mapId,
      command,
      grindTarget,
    };
  }

  const directStep = plan.steps.find((step) => step.kind === 'DIRECT_TO_TARGET');
  const isSimpleDirect = plan.mode === 'DIRECT' && directStep &&
    plan.steps.length === 2;
  if (isSimpleDirect) {
    const farmActive = Boolean(controller.agentMode) && controller.agentMode !== 'PERSISTENT_IDLE';
    const command = await dispatchWithIntent(farmActive
      ? () => queueOwnershipCommand(account, charId, {
          action: 'stop_farm', expectedRevision: Number(controller.revision),
        })
      : null, true);
    pendingRelocations.set(charId, {
      accountId: Number(account.accountId), charId, targetMap: mapId,
      route: directStep.route, stage: 'WAIT_IDLE', attempts: 0,
      busy: false,
      routeEngine: plan.routeEngine ?? null,
      sourceDigest: plan.sourceDigest ?? null,
      routeDigest: plan.routeDigest ?? null,
      deadline: Date.now() + coordinatorDeadlineMsForRouteSteps(directStep.route.length),
    });
    return { policy: plan.policy, route: directStep.route, targetMap: mapId, command,
      grindTarget, routeEngine: plan.routeEngine ?? null, routeCost: plan.routeCost ?? null,
      sourceDigest: plan.sourceDigest ?? null };
  }

  const farmActive =
    Boolean(controller.agentMode) && controller.agentMode !== 'PERSISTENT_IDLE';
  const command = await dispatchWithIntent(farmActive
    ? () => queueOwnershipCommand(account, charId, {
        action: 'stop_farm', expectedRevision: Number(controller.revision),
      })
    : null, true);
  pendingRelocations.set(charId, {
    accountId: Number(account.accountId),
    charId,
    targetMap: mapId,
    route: null,
    stage: 'RELOCATION',
    relocationPlan: plan,
    kafraContext: kafraContextForPlan(plan),
    relocationProgress: createRelocationProgress(),
    commandIndexByStage: {},
    commandPending: false,
    commandRevision: null,
    attempts: 0,
    busy: false,
    // Use the ALREADY RESOLVED route length; never re-plan a second route.
    deadline:
      Date.now() +
      coordinatorDeadlineMsForRouteSteps(
        Math.max(1, plan.steps.reduce((count, step) =>
          count + (Array.isArray(step.route) ? step.route.length : 1), 0)),
      ),
  });
  return {
    policy: plan.policy,
    route: directStep?.route ?? null,
    mode: plan.mode,
    routeCost: plan.routeCost,
    routeEngine: plan.routeEngine ?? null,
    sourceDigest: plan.sourceDigest ?? null,
    edgeTypes: plan.edgeTypes,
    targetMap: mapId,
    command,
    grindTarget,
  };
}
// ---------------------------------------------------------------------------


const auctionService = createAuctionService({ sql, pool: databasePool.pool,
  wake: notifyPersistentAgentCommand,
  character: (account) => readAuctionCharacter(sql, account, LIVE_STATUS_MAX_AGE_MS) });

async function queueServiceEntryCommand(
  account,
  charId,
  body,
  serverResolvedPayload = null,
) {
  farmOperations.assertCurrent();
  if (!account || !Number.isSafeInteger(Number(account.accountId)) || Number(account.accountId) <= 0)
    throw new HttpError(401, 'login_required');
  if (!Number.isSafeInteger(charId) || charId <= 0 || Number(account.characterId) !== charId)
    throw new HttpError(403, 'ownership_conflict', 0, '', 'refused'); // the session, not the body (a resend is judged by the lookup)
  let payload;
  try { payload = JSON.stringify(serviceEntryPayload(body)); }
  catch { throw new HttpError(422, 'SERVICE_ENTRY_INTENT_INVALID', 0, '', 'refused'); }
  // Service entry has no caller-resolved route or other trusted payload escape.
  if (serverResolvedPayload !== null)
    throw new HttpError(422, 'SERVICE_ENTRY_INTENT_INVALID', 0, '', 'refused');
  const accountId = Number(account.accountId);
  const commandId = body.commandId.toLowerCase();
  const intent = activeRequestIntent(account, charId, commandId);
  const payloadHash = intent?.hash ?? createHash('sha256')
    .update(`service_enter\0${charId}\0${body.expectedRevision}\0${payload}`).digest('hex');
  return serviceEntryAdmission.run({ accountId, charId, commandId, payloadHash }, async () => {
    // Check replay before current revision/cooldown: a receipt remains readable
    // after the original command advances revision or consumes its cooldown.
    const existingHash = await sql(`SELECT c.payload_hash FROM persistent_agent_command c JOIN persistent_agent_state s ON s.char_id=c.char_id WHERE c.command_id='${escapeSql(commandId)}' AND c.char_id=${charId} AND s.account_id=${accountId} LIMIT 1;`);
    if (existingHash) {
      if (existingHash !== payloadHash) throw new HttpError(409, 'idempotency_conflict');
      return getOwnershipCommandView(account, charId, commandId);
    }
    const ownership = await getOwnershipStatus(account, charId);
    if (ownership.owner !== SERVER_AGENT_OWNER || ownership.ownershipState !== SERVER_AGENT_OWNER || !ownership.agentEnabled)
      throw new HttpError(409, 'agent_not_owner', 0, '', 'refused');
    if (ownership.revision !== body.expectedRevision)
      throw new HttpError(409, 'stale_revision', 0, '', 'refused');
    // Account-wide, across all service kinds/characters, including after a
    // Dashboard restart. Unknown statuses fail closed; no age-out of pending.
    const scope = `FROM persistent_agent_state s STRAIGHT_JOIN persistent_agent_command c FORCE INDEX (ix_agent_command_pending) ON c.char_id=s.char_id WHERE s.account_id=${accountId} AND c.action='service_enter'`;
    const pending = await sql(`SELECT c.command_id ${scope} AND c.command_status NOT IN ('CONFIRMED','REJECTED','CANCELLED') LIMIT 1;`);
    if (pending) throw new HttpError(429, 'SERVICE_ENTRY_BUSY', 1);
    // Native acceptance can follow request time. The later trusted timestamp
    // is conservative relative to Native's accepted_at cooldown authority.
    const lastEntryAt = 'GREATEST(c.requested_at,COALESCE(c.accepted_at,c.requested_at))';
    const retryAfter = await sql(`SELECT GREATEST(1,CEIL(TIMESTAMPDIFF(MICROSECOND,CURRENT_TIMESTAMP(3),DATE_ADD(${lastEntryAt},INTERVAL ${ENTRY_COOLDOWN_MS * 1000} MICROSECOND))/1000000)) ${scope} AND ${lastEntryAt} > DATE_SUB(CURRENT_TIMESTAMP(3),INTERVAL ${ENTRY_COOLDOWN_MS * 1000} MICROSECOND) ORDER BY ${lastEntryAt} DESC LIMIT 1;`);
    if (retryAfter) {
      const seconds = Number(retryAfter);
      if (!Number.isSafeInteger(seconds) || seconds < 1)
        throw new HttpError(503, 'SERVICE_ENTRY_ADMISSION_UNAVAILABLE', 0, '', 'refused');
      throw new HttpError(429, 'SERVICE_ENTRY_COOLDOWN', seconds);
    }
    return queueOwnershipCommand(account, charId, body, null, null, serviceEntryAdmission);
  });
}

// Server-internal command read (receipt checked by its parser). Browser paths use getOwnershipCommandView (contract §2.2).
async function readOwnershipCommand(account, charId, commandId) {
  if (
    Number(account.characterId) !== charId ||
    !commandIdPattern.test(commandId)
  )
    throw new HttpError(403, 'ownership_conflict');
  const output = await sql(
    `SELECT c.command_id,c.char_id,c.action,c.expected_revision,c.command_status,COALESCE(c.reason_code,''),COALESCE(c.resulting_revision,''),COALESCE(c.accepted_at,''),COALESCE(c.confirmed_at,'') FROM persistent_agent_command c JOIN persistent_agent_state s ON s.char_id=c.char_id WHERE c.command_id='${escapeSql(commandId)}' AND c.char_id=${charId} AND s.account_id=${Number(account.accountId)} LIMIT 1;`,
  );
  const command = parseOwnershipCommandRow(output);
  if (!command) throw new HttpError(404, 'command_not_found');
  if (command.action === 'service_job_change') {
    const hex = await sql(`SELECT HEX(COALESCE(c.result_json,'')) FROM persistent_agent_command c JOIN persistent_agent_state s ON s.char_id=c.char_id WHERE c.command_id='${escapeSql(commandId)}' AND c.char_id=${charId} AND s.account_id=${Number(account.accountId)} LIMIT 1;`);
    try { command.receipt = parseJobChangeReceipt(JSON.parse(decodeHexText(hex))); }
    catch { command.receipt = null; }
  }
  if (command.action === 'service_shop_buy' || command.action === 'service_shop_sell' || command.action === 'service_refine_item' || command.action === 'service_card_synthesis' || worldTree.ownsAction(command.action)) {
    const receiptHex = await sql(
      `SELECT HEX(COALESCE(c.result_json,'')) FROM persistent_agent_command c JOIN persistent_agent_state s ON s.char_id=c.char_id WHERE c.command_id='${escapeSql(commandId)}' AND c.char_id=${charId} AND s.account_id=${Number(account.accountId)} LIMIT 1;`,
    );
    try {
      const value = JSON.parse(decodeHexText(receiptHex));
      command.receipt = worldTree.ownsAction(command.action) ? worldTree.parseReceipt(command.action, value) :
        (command.action === 'service_card_synthesis' ? parseCardSynthesisReceipt :
        command.action === 'service_refine_item' ? parseRefineReceipt : parseMerchantReceipt)(value);
    } catch { command.receipt = null; }
  }
  if (command.action === 'service_enter') {
    const hex = await sql(`SELECT HEX(COALESCE(c.result_json,'')) FROM persistent_agent_command c JOIN persistent_agent_state s ON s.char_id=c.char_id WHERE c.command_id='${escapeSql(commandId)}' AND c.char_id=${charId} AND s.account_id=${Number(account.accountId)} LIMIT 1;`);
    try { command.receipt = parseServiceEntryReceipt(JSON.parse(decodeHexText(hex))); }
    catch { command.receipt = null; }
  }
  if (isKafraAction(command.action) || isGachaAction(command.action)) {
    const hex = await sql(`SELECT HEX(COALESCE(c.result_json,'')) FROM persistent_agent_command c JOIN persistent_agent_state s ON s.char_id=c.char_id WHERE c.command_id='${escapeSql(commandId)}' AND c.char_id=${charId} AND s.account_id=${Number(account.accountId)} LIMIT 1;`);
    try { const value = JSON.parse(decodeHexText(hex)); command.receipt = isGachaAction(command.action) ? parseGachaReceipt(value, { command, account }) : parseKafraReceipt(value); }
    catch { command.receipt = null; }
  }
  if (Object.hasOwn(AUCTION_ACTIONS, command.action)) {
    const receiptHex = await sql(`SELECT HEX(COALESCE(c.result_json,'')) FROM persistent_agent_command c JOIN persistent_agent_state s ON s.char_id=c.char_id WHERE c.command_id='${escapeSql(commandId)}' AND c.char_id=${charId} AND s.account_id=${Number(account.accountId)} LIMIT 1;`);
    try {
      command.receipt = parseAuctionReceipt(JSON.parse(decodeHexText(receiptHex)), {
        commandId, action: command.action, charId, accountId: Number(account.accountId) });
    } catch { command.receipt = null; }
    if (command.receipt?.schema === 'g8l-auction-close-v1')
      command.recordReadback = await auctionService.closeReadback(account, command.receipt);
  }
  if (['CONFIRMED', 'REJECTED', 'CANCELLED'].includes(command.status)) stateSseBroker.clearWake(charId, commandId); // G8L-211: the command ended, so its wake hint ends
  return command;
}
// TODO(G8L-211): the manual-travel block (W-SETTLE scope) still uses the old name; rename it there after W-SETTLE merges.
const getOwnershipCommand = readOwnershipCommand;
// G8L-211 W2-A: what a browser receives (contract v0.4 §2.1/§2.2), the same object as a pushed t:"command" frame: raw
// receipt for whitelisted actions only, one SELECT; a non-terminal read re-registers the command for the push (§7.2).
async function getOwnershipCommandView(account, charId, commandId) {
  if (Number(account.characterId) !== charId || !commandIdPattern.test(commandId))
    throw new HttpError(403, 'ownership_conflict');
  const command = await commandResultPush.readView(account, charId, commandId);
  if (!command) throw new HttpError(404, 'command_not_found');
  return ownershipCommandReadback(account, charId, command);
}
async function ownershipCommandReadback(account, charId, command) {
  if (!command) return null;
  const commandId = command.commandId;
  let closed = null; // auction close keeps its server-side record readback (C5); the parsed receipt stays on the server
  try { closed = Object.hasOwn(AUCTION_ACTIONS, command.action) && command.receipt ? parseAuctionReceipt(structuredClone(command.receipt), { commandId, action: command.action, charId, accountId: Number(account.accountId) }) : null; } catch {}
  if (closed?.schema === 'g8l-auction-close-v1') command.recordReadback = await auctionService.closeReadback(account, closed);
  return command;
}

function buildAgentCommandInsertSql(commandId, charId, action, payload, payloadHash, expectedRevision) {
  return `INSERT IGNORE INTO persistent_agent_command (command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at) VALUES ('${escapeSql(commandId)}',${charId},'${action}','${isKafraAction(action) || isGachaAction(action) || CHAT_ACTIONS.has(action) || EMOTION_ACTIONS.has(action) || Object.hasOwn(AUCTION_ACTIONS, action) ? escapeSql(payload) : payload}','${payloadHash}',${expectedRevision},'QUEUED',CURRENT_TIMESTAMP(3)); SELECT ROW_COUNT();`;
}
// Trusted server callers resolve the audit revision from the accepted push mirror, not from SQL.
const STATE_REVISION = Symbol('push-mirror.revision');
async function queueOwnershipCommand(
  account,
  charId,
  body,
  serverResolvedPayload = null,
  resolvedFarmActivation = null,
  serviceEntryPermit = null,
) {
  // Only the private admission instance can re-enter after admission. Request
  // JSON cannot supply this object; all canonical checks below still execute.
  if (body?.action === 'service_enter' && serviceEntryPermit !== serviceEntryAdmission)
    return queueServiceEntryCommand(account, charId, body, serverResolvedPayload);
  farmOperations.assertCurrent();
  if (Number(account.characterId) !== charId)
    throw new HttpError(403, 'ownership_conflict', 0, '', 'refused');
  const action = String(body.action ?? '');
  if (!ownershipActions.has(action))
    throw new HttpError(422, 'invalid_transition', 0, '', 'refused');
  // OPENKORE_REMOVED invariant: returning a character to the legacy OpenKore
  // controller is retired from every production Web path. Only the authorized
  // isolated acceptance harness may still exercise the historical handback.
  if (action === 'release_agent' && runtimeMode !== 'isolated-test')
    throw new HttpError(409, 'OPENKORE_HANDOFF_RETIRED');
  if (rolloutGatedActions.has(action)) {
    const gate = await rolloutGate.read(account.accountId, charId, {
      requireEdenCourseA:
        action === 'start_quest_sequence' &&
        String(body.sequenceId ?? '') === edenCourseASequence.sequenceId,
    });
    if (!gate.allowed) {
      await recordRolloutEvent(sql, {
        accountId: account.accountId,
        charId,
        eventType: 'ROLLOUT_REJECTED',
        errorCode: gate.reason,
      }).catch(() => {});
      throw new HttpError(403, gate.reason);
    }
  }
  const stateRevision = body.expectedRevision === STATE_REVISION;
  const mirror = stateRevision && stateSseBroker.relay?.healthy ? stateSseBroker.relay.mirror(charId) : null;
  const expectedRevision = stateRevision ? Number(mirror?.f?.rev) : Number(body.expectedRevision);
  // Nothing is written yet and the answer depends on memory state only: a refusal (command-admission-mark.mjs).
  if (stateRevision && (!mirror || mirror.f?.rev == null))
    throw new HttpError(503, '系統狀態暫時無法讀取，已停止操作以保護角色', 0, '', 'refused');
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
    throw new HttpError(422, 'stale_revision', 0, '', 'refused');
  const commandId = String(body.commandId ?? randomUUID()).toLowerCase();
  if (isKafraAction(action) && !commandIdPattern.test(String(body.commandId ?? '')))
    throw new HttpError(422, 'invalid_command_id');
  if (!commandIdPattern.test(commandId))
    throw new HttpError(422, 'invalid_command_id');
  let payloadObject = {};
  if (isGachaAction(action)) payloadObject = prepareGachaIntent(action, body).payload;
  else if (serverResolvedPayload) {
    // Server-resolved SERVER_AGENT relocation payload. Only trusted server code
    // reaches this branch; the browser still never supplies route waypoints.
    payloadObject = serverResolvedPayload;
  } else if (Object.hasOwn(AUCTION_ACTIONS, action)) {
    try { payloadObject = auctionCommandRequest(account, body).payload; }
    catch (error) { throw new HttpError(422, error.message, 0, '', 'refused'); }
  } else if (action === 'start_farm') {
    // MOB_SELECTION_REMOVED: the player selects a farm MAP only. No mobId is
    // required, generated or forwarded; AUTO_FARM chooses the monster.
    const targetMap = String(body.targetMap ?? '');
    if (!/^[a-z0-9_]{1,31}$/.test(targetMap))
      throw new HttpError(422, 'invalid_transition');
    const skillEnabled = body.skillEnabled === undefined ? undefined : body.skillEnabled === true;
    const skillId = Number(body.skillId ?? 0);
    // A character's ordered attackSkillSlots may provide the skill ID after
    // authenticated config resolution below. Legacy one-skill requests still
    // require a valid ID before dispatch.
    if (skillEnabled && (!Number.isSafeInteger(skillId) || skillId < 0 || skillId > 65535))
      throw new HttpError(422, 'invalid_transition');
    payloadObject = {
      targetMap,
      lootEnabled: body.lootEnabled === true,
      skillEnabled,
      skillId: skillEnabled ? skillId : 0,
      survivalEnabled: body.survivalEnabled === true,
      deathRecoveryEnabled: body.deathRecoveryEnabled === true,
    };
  } else if (action === 'configure_supply_policy') {
    if (!nativeSupplyPolicyCommandEnabled)
      throw new HttpError(501, 'CAPABILITY_NOT_NATIVE');
    payloadObject = { supplyPolicy: await loadNativeSupplyPolicy(account) };
  } else if (action === 'resume_paid_farm_switch' || CHAT_ACTIONS.has(action) || EMOTION_ACTIONS.has(action)) {
    // Only trusted server paths may construct these payloads (paid-arrival
    // recovery; session-bound public/party/whisper/global/guild chat after sanitization/rate limit).
    throw new HttpError(422, 'invalid_transition');
  } else if (action === VOICE_ACTION) {
    throw new HttpError(422, 'invalid_transition'); // G8L-244: voice-message-service only.
  } else if (action === 'start_navigation') {
    if (!Array.isArray(body.route) || body.route.length < 1 || body.route.length > 16)
      throw new HttpError(422, 'invalid_transition');
    payloadObject = {
      route: body.route.map((step) => {
        const map = String(step?.map ?? '');
        const x = Number(step?.x);
        const y = Number(step?.y);
        const portalTo = String(step?.portalTo ?? '');
        if (!/^[a-z0-9_]{1,31}$/.test(map) ||
            !Number.isSafeInteger(x) || x < 0 || x > 32767 ||
            !Number.isSafeInteger(y) || y < 0 || y > 32767 ||
            (portalTo && !/^[a-z0-9_]{1,31}$/.test(portalTo)))
          throw new HttpError(422, 'invalid_transition');
        return portalTo ? { map, x, y, portalTo } : { map, x, y };
      }),
    };
  } else if (action === 'allocate_stat_point') {
    // The browser names only the stat. It never sends the current value, the
    // cost or the resulting value; rAthena derives all of those.
    const stat = String(body.stat ?? '').toLowerCase();
    if (!['str', 'agi', 'vit', 'int', 'dex', 'luk'].includes(stat))
      throw new HttpError(422, 'invalid_stat');
    payloadObject = { stat };
  } else if (action === 'allocate_skill_point') {
    // The browser asks for one more level only; it never dictates the result.
    const skillId = Number(body.skillId);
    if (!Number.isSafeInteger(skillId) || skillId <= 0 || skillId > 65535)
      throw new HttpError(422, 'invalid_skill');
    payloadObject = { skillId };
  } else if (action === 'use_item') {
    const itemId = Number(body.itemId);
    const inventoryIndex = Number(body.inventoryIndex);
    const inventoryGeneration = Number(body.inventoryGeneration);
    if (!Number.isSafeInteger(itemId) || itemId <= 0 || itemId > 4294967295 ||
        !Number.isSafeInteger(inventoryIndex) || inventoryIndex < 0 || inventoryIndex >= 100 ||
        !Number.isSafeInteger(inventoryGeneration) || inventoryGeneration < 0)
      throw new HttpError(422, 'invalid_item_identity');
    payloadObject = { itemId, inventoryIndex, inventoryGeneration };
  } else if (action === 'card_insert') {
    // Both rows are authoritative rAthena inventory identities. The Web never
    // sends a slot number, resulting item or card order.
    const cardItemId = Number(body.cardItemId);
    const cardInventoryIndex = Number(body.cardInventoryIndex);
    const targetItemId = Number(body.targetItemId);
    const targetInventoryIndex = Number(body.targetInventoryIndex);
    const inventoryGeneration = Number(body.inventoryGeneration);
    if (!Number.isSafeInteger(cardItemId) || cardItemId <= 0 || cardItemId > 4294967295 ||
        !Number.isSafeInteger(targetItemId) || targetItemId <= 0 || targetItemId > 4294967295 ||
        !Number.isSafeInteger(cardInventoryIndex) || cardInventoryIndex < 0 || cardInventoryIndex >= 100 ||
        !Number.isSafeInteger(targetInventoryIndex) || targetInventoryIndex < 0 || targetInventoryIndex >= 100 ||
        cardInventoryIndex === targetInventoryIndex ||
        !Number.isSafeInteger(inventoryGeneration) || inventoryGeneration < 0)
      throw new HttpError(422, 'invalid_item_identity');
    payloadObject = {
      cardItemId,
      cardInventoryIndex,
      targetItemId,
      targetInventoryIndex,
      inventoryGeneration,
    };
  } else if (action === 'talk_to_npc') {
    const npcName = String(body.npcName ?? '');
    const targetMap = String(body.targetMap ?? '');
    const goal = String(body.goal ?? 'dialog');
    if (!/^[A-Za-z0-9_]{1,31}$/.test(npcName) ||
        !/^[a-z0-9_]{1,31}$/.test(targetMap) || goal !== 'dialog')
      throw new HttpError(422, 'invalid_transition');
    payloadObject = { npcName, targetMap, goal };
  } else if (action === 'dialog_select') {
    const index = Number(body.index);
    if (!Number.isSafeInteger(index) || index < 1 || index > 254)
      throw new HttpError(422, 'invalid_transition');
    payloadObject = { index };
  } else if (action === 'dialog_input') {
    const text = String(body.text ?? '');
    if (!text || text.length > 40 || /[\r\n\0]/.test(text))
      throw new HttpError(422, 'invalid_transition');
    payloadObject = { text };
  } else if (action === 'start_quest') {
    const taskId = Number(body.taskId);
    const questId = Number(body.questId);
    const requiredQuestId = Number(body.requiredQuestId ?? 0);
    const npcName = String(body.npcName ?? '');
    const npcMap = String(body.npcMap ?? '');
    const objectiveMap = String(body.objectiveMap ?? '');
    const mobId = Number(body.mobId);
    const targetCount = Number(body.targetCount);
    const objectiveX = Number(body.objectiveX);
    const objectiveY = Number(body.objectiveY);
    const collectItemId = Number(body.collectItemId ?? 0);
    const collectCount = Number(body.collectCount ?? 0);
    const rewardItemId = Number(body.rewardItemId);
    const rewardItemCount = Number(body.rewardItemCount);
    if (!Number.isSafeInteger(taskId) || taskId <= 0 ||
        !Number.isSafeInteger(questId) || questId <= 0 ||
        !Number.isSafeInteger(requiredQuestId) || requiredQuestId < 0 ||
        !/^[A-Za-z0-9_]{1,31}$/.test(npcName) ||
        !/^[a-z0-9_]{1,31}$/.test(npcMap) ||
        !/^[a-z0-9_]{1,31}$/.test(objectiveMap) ||
        !Number.isSafeInteger(mobId) || mobId <= 0 ||
        !Number.isSafeInteger(targetCount) || targetCount < 1 || targetCount > 1000 ||
        !Number.isSafeInteger(objectiveX) || objectiveX < 0 || objectiveX > 32767 ||
        !Number.isSafeInteger(objectiveY) || objectiveY < 0 || objectiveY > 32767 ||
        !Number.isSafeInteger(collectItemId) || collectItemId < 0 || collectItemId > 4294967295 ||
        !Number.isSafeInteger(collectCount) || collectCount < 0 ||
        (collectCount > 0 && collectItemId === 0) ||
        !Number.isSafeInteger(rewardItemId) || rewardItemId <= 0 || rewardItemId > 4294967295 ||
        !Number.isSafeInteger(rewardItemCount) || rewardItemCount < 1)
      throw new HttpError(422, 'invalid_transition');
    payloadObject = {
      taskId,
      questId,
      requiredQuestId,
      npcName,
      npcMap,
      objectiveMap,
      mobId,
      targetCount,
      objectiveX,
      objectiveY,
      collectItemId,
      collectCount,
      rewardItemId,
      rewardItemCount,
    };
  } else if (action === 'start_quest_sequence') {
    const taskId = Number(body.taskId);
    const sequenceId = String(body.sequenceId ?? '');
    if (!Number.isSafeInteger(taskId) || taskId <= 0 ||
        !/^[A-Za-z0-9_.:-]{1,64}$/.test(sequenceId) ||
        !Array.isArray(body.steps) || body.steps.length < 1 || body.steps.length > 128)
      throw new HttpError(422, 'invalid_transition');
    payloadObject = {
      taskId,
      sequenceId,
      steps: body.steps.map((step) => normalizeQuestSequenceStep(step, 0)),
    };
  } else if (action === 'run_server_command') {
    // P2I generic native quest/job execution. The Web supplies only the bound
    // rAthena command name and validated tokens; the map-server revalidates the
    // server-side allowlist and the bound NPC script owns every mutation.
    const command = String(body.command ?? '');
    const argumentText = String(body.arguments ?? '');
    if (!/^[a-z][a-z0-9_]{0,30}$/.test(command) ||
        (argumentText &&
          !/^[A-Za-z0-9_.:-]{1,64}(?: [A-Za-z0-9_.:-]{1,64}){0,15}$/.test(argumentText)))
      throw new HttpError(422, 'invalid_transition');
    payloadObject = argumentText ? { command, arguments: argumentText } : { command };
  } else if (action === 'cancel_task') {
    const taskId = Number(body.taskId ?? 0);
    if (!Number.isSafeInteger(taskId) || taskId < 0)
      throw new HttpError(422, 'invalid_transition');
    payloadObject = taskId > 0 ? { taskId } : {};
  } else if (action === 'service_enter') {
    try { payloadObject = serviceEntryPayload(body); }
    catch { throw new HttpError(422, 'SERVICE_ENTRY_INTENT_INVALID', 0, '', 'refused'); }
  } else if (isKafraAction(action)) {
    try { payloadObject = normalizeKafraPayload(body, Number(account.accountId), charId); }
    catch { throw new HttpError(422, 'KAFRA_INTENT_INVALID', 0, '', 'refused'); }
  } else if (action === 'service_job_change') {
    try { payloadObject = jobChangePayload(body); }
    catch { throw new HttpError(422, 'JOB_CHANGE_INTENT_INVALID', 0, '', 'refused'); }
  } else if (action === 'service_refine_item') {
    const snapshot = await readRefineSnapshot(account);
    try {
      const intent = validateRefineIntent(snapshot, body);
      const { action: ignoredAction, commandId: ignoredId, expectedRevision: ignoredRevision, ...payload } = intent;
      payloadObject = payload;
    } catch { throw new HttpError(409, 'REFINE_SELECTION_STALE', 0, '', 'refused'); }
  } else if (action === 'service_card_synthesis') {
    const snapshot = await readCardSynthesisSnapshot(account);
    try {
      const intent = validateCardSynthesisIntent(snapshot, body);
      const { action: ignoredAction, commandId: ignoredId, expectedRevision: ignoredRevision, ...payload } = intent;
      payloadObject = payload;
    } catch { throw new HttpError(409, 'CARD_SYNTHESIS_SELECTION_STALE', 0, '', 'refused'); }
  } else if (worldTree.ownsAction(action)) {
    payloadObject = await worldTree.payloadFor(account, body);
  } else if (action.startsWith('service_') && action !== 'service_status_reset') {
    // Generic service actions carry an explicit NPC identity from the browser.
    // service_status_reset is the exception: the Web must NOT name the Reset
    // Girl, so its identity is resolved server-side and its payload stays empty.
    const npcName = String(body.npcName ?? '');
    const targetMap = String(body.targetMap ?? '');
    const merchantAction = action === 'service_shop_buy' || action === 'service_shop_sell';
    // Merchant names include spaces and # suffixes. Syntax is only a transport
    // guard; the fresh Native catalog below admits the exact service and row.
    const npcNameValid = merchantAction
      ? npcName.length >= 1 && npcName.length <= 31 && !/[^A-Za-z0-9_ #.-]/.test(npcName)
      : /^[A-Za-z0-9_]{1,31}$/.test(npcName);
    if (!npcNameValid ||
        (merchantAction && /[\u0000-\u001f\u007f]/.test(targetMap)) ||
        !/^[a-z0-9_]{1,31}$/.test(targetMap))
      throw new HttpError(422, 'invalid_transition');
    payloadObject = { npcName, targetMap };
    if (action === 'service_shop_buy' || action === 'service_shop_sell' ||
        action === 'service_storage_deposit' || action === 'service_storage_withdraw') {
      const itemId = Number(body.itemId);
      const quantity = Number(body.quantity);
      if (!Number.isSafeInteger(itemId) || itemId <= 0 || itemId > 4294967295 ||
          !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 30000)
        throw new HttpError(422, 'invalid_transition');
      payloadObject.itemId = itemId;
      payloadObject.quantity = quantity;
    }
    if (merchantAction) {
      const snapshot = await readMerchantSnapshot(account);
      if (!snapshot.consistent || !snapshot.available)
        throw new HttpError(409, snapshot.reason || 'MERCHANT_CATALOG_UNAVAILABLE', 0, '', 'refused');
      if (snapshot.revision !== expectedRevision)
        throw new HttpError(409, 'stale_revision', 0, '', 'refused');
      if (snapshot.map !== targetMap || !snapshot.shops.some((shop) =>
          shop.npcName === npcName && shop.targetMap === targetMap &&
          shop.shopType === 'NORMAL_ZENY' &&
          (action === 'service_shop_buy'
            ? shop.buy.some((row) => row.itemId === payloadObject.itemId &&
                payloadObject.quantity <= row.maxQuantityPerCommand)
            : shop.sell.some((row) => row.itemId === payloadObject.itemId &&
                row.inventoryIndex === Number(body.inventoryIndex) &&
                row.inventoryGeneration === Number(body.inventoryGeneration) &&
                row.inventoryGeneration === snapshot.inventoryGeneration &&
                payloadObject.quantity <= row.amount))))
        throw new HttpError(409, 'MERCHANT_SELECTION_STALE', 0, '', 'refused');
      if (action === 'service_shop_sell') {
        const inventoryIndex = Number(body.inventoryIndex);
        const inventoryGeneration = Number(body.inventoryGeneration);
        if (!Number.isSafeInteger(inventoryIndex) || inventoryIndex < 0 ||
            !Number.isSafeInteger(inventoryGeneration) || inventoryGeneration < 1)
          throw new HttpError(422, 'invalid_payload');
        payloadObject.inventoryIndex = inventoryIndex;
        payloadObject.inventoryGeneration = inventoryGeneration;
      }
    }
    if (action === 'service_save_point' || action === 'service_transport') {
      const destinationMap = String(body.destinationMap ?? '');
      const destinationX = Number(body.destinationX);
      const destinationY = Number(body.destinationY);
      if (!/^[a-z0-9_]{1,31}$/.test(destinationMap) ||
          !Number.isSafeInteger(destinationX) || destinationX < 0 || destinationX > 32767 ||
          !Number.isSafeInteger(destinationY) || destinationY < 0 || destinationY > 32767)
        throw new HttpError(422, 'invalid_transition');
      payloadObject.destinationMap = destinationMap;
      payloadObject.destinationX = destinationX;
      payloadObject.destinationY = destinationY;
    }
  }
  if (action === 'start_farm') {
    // IDLE prepare and ordinary farm start share this exact character policy.
    payloadObject = resolvedFarmActivation?.rules ?? await buildCanonicalFarmRules(account, payloadObject);
  if (nativeSupplyPolicyCommandEnabled &&
      (action === 'stop_farm' && payloadObject.nextFarmMap ||
      action === 'world_map_teleport' && payloadObject.kind === 'farm')
      )
    payloadObject.supplyPolicy = await loadNativeSupplyPolicy(account);
  }
  if (action === 'set_saved_town' && (payloadObject.targetMap !== 'g8l_hub' ||
      payloadObject.saveX !== 19 || payloadObject.saveY !== 16))
    throw new HttpError(409, 'HUB_SAVE_REQUIRED', 0, '', 'refused');
  const payload = JSON.stringify(payloadObject);
  const requestIntent = activeRequestIntent(account, charId, commandId);
  const payloadHash = requestIntent?.hash ?? createHash('sha256')
    .update(`${action}\0${charId}\0${expectedRevision}\0${payload}`)
    .digest('hex');
  if (isKafraAction(action) || isGachaAction(action)) {
    // A copy of a stored command must get its stored result, never be judged against a world it already changed.
    const storedCopy = async () => {
      const existingHash = await sql(`SELECT c.payload_hash FROM persistent_agent_command c JOIN persistent_agent_state s ON s.char_id=c.char_id WHERE c.command_id='${escapeSql(commandId)}' AND c.char_id=${charId} AND s.account_id=${Number(account.accountId)} LIMIT 1;`);
      if (!existingHash) return null;
      if (existingHash !== payloadHash) throw new HttpError(409, 'idempotency_conflict');
      return getOwnershipCommandView(account, charId, commandId);
    };
    // G8L-211 P-ASYNC-Q (DECISIONS「W2 fix10 首次受理 2 句」: 移出熱路徑): a marked resend (or a trusted server caller outside
    // an HTTP request intent) looks first. An unmarked request looks only before a refusal: the gacha page retries its
    // pending body with the same id and no resend mark, and that copy must not be answered "refused". A first acceptance
    // that passes the checks pays no read.
    if (!requestIntent || requestIntent.resend) {
      const stored = await storedCopy();
      if (stored) return stored;
    }
    try {
      if (isGachaAction(action)) {
        await admitGachaIntent(account, normalizeGachaIntent(action, body), {
          readEntry: (viewer) => readGachaEntry(viewer, gachaLive, {readNative: a => readGachaNativeModel(a, jobChangeReaders)}),
        });
      } else {
        try { validateKafraSelection(await readKafraSnapshot(account), { ...body, commandId, expectedRevision }); }
        catch { throw new HttpError(409, 'KAFRA_SELECTION_STALE', 0, '', 'refused'); }
      }
    } catch (error) {
      if (requestIntent && !requestIntent.resend) {
        const stored = await storedCopy();
        if (stored) return stored;
      }
      throw error;
    }
  }
  // G8L-211 P-ASYNC-Q: the mirror revision is only good for the relay generation it came from. Every await above is
  // behind us, so check that generation once more; a new epoch is refused before anything is written.
  if (stateRevision && (!stateSseBroker.relay?.healthy || stateSseBroker.relay.mirror(charId)?.epoch !== mirror.epoch))
    throw new HttpError(503, '系統狀態暫時無法讀取，已停止操作以保護角色', 0, '', 'refused');
  farmOperations.assertCurrent();
  if (action === 'start_farm') farmOperations.recordActivation(charId, commandId);
  // G8L-211 W2-A: register before INSERT, so a result wake that beats this request is not lost (contract §7.2).
  const wasWatching = commandResultPush.has(charId, commandId);
  commandResultPush.register(charId, commandId, action);
  // One write: INSERT IGNORE keyed by commandId, with the affected-row count in the same call (W2 SQL boundary).
  let affected;
  try { affected = String(await sql(buildAgentCommandInsertSql(commandId, charId, action, payload, payloadHash, expectedRevision))).trim(); }
  catch (error) { commandResultPush.unregister(charId, commandId); throw error; }
  // Only the request that stored the row wakes Native; the PK makes that decision race-free.
  if (affected !== '0') {
    stateSseBroker.expectWake(charId, commandId);
    notifyPersistentAgentCommand();
  }
  // G8L-211 P-ASYNC-Q (design v3.2 §2.8): ROW_COUNT 1 means this request stored the row just now, so its first view is
  // known without reading it back (QUEUED, same fields as the W2 view). Native moves it on through the result push,
  // which only ever moves a command forward. ROW_COUNT 0 (a resend or an id collision) or anything unexpected pays
  // the one W2 admission read below (DECISIONS「W2 冪等重送的 SQL 邊界」).
  if (affected === '1')
    return buildCommandView({ commandId, charId, action, expectedRevision, status: 'QUEUED', reasonCode: null,
      resultingRevision: null, confirmedAt: null }, '');
  // The single read after the write returns the stored row and checks owner + request hash, so a
  // duplicate (affected rows 0) gets the original result and a foreign or different row is refused.
  let command;
  try { command = await commandResultPush.readAdmission(account, charId, commandId, payloadHash); }
  catch (error) {
    // A different owner or payload under the same UUID: do not keep this losing observation, and do
    // not remove an observer already shared by an earlier valid same-cid ID.
    if (error?.statusCode === 409) {
      if (!wasWatching) commandResultPush.unregister(charId, commandId);
      await recordRolloutEvent(sql, {
        accountId: account.accountId,
        charId,
        eventType: 'DUPLICATE_COMMAND_REJECTED',
        errorCode: 'idempotency_conflict',
        commandId,
      }).catch(() => {});
    }
    throw error;
  }
  if (!command) throw new HttpError(503, 'COMMAND_ADMISSION_UNKNOWN');
  return ownershipCommandReadback(account, charId, command);
}

// P2I canonical job-commit transport. For a SERVER_AGENT character the adapter's
// resolved server command is executed natively through `run_server_command`; for
// an OPENKORE character the incumbent `quest_server_command` transport is
// preserved unchanged. A SERVER_AGENT character never falls back to OpenKore.
async function sendQuestCommitCommand({ identity, command }) {
  const charId = Number(identity.charId);
  const account = { accountId: Number(identity.accountId), characterId: charId };
  const controller = await readCharacterControllerStatus(account, charId, {
    includeFarmTarget: false,
  });
  if (controller.available && controller.controller === SERVER_AGENT_OWNER) {
    const stateRow = await readAgentStateRow(charId);
    if (!stateRow) throw new HttpError(409, 'agent_state_unavailable');
    const name = String(command?.name ?? '').replace(/^@/, '');
    const args = Array.isArray(command?.arguments)
      ? command.arguments.map((value) => String(value))
      : [];
    await queueOwnershipCommand(account, charId, {
      action: 'run_server_command',
      command: name,
      ...(args.length ? { arguments: args.join(' ') } : {}),
      expectedRevision: Number(stateRow.revision),
    });
    return { accepted: true, transport: 'persistent_agent_command' };
  }
  if (
    !controller.available &&
    controller.unavailableReason === 'agent_status_unavailable'
  )
    throw new HttpError(503, '系統狀態暫時無法讀取，已停止操作以保護角色');
  await queueCharacterCommand(
    { accountId: Number(identity.accountId) },
    'quest_server_command',
    JSON.stringify(command),
  );
  return { accepted: true, transport: 'openkore' };
}

await sql(`CREATE TABLE IF NOT EXISTS web_sessions (
  token_hash CHAR(64) NOT NULL PRIMARY KEY,
  account_id INT UNSIGNED NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  expires_at BIGINT UNSIGNED NOT NULL,
  INDEX account_idx (account_id), INDEX expiry_idx (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`ALTER TABLE web_sessions
  ADD COLUMN IF NOT EXISTS support_session_id CHAR(36) NULL,
  ADD COLUMN IF NOT EXISTS actor_admin_id VARCHAR(128) NULL,
  ADD COLUMN IF NOT EXISTS effective_char_id INT UNSIGNED NULL,
  ADD COLUMN IF NOT EXISTS support_reason VARCHAR(256) NULL,
  ADD COLUMN IF NOT EXISTS support_mode ENUM('OBSERVE_ONLY','PLAYER_ACTIONS') NULL,
  ADD COLUMN IF NOT EXISTS created_from VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS support_revoked_at BIGINT UNSIGNED NULL,
  ADD UNIQUE KEY IF NOT EXISTS support_session_idx (support_session_id);`);
await sql(`CREATE TABLE IF NOT EXISTS web_support_session_events (
  event_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  event_type ENUM('SUPPORT_SESSION_CREATED','SUPPORT_SESSION_USED','SUPPORT_SESSION_REVOKED','SUPPORT_SESSION_EXPIRED') NOT NULL,
  support_session_id CHAR(36) NOT NULL,
  actor_admin_id VARCHAR(128) NOT NULL,
  effective_account_id INT UNSIGNED NOT NULL,
  effective_char_id INT UNSIGNED NOT NULL,
  reason VARCHAR(256) NOT NULL,
  support_mode ENUM('OBSERVE_ONLY','PLAYER_ACTIONS') NOT NULL,
  created_from VARCHAR(64) NOT NULL,
  trace_id VARCHAR(96) NULL,
  occurred_at BIGINT UNSIGNED NOT NULL,
  KEY support_session_event_idx (support_session_id,occurred_at),
  KEY event_type_idx (event_type,occurred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS web_support_session_action_events (
  event_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  support_session_id CHAR(36) NOT NULL,
  actor_admin_id VARCHAR(128) NOT NULL,
  effective_account_id INT UNSIGNED NOT NULL,
  effective_char_id INT UNSIGNED NOT NULL,
  action_key VARCHAR(96) NOT NULL,
  resource VARCHAR(192) NOT NULL,
  command_id VARCHAR(96) NULL,
  result VARCHAR(32) NOT NULL,
  error_code VARCHAR(96) NULL,
  trace_id VARCHAR(96) NULL,
  occurred_at BIGINT UNSIGNED NOT NULL,
  KEY support_action_event_idx (support_session_id,occurred_at),
  KEY action_result_idx (action_key,result,occurred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS web_account_activity (
  account_id INT UNSIGNED NOT NULL PRIMARY KEY,
  last_web_login_at BIGINT UNSIGNED NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  INDEX last_login_idx (last_web_login_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`INSERT INTO web_account_activity (account_id,last_web_login_at,updated_at)
SELECT account_id,MAX(created_at),${Date.now()} FROM web_sessions GROUP BY account_id
ON DUPLICATE KEY UPDATE
last_web_login_at=GREATEST(last_web_login_at,VALUES(last_web_login_at)),
updated_at=VALUES(updated_at);`);
await sql(`CREATE TABLE IF NOT EXISTS web_automation (
  account_id INT UNSIGNED NOT NULL PRIMARY KEY,
  desired_running TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  updated_at BIGINT UNSIGNED NOT NULL,
  INDEX desired_idx (desired_running)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS web_accounts (
  account_id INT UNSIGNED NOT NULL PRIMARY KEY,
  password_salt CHAR(32) NOT NULL,
  password_hash CHAR(128) NOT NULL,
  migrated_at BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS account_external_identity (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  account_id INT UNSIGNED NOT NULL,
  provider VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  provider_user_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  display_name VARCHAR(128) NOT NULL,
  avatar_url VARCHAR(512) NULL,
  linked_at BIGINT UNSIGNED NOT NULL,
  last_login_at BIGINT UNSIGNED NULL,
  UNIQUE KEY uq_external_provider_user (provider,provider_user_id),
  UNIQUE KEY uq_external_account_provider (account_id,provider)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS web_oauth_state (
  state_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  browser_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  provider VARCHAR(32) NOT NULL,
  intent ENUM('LOGIN','LINK') NOT NULL,
  account_id INT UNSIGNED NULL,
  redirect_uri VARCHAR(512) NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  expires_at BIGINT UNSIGNED NOT NULL,
  consumed_at BIGINT UNSIGNED NULL,
  KEY ix_oauth_state_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
// REAUTH (2026-10-02): an OAuth-only account confirms 刪除角色 by signing in again.
await ensureGuardedColumn(sql, 'oauthIntent');
await sql(`CREATE TABLE IF NOT EXISTS web_account_reauth (
  account_id INT UNSIGNED NOT NULL PRIMARY KEY,
  provider VARCHAR(32) NOT NULL,
  verified_at BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS web_account_flags (
  account_id INT UNSIGNED NOT NULL PRIMARY KEY,
  is_test TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  updated_at BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS web_rate_limit_locks (
  limit_name VARCHAR(32) NOT NULL PRIMARY KEY,
  touched_at BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS web_registration_events (
  event_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  client_hash CHAR(64) NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  INDEX client_time_idx (client_hash,created_at),
  INDEX created_idx (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`INSERT IGNORE INTO web_rate_limit_locks (limit_name,touched_at)
VALUES ('registration',${Date.now()});`);
await sql(`INSERT IGNORE INTO web_account_flags (account_id,is_test,updated_at)
SELECT account_id,1,${Date.now()} FROM login
WHERE userid REGEXP '^(jobtest_|gate2_)';`);
await sql(`ALTER TABLE \`char\`
  ADD INDEX IF NOT EXISTS ranking_class_level_idx
  (\`class\`,base_level,job_level,base_exp,job_exp,char_id);`);
await sql(`CREATE TABLE IF NOT EXISTS web_preferences (
  account_id INT UNSIGNED NOT NULL PRIMARY KEY,
  music_enabled TINYINT(1) UNSIGNED NOT NULL DEFAULT 1,
  sound_enabled TINYINT(1) UNSIGNED NOT NULL DEFAULT 1,
  music_volume TINYINT UNSIGNED NOT NULL DEFAULT 40,
  sound_volume TINYINT UNSIGNED NOT NULL DEFAULT 70,
  master_volume TINYINT UNSIGNED NOT NULL DEFAULT 100,
  damage_floats_enabled TINYINT(1) UNSIGNED NOT NULL DEFAULT 1,
  damage_float_size TINYINT UNSIGNED NOT NULL DEFAULT 14,
  damage_float_scale SMALLINT UNSIGNED NOT NULL DEFAULT 500,
  damage_float_opacity TINYINT UNSIGNED NOT NULL DEFAULT 100,
  damage_float_weight SMALLINT UNSIGNED NOT NULL DEFAULT 800,
  damage_float_font VARCHAR(16) NOT NULL DEFAULT 'classic',
  damage_float_position_x TINYINT UNSIGNED NOT NULL DEFAULT 72,
  damage_float_position_y TINYINT UNSIGNED NOT NULL DEFAULT 72,
  damage_float_arc SMALLINT UNSIGNED NOT NULL DEFAULT 100,
  pet_companion_enabled TINYINT(1) UNSIGNED NOT NULL DEFAULT 1,
  pet_companion_species VARCHAR(32) NOT NULL DEFAULT 'bulbasaur',
  pet_companion_size SMALLINT UNSIGNED NOT NULL DEFAULT 72,
  pet_activity_level VARCHAR(8) NOT NULL DEFAULT 'normal',
  pet_idle_sleep_enabled TINYINT(1) UNSIGNED NOT NULL DEFAULT 1,
  pet_reduce_activity_in_log TINYINT(1) UNSIGNED NOT NULL DEFAULT 1,
  show_pet_in_profile TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  show_pet_in_ranking TINYINT(1) UNSIGNED NOT NULL DEFAULT 0,
  updated_at BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`ALTER TABLE web_preferences WAIT 5
  ADD COLUMN IF NOT EXISTS master_volume TINYINT UNSIGNED NOT NULL DEFAULT 100, ALGORITHM=INSTANT, LOCK=NONE;`);
await sql(`ALTER TABLE web_preferences
  ADD COLUMN IF NOT EXISTS damage_floats_enabled TINYINT(1) UNSIGNED NOT NULL DEFAULT 1 AFTER sound_volume,
  ADD COLUMN IF NOT EXISTS damage_float_size TINYINT UNSIGNED NOT NULL DEFAULT 14 AFTER damage_floats_enabled,
  ADD COLUMN IF NOT EXISTS damage_float_scale SMALLINT UNSIGNED NOT NULL DEFAULT 500 AFTER damage_float_size,
  ADD COLUMN IF NOT EXISTS damage_float_opacity TINYINT UNSIGNED NOT NULL DEFAULT 100 AFTER damage_float_scale,
  ADD COLUMN IF NOT EXISTS damage_float_weight SMALLINT UNSIGNED NOT NULL DEFAULT 800 AFTER damage_float_opacity,
  ADD COLUMN IF NOT EXISTS damage_float_font VARCHAR(16) NOT NULL DEFAULT 'classic' AFTER damage_float_weight,
  ADD COLUMN IF NOT EXISTS damage_float_position_x TINYINT UNSIGNED NOT NULL DEFAULT 72 AFTER damage_float_font,
  ADD COLUMN IF NOT EXISTS damage_float_position_y TINYINT UNSIGNED NOT NULL DEFAULT 72 AFTER damage_float_position_x,
  ADD COLUMN IF NOT EXISTS damage_float_arc SMALLINT UNSIGNED NOT NULL DEFAULT 100 AFTER damage_float_position_y;`);
await ensureGuardedColumn(sql, 'damageFloatScale');
await sql(`ALTER TABLE web_preferences
  ADD COLUMN IF NOT EXISTS pet_companion_enabled TINYINT(1) UNSIGNED NOT NULL DEFAULT 1 AFTER damage_float_arc,
  ADD COLUMN IF NOT EXISTS pet_companion_species VARCHAR(32) NOT NULL DEFAULT 'bulbasaur' AFTER pet_companion_enabled,
  ADD COLUMN IF NOT EXISTS pet_companion_size SMALLINT UNSIGNED NOT NULL DEFAULT 72 AFTER pet_companion_enabled,
  ADD COLUMN IF NOT EXISTS pet_activity_level VARCHAR(8) NOT NULL DEFAULT 'normal' AFTER pet_companion_size,
  ADD COLUMN IF NOT EXISTS pet_idle_sleep_enabled TINYINT(1) UNSIGNED NOT NULL DEFAULT 1 AFTER pet_activity_level,
  ADD COLUMN IF NOT EXISTS pet_reduce_activity_in_log TINYINT(1) UNSIGNED NOT NULL DEFAULT 1 AFTER pet_idle_sleep_enabled,
  ADD COLUMN IF NOT EXISTS show_pet_in_profile TINYINT(1) UNSIGNED NOT NULL DEFAULT 0 AFTER pet_reduce_activity_in_log,
  ADD COLUMN IF NOT EXISTS show_pet_in_ranking TINYINT(1) UNSIGNED NOT NULL DEFAULT 0 AFTER show_pet_in_profile;`);
await ensureGuardedColumn(sql, 'petCompanionSize');
// VOLUNTARY_RELEASE ledger (docs/roadmap/character-autonomy-player-agency.md).
// One permanent row per released character; the character row itself is kept
// and moved out of the account's playable slots, never deleted. Each account may
// release at most once in its lifetime (user decision 2026-10-02, anti-reroll),
// enforced by the unique account key.
await sql(`CREATE TABLE IF NOT EXISTS web_character_releases (
  char_id INT UNSIGNED NOT NULL PRIMARY KEY,
  account_id INT UNSIGNED NOT NULL,
  release_kind VARCHAR(32) NOT NULL,
  ownership VARCHAR(32) NOT NULL,
  char_name VARCHAR(30) NOT NULL,
  class_id INT UNSIGNED NOT NULL,
  base_level SMALLINT UNSIGNED NOT NULL,
  previous_char_num TINYINT NOT NULL,
  released_char_num TINYINT NOT NULL,
  released_at BIGINT UNSIGNED NOT NULL,
  UNIQUE KEY account_once (account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
await sql(`CREATE TABLE IF NOT EXISTS web_character_grants (
  char_id INT UNSIGNED NOT NULL,
  grant_key VARCHAR(64) NOT NULL,
  granted_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (char_id,grant_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
// G8L-244: voice storage, feed, playback, report, block list and retention.
const voiceMessages = createVoiceMessageService({ sql, decodeHexText, voiceRoot, requestBinary, requestBody,
  enforceSocialRateLimit, readPublicChatCapability, queueOwnershipCommand, randomUUID, json, securityHeaders,
  fs: { writeFile, unlink, readFile, mkdir }, runtimeMode });
await voiceMessages.init();
await sql(`START TRANSACTION;
INSERT INTO inventory (char_id,nameid,amount,equip,identify)
SELECT c.char_id,7060,30,0,1
FROM \`char\` c
JOIN web_accounts w ON w.account_id=c.account_id
LEFT JOIN web_character_grants g ON g.char_id=c.char_id AND g.grant_key='renewal_novice_kafra_tickets'
WHERE c.char_num=0 AND g.char_id IS NULL;
INSERT IGNORE INTO web_character_grants (char_id,grant_key,granted_at)
SELECT c.char_id,'renewal_novice_kafra_tickets',${Date.now()}
FROM \`char\` c JOIN web_accounts w ON w.account_id=c.account_id
WHERE c.char_num=0;
COMMIT;`);
// G8L-257: production defaults are 40/70; preserve every saved preference.
await ensureGuardedColumn(sql, 'soundVolume');
await ensureGuardedColumn(sql, 'musicVolume');

function cookie(request, name) {
  return (
    request.headers.cookie?.match(
      new RegExp(`(?:^|;\\s*)${name}=([^;]+)`),
    )?.[1] ?? ''
  );
}
function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}
async function webPasswordDigest(password, salt) {
  return Buffer.from(await scryptAsync(password, Buffer.from(salt, 'hex'), 64));
}
async function createWebPassword(accountId, password) {
  const salt = randomBytes(16).toString('hex'),
    digest = await webPasswordDigest(password, salt);
  await sql(
    `INSERT INTO web_accounts (account_id,password_salt,password_hash,migrated_at) VALUES (${Number(accountId)},'${salt}','${digest.toString('hex')}',${Date.now()}) ON DUPLICATE KEY UPDATE password_salt=VALUES(password_salt),password_hash=VALUES(password_hash),migrated_at=VALUES(migrated_at);`,
  );
}
function internalGamePassword() {
  return `Ro_${randomBytes(8).toString('hex')}`;
}
function clientAddress(request) {
  const peer = String(request.socket.remoteAddress ?? 'unknown');
  const forwarded = String(request.headers['cf-connecting-ip'] ?? '').trim();
  const fromLocalProxy =
    peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1';
  return fromLocalProxy && forwarded && request.headers['cf-ray']
    ? forwarded
    : peer;
}
function consumeRateLimit(store, key, windowMs, maximum, now = Date.now()) {
  const recent = (store.get(key) ?? []).filter((time) => now - time < windowMs);
  if (recent.length >= maximum) {
    store.set(key, recent);
    return false;
  }
  recent.push(now);
  store.set(key, recent);
  if (store.size > 10000) {
    for (const [storedKey, attempts] of store) {
      if (!attempts.some((time) => now - time < windowMs))
        store.delete(storedKey);
    }
  }
  return true;
}
const webAuthSession = createWebAuthSession({
  cookie,
  tokenHash,
  sessionCache,
  closeSession: (hash) => stateSseBroker.closeSession(hash),
  sql,
  recordSupportUsed,
  recordSupportSessionEvent,
  noteWebActivity,
  supportContextFromAccount,
  clientAddress,
  consumeRateLimit,
  loginClientAttempts,
  loginFailures,
});
function allowLogin(request, username) {
  return webAuthSession.allowLogin(request, username);
}
function registrationClientHash(client) {
  return createHmac('sha256', secrets.databasePassword)
    .update(String(client))
    .digest('hex');
}
async function assertRegistrationAllowed(client) {
  const now = Date.now();
  const clientHash = registrationClientHash(client);
  const output = await sql(`START TRANSACTION;
SELECT touched_at INTO @registration_gate_lock
FROM web_rate_limit_locks
WHERE limit_name='registration'
FOR UPDATE;
DELETE FROM web_registration_events WHERE created_at<${now - 86400000};
INSERT INTO web_registration_events (client_hash,created_at)
SELECT '${clientHash}',${now}
WHERE
  (SELECT COUNT(*) FROM web_registration_events WHERE client_hash='${clientHash}' AND created_at>=${now - 3600000})<5
  AND
  (SELECT COUNT(*) FROM web_registration_events WHERE created_at>=${now - 600000})<600;
SET @registration_accepted=ROW_COUNT();
UPDATE web_rate_limit_locks SET touched_at=${now} WHERE limit_name='registration';
SELECT @registration_accepted,
  (SELECT COUNT(*) FROM web_registration_events WHERE client_hash='${clientHash}' AND created_at>=${now - 3600000}),
  (SELECT COUNT(*) FROM web_registration_events WHERE created_at>=${now - 600000});
COMMIT;`);
  const [accepted, clientCount] = output.trim().split('\n').pop().split(/[\t,]/).map(Number); // G8L-254: retain numeric-only legacy comma compatibility; the shared formatter now emits tabs.
  if (accepted === 1) return;
  throw new HttpError(429, '新帳號建立過於頻繁，請稍後再試', clientCount >= 5 ? 3600 : 600, 'REGISTRATION_RATE_LIMITED');
}
function instanceId(accountId) {
  return `player_${accountId}`;
}

function validWebViewerId(value) {
  return /^[a-zA-Z0-9_-]{8,64}$/.test(String(value ?? ''));
}

function webPresenceMarkerPath(accountId, mode) {
  const file =
    mode === 'high'
      ? 'web-presence-high.json'
      : mode === 'hidden'
        ? 'web-presence-hidden.json'
        : 'web-presence-low.json';
  return join(
    instancesRoot,
    instanceId(accountId),
    'commands',
    file,
  );
}

function observationInterestFromInput(interest, mode) {
  if (Object.values(ObservationInterest).includes(interest)) return interest;
  if (mode === 'high') return ObservationInterest.COMBAT_PAGE;
  if (mode === 'hidden') return ObservationInterest.HIDDEN;
  if (mode === 'low') return ObservationInterest.OTHER_GAME_PAGE;
  return null;
}

async function applyWebPresenceUpdate(account, viewerId, interest) {
  const now = Date.now();
  const accountId = Number(account.accountId),
    characterId = Number(account.characterId || account.accountId),
    demand = webViewerRegistry.update(characterId, viewerId, interest),
    mode = legacyObservationMode(demand.highestInterest),
    hasLease = demand.viewerCount > 0,
    marker = webPresenceMarkerState.get(characterId) ?? {
    active: false,
    mode: 'none',
    interest: ObservationInterest.NO_WEB,
    lastAttemptAt: 0,
    lastWriteAt: 0,
  };
  if (interest !== ObservationInterest.COMBAT_PAGE)
    combatSseBroker.disconnect(characterId, viewerId);
  if (hasLease) {
    if (
      !marker.active ||
      marker.interest !== demand.highestInterest ||
      now - marker.lastWriteAt >= webPresenceMarkerRefreshMs
    ) {
      if (now - marker.lastAttemptAt >= 1_000) {
        marker.lastAttemptAt = now;
        try {
          const path = webPresenceMarkerPath(accountId, mode);
          const observationPolicy =
            OBSERVATION_POLICY.interests[demand.highestInterest];
          await mkdir(dirname(path), { recursive: true });
          await writeJsonAtomic(path, {
            version: 2,
            mode,
            interest: demand.highestInterest,
            domains: demand.domains,
            statusExportMs: observationPolicy.statusExportMs,
            commandPollMs: observationPolicy.commandPollMs,
            expiresAt: now + webViewerLeaseMs,
          });
          await Promise.all(
            ['high', 'low', 'hidden']
              .filter((candidate) => candidate !== mode)
              .map((candidate) =>
                unlink(webPresenceMarkerPath(accountId, candidate)).catch(
                  () => {},
                ),
              ),
          );
          marker.active = true;
          marker.mode = mode;
          marker.interest = demand.highestInterest;
          marker.lastWriteAt = now;
          webPresenceMetrics.markerWrites += 1;
        } catch (error) {
          webPresenceMetrics.markerErrors += 1;
          console.error(
            `Unable to update Web presence for ${instanceId(accountId)}:`,
            error instanceof Error ? error.message : error,
          );
        }
      }
    }
  } else if (marker.active) {
    await Promise.all(
      ['high', 'low', 'hidden'].map((candidate) =>
        unlink(webPresenceMarkerPath(accountId, candidate)).catch(() => {}),
      ),
    );
    marker.active = false;
    marker.mode = 'none';
    marker.interest = ObservationInterest.NO_WEB;
    marker.lastWriteAt = 0;
    webPresenceMetrics.markerRemovals += 1;
  }
  if (hasLease) webPresenceMarkerState.set(characterId, marker);
  else webPresenceMarkerState.delete(characterId);
  return {
    active: demand.visibleViewerCount > 0,
    interest: demand.highestInterest,
    domains: demand.domains,
    viewerCount: demand.viewerCount,
    visibleViewerCount: demand.visibleViewerCount,
    mode,
    expiresInMs: hasLease ? webViewerLeaseMs : 0,
  };
}

async function updateWebPresence(account, viewerId, interest) {
  if (!validWebViewerId(viewerId))
    throw new HttpError(400, 'Web viewer 識別格式錯誤');
  if (!Object.values(ObservationInterest).includes(interest))
    throw new HttpError(400, 'Web viewer interest 格式錯誤');
  const key = Number(account.accountId);
  const previous = webPresenceUpdateLocks.get(key) ?? Promise.resolve();
  const task = previous
    .catch(() => {})
    .then(() => applyWebPresenceUpdate(account, viewerId, interest));
  webPresenceUpdateLocks.set(key, task);
  try {
    return await task;
  } finally {
    if (webPresenceUpdateLocks.get(key) === task)
      webPresenceUpdateLocks.delete(key);
  }
}

function webPresenceSummary() {
  const demands = webViewerRegistry.summary();
  return {
    leaseMs: webViewerLeaseMs,
    trackedCharacters: demands.length,
    visibleViewers: demands.reduce(
      (sum, demand) => sum + demand.visibleViewerCount,
      0,
    ),
    viewers: demands.reduce((sum, demand) => sum + demand.viewerCount, 0),
    interests: Object.fromEntries(
      Object.values(ObservationInterest).map((interest) => [
        interest,
        demands.filter((demand) => demand.highestInterest === interest).length,
      ]),
    ),
    ...webPresenceMetrics,
  };
}

const webPresenceCleanupTimer = setInterval(() => {
  for (const characterId of webViewerRegistry.cleanup())
    webPresenceMarkerState.delete(Number(characterId));
  characterProjectionCache.prune();
  const expiredStatResultBefore = Date.now() - statCommandResultCacheMs;
  for (const [key, cached] of statCommandResultCache)
    if (cached.at < expiredStatResultBefore) statCommandResultCache.delete(key);
}, webViewerLeaseMs);
webPresenceCleanupTimer.unref();
function json(response, status, body, headers = {}) {
  // W2 fix11: on a command route a definite refusal says so in one field; the browser reads only this field.
  if (response.playerCommandRoute) body = withAdmission(status, body, response.admissionVerdict);
  if (response.supportActionAudit) {
    response.supportActionErrorCode = body?.error ?? body?.code ?? null;
    response.supportActionAudit.commandId =
      body?.commandId ?? body?.command?.commandId ?? body?.result?.commandId ?? null;
  }
  const serializeStartedAt = performance.now();
  const payload = JSON.stringify(body);
  addWebLatencyDuration('serialize', performance.now() - serializeStartedAt);
  response.observationPayloadBytes = Buffer.byteLength(payload);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...securityHeaders,
    ...headers,
  });
  response.end(payload);
}

function requestOrigin(request) {
  const configured = String(process.env.RO_PUBLIC_ORIGIN ?? '').trim();
  if (configured) return configured.replace(/\/$/, '');
  const forwarded = String(request.headers['x-forwarded-proto'] ?? '')
    .split(',')[0]
    .trim();
  const protocol = forwarded === 'https' ? 'https' : 'http';
  return `${protocol}://${request.headers.host ?? 'localhost'}`;
}
function mutationOriginAllowed(request) {
  if (!mutationMethods.has(request.method ?? 'GET')) return true;
  const fetchSite = String(request.headers['sec-fetch-site'] ?? '');
  if (fetchSite && !['same-origin', 'none'].includes(fetchSite)) return false;
  const origin = String(request.headers.origin ?? '').replace(/\/$/, '');
  return !origin || origin === requestOrigin(request);
}
function loopbackRequest(request) {
  return directLoopbackRequest(request);
}
// G8L-211: 4xx refusals whose reason code the page maps to plain player text (rainbow bridge, hunt). The public `error`
// stays the generic line; `code` lets the page show the reason. An unlisted code is not sent, so the page keeps the
// generic line and no code reaches the screen.
const PLAYER_REFUSAL_CODES = new Set([
  'WORLD_MAP_TELEPORT_COOLDOWN', 'WORLD_MAP_BUSY', 'WORLD_MAP_DESTINATION_UNAVAILABLE', 'SERVER_AGENT_REQUIRED',
  'revision_conflict', 'farm_activation_settling', 'task_already_active', 'agent_quarantined', 'not_resident', 'nothing_to_stop',
  'LEVEL_TOO_LOW', 'INSUFFICIENT_ZENY', 'PLAYER_STATE_UNAVAILABLE', 'ALREADY_ON_TARGET_MAP', 'FARM_MAP_NOT_ELIGIBLE',
  'MANUAL_TRAVEL_STOP_UNCONFIRMED', 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT', 'MANUAL_TRAVEL_STOPPED_ONLY',
  // W2 fix21 (整合預演 r4 M1): every other reason a command route marks admission:'refused' (the services, the hunt start). A refused code
  // the page cannot read shows the generic line; scripts/test-w2-fix21-refused-codes-reach.mjs scans the source so a new one cannot be missed.
  'stale_revision', 'KAFRA_SELECTION_STALE', 'MERCHANT_SELECTION_STALE', 'REFINE_SELECTION_STALE', 'CARD_SYNTHESIS_SELECTION_STALE',
  'KAFRA_INTENT_INVALID', 'JOB_CHANGE_INTENT_INVALID', 'SERVICE_ENTRY_INTENT_INVALID', 'KAFRA_SCHEMA_UNAVAILABLE', 'KAFRA_READBACK_STALE',
  'MERCHANT_CATALOG_UNAVAILABLE', 'MERCHANT_SCHEMA_UNAVAILABLE', 'MERCHANT_CATALOG_INVALID', 'HUB_SAVE_REQUIRED',
  'SERVER_AGENT_IDLE_REQUIRED', 'SAVED_TOWN_REQUIRES_PRESENCE', 'character_required', 'agent_position_unavailable',
  'farm_target_unresolved', 'farm_map_not_farmable', 'farm_map_not_released', 'farm_relocation_in_progress', 'ownership_conflict',
  'agent_not_owner', 'invalid_transition',
  // W2 fix22 (review21 M-1, M-3)
  'WORLD_MAP_STATUS_SYNCING', 'WORLD_MAP_SUPPLY_LANDING_UNAVAILABLE',
  // the rest of what a manual travel press, a farm start, the auction validator can refuse with (found by the source scan, each has a text in the page)
  'invalid_request_id', 'farm_intent_cancelled', 'farm_arrival_not_confirmed', 'farm_activation_invalid', 'OPENKORE_HANDOFF_RETIRED',
  'invalid_stat', 'invalid_skill', 'invalid_item_identity', 'invalid_payload', 'AUCTION_REQUEST_INVALID', 'AUCTION_IDENTITY_INVALID',
  'MAIL_CLAIM_SELECTION_INVALID', 'AUCTION_FIELD_INVALID', 'UNKNOWN_COMBAT_PROFILE', 'FARM_FLY_WING_POLICY_INVALID', 'ATTACK_DISTANCE_CONTRACT_INVALID',
]);
// The code is the message's first word: INSUFFICIENT_ZENY carries "required=… current=…" after it, which stays off the wire.
function playerRefusalCode(error, status) {
  const code = String(error?.message ?? '').split(' ', 1)[0];
  // a refusal the player can retry shortly answers 503: only these two refused sites carry a code with it
  const listed = status >= 400 && status < 500 ? PLAYER_REFUSAL_CODES.has(code)
    : status === 503 && (code === 'agent_position_unavailable' || code === 'SERVICE_ENTRY_ADMISSION_UNAVAILABLE');
  return listed ? { code } : {};
}
// END PLAYER_REFUSAL_CODES
function publicErrorMessage(error) {
  const message = error instanceof Error ? error.message : '';
  const allowed = [
    '帳號需為',
    '密碼需為',
    '帳號目前',
    '帳號或密碼錯誤',
    '此測試帳號',
    '帳號密碼註冊已關閉',
    '請重新驗證身分',
    '角色名稱需為',
    '角色名稱已被使用',
    '角色名稱過長',
    '角色名稱為系統保留字',
    '角色建立中',
    '此帳號已有角色',
    '請選擇一轉志願職業',
    '一轉志願已鎖定',
    '無效的一轉職業',
    '角色已完成一轉',
    '密碼錯誤',
    '刪除嘗試過多',
    '支援模式不可刪除角色',
    '尚未建立角色',
    '角色刪除處理中',
    '角色目前無法停止',
    '角色欄位已滿',
    '角色刪除未完成',
    '每個帳號只能刪除角色一次',
    '刪除角色需要同時綁定',
    '無效的道具操作',
    '卡片或裝備狀態不符',
    '系統狀態暫時無法讀取，已停止操作以保護角色',
    '無效的技能',
    '遊戲伺服器尚未同步此道具',
    '此道具無法使用',
    '此裝備目前',
    '此裝備尚未鑑定',
    '限定初心者／超級初心者使用',
    '無效的能力值',
    '找不到角色',
    '能力值已達',
    '能力點數不足',
    '角色資料仍在同步',
    '角色目前不在線上',
    '訊息內容不得為空白',
    '訊息最多 80 個字',
    '訊息包含不允許的控制字元',
    '一般頻道不接受指令字首',
    '訊息發送過快',
    '密語對象',
    '此頻道',
    '語音',
    '無效的表情',
    '無效的社交操作',
    '技能點數不足',
    '角色尚未習得此技能',
    '技能自動化類型不符',
    '技能需要',
    'Zeny 不足',
    '超級初心者需要 Base Lv.45',
    '基本技能目前無法提升',
    '角色已經是伊甸園成員',
    '請先完成一轉',
    '請先完成新生訓練',
    '角色連線逾時',
    '無效的掛機地圖',
    '此地圖沒有已查核的一般怪物資料',
    '角色狀態尚未同步',
    '角色狀態已更新',
    '角色識別已更新',
    'commandId 格式不符',
    'expectedRevision 格式不符',
    '任務執行中，暫時不能更換掛機地圖',
    'HP 低於 60%',
    '紅色藥水不足',
    '角色背包狀態無法確認',
    '背包資料尚未就緒',
    '新生訓練已結束',
    'not_available',
    'prerequisite_incomplete',
    'already_completed',
    'route_failed',
    'farm_route_unavailable',
    'npc_failed',
    'npc_no_progress',
    'target_unresolved',
    'inventory_full',
    'command_rejected',
    'nothing_to_stop',
    'ownership_conflict',
    'stale_revision',
    'already_owned',
    'invalid_transition',
    'active_client',
    'active_openkore',
    'agent_not_owner',
    'idempotency_conflict',
    'invalid_command_id',
    'ownership_not_found',
    'command_not_found',
    'SERVICE_ENTRY_BUSY',
    'SERVICE_ENTRY_COOLDOWN',
    'SERVICE_ENTRY_RATE_LIMIT',
    'SERVICE_ENTRY_CAPACITY',
    'SERVICE_ENTRY_ADMISSION_UNAVAILABLE',
    'SERVICE_ENTRY_INTENT_INVALID',
    'rollout_disabled',
    'rollout_not_allowlisted',
    'rollout_schema_unavailable',
    'rollout_identity_invalid',
    'eden_course_a_disabled',
    'emergency_disabled',
    // G8L-71 public chat codes; the Browser maps them to player text.
    'CHAT_',
    'CAPABILITY_NOT_NATIVE',
    'GACHA_',
    'LEGACY_OPENKORE_MIGRATION_REQUIRED',
    // G111b: farm activation contract codes; the Browser maps them to player text.
    'ATTACK_SKILL_',
    'PROFILE_',
    'HP_POTION_',
    'SELF_RECOVERY_SKILL',
    'SUPPLY_',
    'farm_relocation_in_progress',
    '登入嘗試過多',
    '新帳號建立過於頻繁',
    '帳號服務忙碌',
    '請求內容過大',
    'JSON 格式錯誤',
  ];
  return allowed.some((prefix) => message.startsWith(prefix))
    ? message
    : '伺服器操作失敗';
}
const requestBodyCache = new WeakMap();
function requestBody(request, maximum = 8192) {
  if (requestBodyCache.has(request)) return requestBodyCache.get(request);
  const parsed = new Promise((resolve, reject) => {
    const declared = Number(request.headers['content-length'] ?? 0);
    if (declared > maximum) {
      reject(new HttpError(413, '請求內容過大'));
      request.resume();
      return;
    }
    const chunks = [];
    let total = 0;
    let settled = false;
    request.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maximum) {
        settled = true;
        reject(new HttpError(413, '請求內容過大'));
        request.pause();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (settled) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new HttpError(400, 'JSON 格式錯誤'));
      }
    });
    request.on('error', reject);
  });
  requestBodyCache.set(request, parsed);
  return parsed;
}

function requestBinary(request, maxBytes) {
  return new Promise((resolve, reject) => {
    const declared = Number(request.headers['content-length'] ?? 0);
    if (declared > maxBytes) {
      reject(new Error('語音檔案太大'));
      request.resume();
      return;
    }
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total <= maxBytes) chunks.push(chunk);
    });
    request.on('end', () => {
      if (total > maxBytes) reject(new Error('語音檔案太大'));
      else resolve(Buffer.concat(chunks));
    });
    request.on('error', reject);
  });
}

// Minimal low-frequency Web-presence heartbeat (throttled to 30s/account).
// Reuses the existing web_account_activity table so Ops can show a real
// "Web 在線 / Web 離線 · N 前" instead of treating an unexpired session as online.
const webActivityWriteAt = new Map();
function noteWebActivity(accountId) {
  const key = Number(accountId);
  if (!Number.isFinite(key) || key <= 0) return;
  const now = Date.now();
  if ((webActivityWriteAt.get(key) ?? 0) > now - 30_000) return;
  webActivityWriteAt.set(key, now);
  sql(
    `UPDATE web_account_activity SET last_web_activity_at=${now},updated_at=${now},last_presence_state='ONLINE',presence_updated_at=${now} WHERE account_id=${key};`,
  ).catch(() => {});
}

const supportUsedAt = new Map();

async function recordSupportSessionEvent(event) {
  const safe = redactSupportAuditEvent(event);
  if (!safe.supportSessionId || !safe.actorAdminId || !safe.effectiveAccountId || !safe.effectiveCharId) return;
  await sql(`INSERT INTO web_support_session_events
    (event_type,support_session_id,actor_admin_id,effective_account_id,effective_char_id,reason,support_mode,created_from,trace_id,occurred_at)
    VALUES ('${escapeSql(safe.eventType)}','${escapeSql(safe.supportSessionId)}','${escapeSql(safe.actorAdminId)}',${safe.effectiveAccountId},${safe.effectiveCharId},'${escapeSql(safe.reason)}','${escapeSql(safe.mode)}','${escapeSql(safe.createdFrom)}',${safe.traceId ? `'${escapeSql(safe.traceId)}'` : 'NULL'},${safe.occurredAt});`, 'sync_monitoring_write');
}

async function recordSupportActionEvent(event) {
  const safe = redactSupportActionAudit(event);
  if (!safe.supportSessionId || !safe.actorAdminId || !safe.effectiveAccountId || !safe.effectiveCharId) return;
  await sql(`INSERT INTO web_support_session_action_events
    (support_session_id,actor_admin_id,effective_account_id,effective_char_id,action_key,resource,command_id,result,error_code,trace_id,occurred_at)
    VALUES ('${escapeSql(safe.supportSessionId)}','${escapeSql(safe.actorAdminId)}',${safe.effectiveAccountId},${safe.effectiveCharId},'${escapeSql(safe.actionKey)}','${escapeSql(safe.resource)}',${safe.commandId ? `'${escapeSql(safe.commandId)}'` : 'NULL'},'${escapeSql(safe.result)}',${safe.errorCode ? `'${escapeSql(safe.errorCode)}'` : 'NULL'},${safe.traceId ? `'${escapeSql(safe.traceId)}'` : 'NULL'},${safe.occurredAt});`);
}

function supportActionAuditForResponse(response, request, context, decision) {
  if (!context?.supportSessionId || !decision || decision.actionKey === 'read') return;
  response.supportActionAudit = {
    supportSessionId: context.supportSessionId,
    actorAdminId: context.actorAdminId,
    effectiveAccountId: context.accountId,
    effectiveCharId: context.characterId,
    actionKey: decision.actionKey,
    resource: decision.resource,
    traceId: request.headers['x-scenario-trace-id'] ?? null,
    commandId: null,
  };
  response.once('finish', () => {
    const audit = response.supportActionAudit;
    recordSupportActionEvent({
      ...audit,
      result: response.statusCode >= 200 && response.statusCode < 300 ? 'PASS' : 'FAIL',
      errorCode: response.supportActionErrorCode ?? (response.statusCode >= 400 ? `HTTP_${response.statusCode}` : null),
      occurredAt: Date.now(),
    }).catch(() => {});
  });
}

async function recordSupportUsed(context, request) {
  const now = Date.now();
  const key = String(context?.supportSessionId ?? '');
  if (!key || (supportUsedAt.get(key) ?? 0) > now - 30_000) return;
  supportUsedAt.set(key, now);
  await recordSupportSessionEvent({
    eventType: 'SUPPORT_SESSION_USED',
    supportSessionId: key,
    actorAdminId: context.actorAdminId,
    effectiveAccountId: context.accountId,
    effectiveCharId: context.characterId,
    reason: context.reason,
    mode: context.mode,
    createdFrom: context.createdFrom,
    traceId: request.headers['x-scenario-trace-id'] ?? null,
    occurredAt: now,
  }).catch(() => {});
}

function adminActorFromRequest(request) {
  if (isAdminSurfaceHost(request)) return 'CLOUDFLARE_ACCESS_EDGE';
  if (!loopbackRequest(request)) return null;
  const localActor = normalizeSupportActor(process.env.RO_LOCAL_ADMIN_ACTOR_ID);
  const supplied = String(request.headers['x-ro-local-admin-token'] ?? '');
  if (!localActor || !adminTokenGate.allow(clientAddress(request), supplied, process.env.RO_LOCAL_ADMIN_TOKEN))
    return null;
  return localActor;
}


async function assertSupportSessionDispatchActive(request, context) {
  if (!context?.supportSessionId) return;
  const current = supportContextFromAccount(await webAuthSession.sessionAccount(request));
  if (!current || current.supportSessionId !== context.supportSessionId)
    throw new HttpError(403, 'support_session_revoked');
}

function supportContextFromAccount(account) {
  if (!account?.supportSessionId) return null;
  return {
    supportSessionId: account.supportSessionId,
    actorAdminId: account.actorAdminId,
    accountId: account.accountId,
    characterId: account.characterId,
    reason: account.supportReason,
    mode: account.supportMode,
    createdFrom: account.supportCreatedFrom,
    createdAt: account.supportCreatedAt,
    expiresAt: account.supportExpiresAt,
  };
}

async function sessionAccount(request, connect = false) {
  if (!connect) return webAuthSession.sessionAccount(request);
  const account = await webAuthSession.connectAccount(request);
  if (account) {
    await Promise.all([connectionChatCache.connect(account), connectionObservationCache.connect(account),
      discordAccountAuth.requiresAccessCheck ? discordAccountAuth.view(account) : null]);
  }
  return account;
}

// C6: Server Ops / Observatory authorization is owned by the OUTER security
// boundary (reverse proxy / admin-only routing / local control boundary). This
// backend deliberately performs NO second account-level authorization layer.
// `web_account_roles` (migration 010) is UNUSED / NON-AUTHORITATIVE at runtime;
// schema cleanup, if any, is a separate migration.

async function loginOrRegister(username, password, sex, registrationClient, developerRegistration = false, passwordConfirm = undefined) {
  const disabled = passwordAccountRejection({ enabled: passwordLoginEnabled, accountExists: true });
  if (disabled) throw new HttpError(disabled.status, disabled.message, 0, disabled.code);
  if (!accountPattern.test(username))
    throw new Error('帳號需為 4 至 23 個英文字母、數字或底線');
  if (!passwordPattern.test(password))
    throw new Error('密碼需為 8 至 32 個英數字或常用符號');
  const safeUser = escapeSql(username),
    safeSex = sex === 'F' ? 'F' : 'M';
  let output = await sql(
    `SELECT l.account_id,l.user_pass,l.sex,l.state,w.password_salt,w.password_hash FROM login l LEFT JOIN web_accounts w ON w.account_id=l.account_id WHERE l.userid='${safeUser}' LIMIT 2;`,
  );
  let registered = false;
  if (!output) {
    // Password self-registration (G8L-103) needs a matching passwordConfirm and
    // the passwordLoginEnabled switch; nothing is created before both pass. The
    // development side is not rate limited.
    const rejected = passwordAccountRejection({
      enabled: passwordLoginEnabled, accountExists: false, password, passwordConfirm,
    });
    if (rejected) throw new HttpError(rejected.status, rejected.message, 0, rejected.code);
    if (!developerRegistration) {
      try {
        await assertRegistrationAllowed(registrationClient);
      } catch (error) {
        if (!(error instanceof HttpError)) console.error('registration_gate_error', error?.code ?? error?.message);
        throw new HttpError(429, '註冊過於頻繁，請稍後再試', 3600, 'REGISTRATION_RATE_LIMITED');
      }
    }
    const gamePassword = internalGamePassword();
    await sql(
      `INSERT INTO login (userid,user_pass,sex,email,character_slots) VALUES ('${safeUser}','${gamePassword}','${safeSex}','${safeUser}@local.invalid',1);`,
    );
    output = await sql(
      `SELECT l.account_id,l.user_pass,l.sex,l.state,w.password_salt,w.password_hash FROM login l LEFT JOIN web_accounts w ON w.account_id=l.account_id WHERE l.userid='${safeUser}' ORDER BY l.account_id DESC LIMIT 1;`,
    );
    await createWebPassword(Number(output.split('\t')[0]), password);
    registered = true;
  }
  const row = output.split('\t');
  await sql(
    `INSERT IGNORE INTO web_account_flags (account_id,is_test,updated_at) VALUES (${Number(row[0])},${automatedTestAccountPattern.test(username) ? 1 : 0},${Date.now()});`,
  );
  if (Number(row[3] ?? 0) !== 0) throw new Error('帳號目前無法登入');
  if (registered) {
    // The password was accepted while the account was created above.
  } else if (row[4] && row[4] !== 'NULL' && row[5] && row[5] !== 'NULL') {
    const stored = Buffer.from(row[5], 'hex'),
      supplied = await webPasswordDigest(password, row[4]);
    if (stored.length !== supplied.length || !timingSafeEqual(stored, supplied))
      throw new Error('帳號或密碼錯誤');
  } else {
    const stored = Buffer.from(row[1] ?? ''),
      supplied = Buffer.from(password);
    if (stored.length !== supplied.length || !timingSafeEqual(stored, supplied))
      throw new Error('帳號或密碼錯誤');
    const gamePassword = internalGamePassword();
    await createWebPassword(Number(row[0]), password);
    await sql(
      `UPDATE login SET user_pass='${gamePassword}' WHERE account_id=${Number(row[0])};`,
    );
  }
  const token = randomBytes(32).toString('hex'),
    now = Date.now(),
    expires = now + 7 * 86400000;
  await sql(
    `DELETE FROM web_sessions WHERE expires_at<=${now}; INSERT INTO web_sessions (token_hash,account_id,created_at,expires_at) VALUES ('${tokenHash(token)}',${Number(row[0])},${now},${expires}); INSERT INTO web_account_activity (account_id,last_web_login_at,updated_at) VALUES (${Number(row[0])},${now},${now}) ON DUPLICATE KEY UPDATE last_web_login_at=VALUES(last_web_login_at),updated_at=VALUES(updated_at);`,
  );
  return {
    account: { accountId: Number(row[0]), username, sex: row[2] },
    token,
    registered,
  };
}
async function serializedLoginOrRegister(
  username,
  password,
  sex,
  registrationClient,
  developerRegistration = false,
  passwordConfirm = undefined,
) {
  const outcome = await accountGate.run(registrationClient, () =>
    loginOrRegister(username, password, sex, registrationClient, developerRegistration, passwordConfirm),
  );
  if (outcome.busy)
    throw new HttpError(429, '帳號服務忙碌，請稍後再試', 10);
  return outcome.result;
}

// VOLUNTARY_RELEASE (CI-824 2026-10-02, user wording 刪除角色): the player
// re-enters the account password and permanently gives up control. The
// character is not deleted; it becomes a FREE_AGENT that keeps its level,
// items and history. Its char_num moves to 64..127, outside every playable slot
// (Web resolves char_num=0; rAthena lists char_num < MAX_CHARS), so the
// account can create its next character and can never reclaim this one.
// rAthena map saves update by account_id+char_id and never write char_num.
const releasedCharNumBase = 64;
const releasedCharNumMax = 127;
const characterReleaseFailures = new Map();
const pendingCharacterReleases = new Set();
async function accountCharacterReleaseUsed(accountId) {
  return Boolean(
    await sql(`SELECT 1 FROM web_character_releases WHERE account_id=${Number(accountId)} LIMIT 1;`),
  );
}
async function verifyAccountPassword(accountId, password) {
  const output = await sql(
    `SELECT l.user_pass,w.password_salt,w.password_hash FROM login l LEFT JOIN web_accounts w ON w.account_id=l.account_id WHERE l.account_id=${Number(accountId)} LIMIT 1;`,
  );
  if (!output || !password) return false;
  const [legacy, salt, hash] = output.split('\t');
  if (salt && salt !== 'NULL' && hash && hash !== 'NULL') {
    const stored = Buffer.from(hash, 'hex'),
      supplied = await webPasswordDigest(password, salt);
    return stored.length === supplied.length && timingSafeEqual(stored, supplied);
  }
  const stored = Buffer.from(legacy ?? ''),
    supplied = Buffer.from(password);
  return stored.length === supplied.length && timingSafeEqual(stored, supplied);
}
async function stopCharacterActivityForRelease(account, charId) {
  assertHandlerNativeWaitAllowed("stopCharacterActivityForRelease");
  const controller = await readCharacterControllerStatus(account, charId, {
    includeFarmTarget: false,
  });
  if (!controller.available || controller.controller !== SERVER_AGENT_OWNER) return;
  let state = await readAgentStateRow(charId);
  if (!state || state.agentMode === 'PERSISTENT_IDLE') return;
  const stop = await queueOwnershipCommand(account, charId, {
    action: 'stop_farm',
    expectedRevision: Number(state.revision),
  });
  const stopped = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::stopCharacterActivityForRelease::call:waitForResetCommand", "(account,charId,stop.commandId)", "waitForResetCommand", () => waitForResetCommand(account, charId, stop.commandId));
  if (stopped?.status !== 'CONFIRMED')
    throw new HttpError(409, '角色目前無法停止，請稍後再試');
  state = await readAgentStateRow(charId);
  if (!state || state.agentMode !== 'PERSISTENT_IDLE')
    throw new HttpError(409, '角色目前無法停止，請稍後再試');
}
const characterReleaseReauthWindowMs = 10 * 60_000;
async function freshAccountReauth(accountId) {
  const output = await sql(
    `SELECT provider FROM web_account_reauth WHERE account_id=${Number(accountId)} AND verified_at>=${Date.now() - characterReleaseReauthWindowMs} LIMIT 1;`,
  );
  return output || null;
}
// 刪除角色 creates a world-owned FREE_AGENT, so it belongs to the autonomy
// feature set: it needs both Google and Discord linked (user decision
// 2026-10-02) to raise the cost of creating and abandoning characters.
async function accountAutonomyLinked(accountId) {
  const output = await sql(
    `SELECT COUNT(DISTINCT provider) FROM account_external_identity WHERE account_id=${Number(accountId)} AND provider IN ('google','discord');`,
  );
  return Number(output) === 2;
}
async function accountHasPassword(accountId) {
  const output = await sql(
    `SELECT password_salt,password_hash FROM web_accounts WHERE account_id=${Number(accountId)} LIMIT 1;`,
  );
  const [password_salt, password_hash] = (output ?? '').split('\t');
  return hasPasswordCredential({ password_salt, password_hash });
}
// Confirmation: the account password, or for an account without one, a Google
// or Discord re-authentication of the same account within the last 10 minutes.
async function releaseCharacter(account, password) {
  assertHandlerNativeWaitAllowed("releaseCharacter");
  const accountId = Number(account?.accountId),
    charId = Number(account?.characterId);
  if (account?.supportSessionId) throw new HttpError(403, '支援模式不可刪除角色');
  if (!Number.isSafeInteger(charId) || charId <= 0)
    throw new HttpError(409, '尚未建立角色');
  const now = Date.now(),
    failures = characterReleaseFailures.get(accountId);
  if (failures && failures.lockedUntil > now)
    throw new HttpError(429, '刪除嘗試過多，請 15 分鐘後再試');
  if (pendingCharacterReleases.has(accountId))
    throw new HttpError(409, '角色刪除處理中，請稍候');
  pendingCharacterReleases.add(accountId);
  try {
    if (await accountCharacterReleaseUsed(accountId))
      throw new HttpError(409, '每個帳號只能刪除角色一次');
    if (!(await accountAutonomyLinked(accountId)))
      throw new HttpError(403, '刪除角色需要同時綁定 Google 與 Discord');
    const suppliedPassword = String(password ?? '');
    if (!suppliedPassword) {
      if (!(await freshAccountReauth(accountId)))
        throw new HttpError(403, '請重新驗證身分後再刪除角色');
    } else if (!(await verifyAccountPassword(accountId, suppliedPassword))) {
      const previous = failures && failures.lockedUntil === 0 ? failures.count : 0;
      const count = previous + 1;
      characterReleaseFailures.set(accountId, {
        count: count >= 5 ? 0 : count,
        lockedUntil: count >= 5 ? now + 15 * 60_000 : 0,
      });
      throw new HttpError(403, '密碼錯誤');
    }
    characterReleaseFailures.delete(accountId);
    const row = await sql(
      `SELECT char_id,name,class,base_level,char_num FROM \`char\` WHERE char_id=${charId} AND account_id=${accountId} LIMIT 1;`,
    );
    const [, name = '', classId = '0', baseLevel = '1', charNum = ''] = row ? row.split('\t') : [];
    if (!row || Number(charNum) !== 0) throw new HttpError(409, '找不到角色');
    await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::releaseCharacter::call:stopCharacterActivityForRelease", "(account,charId) @try", "stopCharacterActivityForRelease", () => stopCharacterActivityForRelease(account, charId));
    const slot = Number(
      await sql(
        `SELECT COALESCE(MAX(char_num),${releasedCharNumBase - 1})+1 FROM \`char\` WHERE account_id=${accountId} AND char_num>=${releasedCharNumBase};`,
      ),
    );
    if (!Number.isInteger(slot) || slot < releasedCharNumBase || slot > releasedCharNumMax)
      throw new HttpError(409, '角色欄位已滿，無法再放棄角色');
    const releasedAt = Date.now();
    await sql(`START TRANSACTION;
INSERT INTO web_character_releases (char_id,account_id,release_kind,ownership,char_name,class_id,base_level,previous_char_num,released_char_num,released_at)
SELECT ${charId},${accountId},'VOLUNTARY_RELEASE','FREE_AGENT','${escapeSql(name)}',${Number(classId) || 0},${Number(baseLevel) || 1},0,${slot},${releasedAt} FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM web_character_releases WHERE account_id=${accountId} OR char_id=${charId});
UPDATE \`char\` SET char_num=${slot} WHERE char_id=${charId} AND account_id=${accountId} AND char_num=0
  AND EXISTS (SELECT 1 FROM web_character_releases WHERE char_id=${charId} AND account_id=${accountId} AND released_char_num=${slot});
UPDATE web_automation SET desired_running=0,updated_at=${releasedAt} WHERE account_id=${accountId};
DELETE FROM web_account_reauth WHERE account_id=${accountId};
COMMIT;`);
    const verify = await sql(
      `SELECT c.char_num,COALESCE(r.char_id,0) FROM \`char\` c LEFT JOIN web_character_releases r ON r.char_id=c.char_id WHERE c.char_id=${charId} LIMIT 1;`,
    );
    const [releasedNum, ledgerId] = (verify ?? '').split('\t').map(Number);
    if (releasedNum !== slot || ledgerId !== charId) {
      if (await accountCharacterReleaseUsed(accountId) && ledgerId !== charId)
        throw new HttpError(409, '每個帳號只能刪除角色一次');
      throw new HttpError(500, '角色刪除未完成，請聯絡管理員');
    }
    return { characterName: name, ownership: 'FREE_AGENT', releaseKind: 'VOLUNTARY_RELEASE' };
  } finally {
    pendingCharacterReleases.delete(accountId);
  }
}

// rAthena Renewal creation semantics (PACKETVER >= 20120307): all six stats start
// at 1 and the character receives conf start_status_points, which equals
// db/re/statpoint.yml Level 1. Keeping the same 48 makes stat reset
// (pc_resetstate -> statpoint table) consistent with creation. User decision
// 2026-10-02 replaced the former Lv.1 = 0 project rule.
const renewalStartStatusPoints = 48;
const characterNameMaxBytes = 23; // rAthena NAME_LENGTH - 1
const reservedCharacterNames = new Set(['server']); // conf wisp_server_name
const pendingCharacterCreates = new Set();
async function createCharacter(account, name, hair, hairColor, sex) {
  const accountId = Number(account.accountId);
  if (pendingCharacterCreates.has(accountId))
    throw new HttpError(409, '角色建立中，請稍候');
  pendingCharacterCreates.add(accountId);
  try {
    return await createCharacterOnce(account, name, hair, hairColor, sex);
  } finally {
    pendingCharacterCreates.delete(accountId);
  }
}
async function createCharacterOnce(account, name, hair, hairColor, sex) {
  if (account.characterId) throw new Error('此帳號已有角色');
  if (!characterPattern.test(name))
    throw new Error('角色名稱需為 2 至 24 個中英文、數字或底線');
  if (Buffer.byteLength(name, 'utf8') > characterNameMaxBytes)
    throw new Error('角色名稱過長：最多 23 位元組，中文每字算 3 位元組');
  if (reservedCharacterNames.has(name.toLowerCase()))
    throw new Error('角色名稱為系統保留字');
  const existing = await sql(
    `SELECT char_id FROM \`char\` WHERE account_id=${Number(account.accountId)} AND char_num=0 LIMIT 1;`,
  );
  if (existing) throw new Error('此帳號已有角色');
  // G8L-108: every new character is a Novice; the first job is chosen only at World Tree -> 轉職.
  const exists = await sql(
    `SELECT char_id FROM \`char\` WHERE name='${escapeSql(name)}' LIMIT 1;`,
  );
  if (exists) throw new Error('角色名稱已被使用');
  // South Gate spawn, South Gate Kafra save point, and the one-shot direct Auto Farm marker.
  const statements = newCharacterSql({accountId: account.accountId, name, hair, hairColor, sex,
    statusPoints: renewalStartStatusPoints,
    now: Date.now(), escape: escapeSql});
  await sql(statements.slice(0, 2).join('\n'));
  await sql(statements.slice(2).join('\n'));
  return true;
}

// Fresh-Web-character SERVER_AGENT bootstrap. The canonical `claim_agent`
// command owns the ownership transition; this only initializes the canonical
// persistent_agent_state record (default OPENKORE/INACTIVE) when it is absent
// and enrolls the identity in the canonical rollout allowlist. No OpenKore
// worker is required and no ownership field is written directly.
async function bootstrapServerAgentOwnership(account, charId) {
  const id = Number(charId);
  const aid = Number(account.accountId);
  const existing = await readAgentStateRow(id);
  if (!existing) {
    await sql(
      `INSERT IGNORE INTO persistent_agent_state (char_id,account_id,agent_enabled,control_owner,ownership_state,agent_mode,revision,state_version,runtime_state) VALUES (${id},${aid},0,'OPENKORE','OPENKORE','PERSISTENT_IDLE',0,2,'INACTIVE');`,
    );
  }
  await sql(
    `INSERT INTO persistent_agent_rollout_allowlist (account_id,char_id,course_key,enabled) VALUES (${aid},${id},'eden_course_a_v1',1) ON DUPLICATE KEY UPDATE enabled=1;`,
  );
  rolloutGate.allow(aid, id);
  const row = await readAgentStateRow(id);
  const command = await queueOwnershipCommand(account, id, {
    action: 'claim_agent',
    expectedRevision: Number(row?.revision ?? 0),
  });
  return { commandId: command.commandId };
}

async function accountCredentials(accountId) {
  const output = await sql(
    `SELECT userid,user_pass FROM login WHERE account_id=${Number(accountId)} LIMIT 1;`,
  );
  const row = output.split('\t');
  return { username: row[0], password: row[1] };
}

const relevantLogPattern =
  /Map Change|You attack|You use|attacks you|attacking Monster|gained|You are now (?:job )?level|Item Appeared|added to inventory|died|respawn|random route|Moving to|Auto-(?:storaging|selling|buying|storage|sell|buy)|Storage opened|Storage closed|Sold:|Bought:|storage/;
const logProjectionCache = new Map();
const logProjectionPromises = new Map();
const logProjectionSessionCache = new Map();
const logProjectionMetrics = {
  bytesRead: 0,
  fullScans: 0,
  incrementalReads: 0,
};

async function currentWorkerState(id) {
  const folder = join(instancesRoot, id);
  let state;
  try {
    state = JSON.parse(await readFile(join(folder, 'state.json'), 'utf8'));
  } catch {
    return { running: false, startedAt: null, pid: null, stdout: null };
  }
  const pid = Number(state.pid);
  let running = false;
  if (Number.isSafeInteger(pid) && pid > 0) {
    try {
      process.kill(pid, 0);
      running = true;
    } catch {}
  }
  const stdout = String(state.stdout ?? '');
  const normalizedStdout = normalize(stdout);
  const stdoutRelative = relative(folder, normalizedStdout);
  const safeStdout = stdout && !stdoutRelative.startsWith('..') && !isAbsolute(stdoutRelative)
    ? normalizedStdout
    : null;
  return {
    running,
    startedAt: Number(state.startedAt) || null,
    pid: Number.isSafeInteger(pid) && pid > 0 ? pid : null,
    stdout: safeStdout,
  };
}

async function latestWorkerLog(id, worker) {
  if (worker.stdout) {
    const info = await stat(worker.stdout).catch(() => null);
    if (info?.isFile()) return { path: worker.stdout, info };
  }
  const cached = logProjectionCache.get(id);
  if (cached?.path) {
    const info = await stat(cached.path).catch(() => null);
    if (info?.isFile()) return { path: cached.path, info };
  }
  const logs = join(instancesRoot, id, 'logs');
  const files = (await readdir(logs).catch(() => [])).filter((name) =>
    name.endsWith('.out.log'),
  );
  const ranked = await Promise.all(
    files.map(async (name) => ({
      path: join(logs, name),
      info: await stat(join(logs, name)),
    })),
  );
  ranked.sort((a, b) => b.info.mtimeMs - a.info.mtimeMs);
  return ranked[0] ?? null;
}

function newLogProjection(path) {
  return {
    path,
    offset: 0,
    cursor: 0,
    lines: [],
    loot: new Map(),
    visitedTargetMap: false,
    kills: 0,
    deaths: 0,
    baseExpGained: 0,
    jobExpGained: 0,
    liveBase: 0,
    liveJob: 0,
  };
}

function ingestRelevantLogLine(projection, rawLine) {
  const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
  if (!relevantLogPattern.test(line)) return;
  projection.cursor += 1;
  projection.lines.push(line);
  if (projection.lines.length > logProjectionLineLimit)
    projection.lines.splice(
      0,
      projection.lines.length - logProjectionLineLimit,
    );
  const item = line.match(/Item added to inventory: (.+?) \(\d+\) x (\d+)/);
  if (item)
    projection.loot.set(
      item[1],
      (projection.loot.get(item[1]) ?? 0) + Number(item[2]),
    );
  const exp = line.match(/You have gained (\d+)\/(\d+)/);
  if (exp) {
    projection.baseExpGained += Number(exp[1]);
    projection.jobExpGained += Number(exp[2]);
    if (exp[1] !== '0' || exp[2] !== '0') projection.kills += 1;
  }
  if (line.includes('Map Change: prt_fild08'))
    projection.visitedTargetMap = true;
  if (line.includes('You have died')) projection.deaths += 1;
  const baseLevel = line.match(/You are now level (\d+)/);
  if (baseLevel) projection.liveBase = Number(baseLevel[1]);
  const jobLevel = line.match(/You are now job level (\d+)/);
  if (jobLevel) projection.liveJob = Number(jobLevel[1]);
}

async function refreshLogProjectionOnce(id) {
  const worker = await currentWorkerState(id);
  const selected = await latestWorkerLog(id, worker);
  if (!selected)
    return { ...worker, projection: newLogProjection(null) };
  let projection = logProjectionCache.get(id);
  const reset = !projection || projection.path !== selected.path || selected.info.size < projection.offset;
  if (reset) {
    projection = newLogProjection(selected.path);
    logProjectionCache.set(id, projection);
    if (selected.info.size > 0) logProjectionMetrics.fullScans += 1;
  } else if (selected.info.size > projection.offset) {
    logProjectionMetrics.incrementalReads += 1;
  }
  if (selected.info.size > projection.offset) {
    const handle = await openFile(selected.path, 'r');
    try {
      const chunk = Buffer.allocUnsafe(1024 * 1024);
      while (projection.offset < selected.info.size) {
        const length = Math.min(chunk.length, selected.info.size - projection.offset);
        const { bytesRead } = await handle.read(
          chunk,
          0,
          length,
          projection.offset,
        );
        if (!bytesRead) break;
        const lastNewline = chunk.lastIndexOf(10, bytesRead - 1);
        if (lastNewline < 0) break;
        const consumed = lastNewline + 1;
        logProjectionMetrics.bytesRead += consumed;
        const text = chunk.subarray(0, consumed).toString('utf8');
        for (const line of text.split('\n'))
          if (line) ingestRelevantLogLine(projection, line);
        projection.offset += consumed;
      }
    } finally {
      await handle.close();
    }
  }
  return { ...worker, projection };
}

async function refreshLogProjection(id) {
  return await withWebLatencyStage('bridge', async () => {
  const cachedSession = logProjectionSessionCache.get(id);
  if (
    cachedSession &&
    Date.now() - cachedSession.at < OBSERVATION_POLICY.requestCoalescingMs
  )
    return cachedSession.value;
  const pending = logProjectionPromises.get(id);
  if (pending) return await pending;
  const task = refreshLogProjectionOnce(id);
  logProjectionPromises.set(id, task);
  try {
    const value = await task;
    logProjectionSessionCache.set(id, { at: Date.now(), value });
    return value;
  } finally {
    if (logProjectionPromises.get(id) === task)
      logProjectionPromises.delete(id);
  }
  });
}

function logProjectionSummary(projection) {
  return {
    lines: projection.lines.slice(-logProjectionInitialLines),
    visitedTargetMap: projection.visitedTargetMap,
    kills: projection.kills,
    items: [...projection.loot.entries()]
      .map(([name, amount]) => ({ name, amount }))
      .sort((a, b) => b.amount - a.amount),
    deaths: projection.deaths,
    baseExpGained: projection.baseExpGained,
    jobExpGained: projection.jobExpGained,
  };
}
async function currentStatusSnapshot(id, maximumAgeMs = 5_000) {
  // P2-OPENKORE-EXIT-MAINLINE (row 38): OpenKore status.json is not an authority
  // in production. Only authorized isolated/closed-test diagnostics may read it;
  // production resolves SERVER_AGENT state through the Persistent Agent read model.
  if (runtimeMode !== 'isolated-test') return null;
  return await withWebLatencyStage('bridge', async () => {
  const now = Date.now(),
    priorRead = statusSnapshotReadState.get(id),
    cached = statusSnapshotCache.get(id);
  if (
    cached &&
    priorRead &&
    now - priorRead.at < OBSERVATION_POLICY.requestCoalescingMs
  )
    return now - Number(cached.updatedAt) < maximumAgeMs ? cached : null;
  if (priorRead?.pending) {
    const snapshot = await priorRead.pending;
    return snapshot && Date.now() - Number(snapshot.updatedAt) < maximumAgeMs
      ? snapshot
      : null;
  }
  const path = join(instancesRoot, id, 'status.json');
  const pending = (async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const snapshot = JSON.parse(await readFile(path, 'utf8'));
        statusSnapshotCache.set(id, snapshot);
        return snapshot;
      } catch {
        if (attempt < 2)
          await new Promise((resolve) => setTimeout(resolve, 5));
      }
    }
    const fallback = statusSnapshotCache.get(id);
    return fallback ?? null;
  })();
  statusSnapshotReadState.set(id, { at: priorRead?.at ?? 0, pending });
  try {
    const snapshot = await pending;
    return snapshot && Date.now() - Number(snapshot.updatedAt) < maximumAgeMs
      ? snapshot
      : null;
  } finally {
    if (statusSnapshotReadState.get(id)?.pending === pending)
      statusSnapshotReadState.set(id, { at: Date.now(), pending: null });
  }
  });
}

async function queryMapPlayerCount(mapName) {
  const map = String(mapName ?? '').trim();
  if (!map) return 0;
  const now = Date.now();
  const cached = mapPlayerCountCache.get(map);
  if (cached && now - cached.at < 1000) return cached.value;
  if (cached?.pending) return await cached.pending;
  const pending = sql(
    `SELECT COUNT(*) FROM \`char\` WHERE online=1 AND last_map='${escapeSql(map)}';`,
  )
    .then((output) => Number(output || 0))
    .then((value) => {
      mapPlayerCountCache.set(map, { at: Date.now(), value, pending: null });
      return value;
    })
    .catch(() => {
      const value = mapPlayerCountCache.get(map)?.value ?? 0;
      mapPlayerCountCache.set(map, { at: Date.now(), value, pending: null });
      return value;
    });
  mapPlayerCountCache.set(map, {
    at: cached?.at ?? 0,
    value: cached?.value ?? 0,
    pending,
  });
  return await pending;
}

async function withMapPlayerCount(live) {
  if (!live || !Object.hasOwn(live, 'map')) return live;
  return { ...live, mapPlayerCount: await queryMapPlayerCount(live.map) };
}

// A SERVER_AGENT-owned character has no OpenKore worker text log, and the
// The retired combat SSE loader read only that text-log
// projection. The native Event Ledger is delivered through /api/events
// polling, so reporting SSE as ineligible for SERVER_AGENT characters keeps
// the browser on the last-good native combat-log path instead of an empty
// SSE stream. Non-SERVER_AGENT characters keep the rollout decision.
async function combatSseStateForAccount(account, snapshot) {
  const base = await combatSseRollout.state(account?.characterId);
  const characterId = Number(account?.characterId);
  const serverAgentControlled =
    snapshot?.serverAgentReadModel === true ||
    (Number.isSafeInteger(characterId) &&
      characterId > 0 &&
      (await characterIsServerAgentControlled(account)));
  return gateCombatSseForServerAgent(base, serverAgentControlled);
}

async function combatStreamState(account, session, snapshot) {
  const rollout = await combatSseStateForAccount(account, snapshot);
  return {
    ...rollout,
    endpoint: '/api/combat-stream',
    cursor: Number(session?.projection?.cursor ?? 0),
    combatRevision: Number(snapshot?.domainRevisions?.combat ?? 0),
    heartbeatMs: combatSseBroker.heartbeatMs,
    resumeWindowMs: combatSseBroker.resumeWindowMs,
  };
}

// C3-OPS-CONTROL-PLANE: character metadata (origin/role) read path. A missing
// row is UNKNOWN/UNKNOWN. This never inserts and never infers from AID, CID,
// name, SERVER_AGENT allowlist or residency. Metadata freshness is NOT live
// status freshness; liveStateAgeMs comes from persistent_agent_live_status.
const characterMetaFallback = Object.freeze({
  characterOrigin: 'UNKNOWN',
  characterRole: 'UNKNOWN',
});
async function readCharacterMeta(charId) {
  const id = Number(charId);
  if (!Number.isFinite(id) || id <= 0) return { ...characterMetaFallback };
  try {
    const out = await sql(
      `SELECT character_origin,character_role FROM character_meta WHERE char_id=${id} LIMIT 1;`,
    );
    if (!out) return { ...characterMetaFallback };
    const row = String(out).split('\t');
    return {
      characterOrigin: row[0] && row[0] !== 'NULL' ? row[0] : 'UNKNOWN',
      characterRole: row[1] && row[1] !== 'NULL' ? row[1] : 'UNKNOWN',
    };
  } catch {
    return { ...characterMetaFallback };
  }
}

const CHARACTER_ORIGINS = new Set(['PLAYER', 'ADMIN', 'SYSTEM', 'UNKNOWN']);
const CHARACTER_ROLES = new Set(['PRODUCTION', 'CANARY', 'TEST', 'UNKNOWN']);

// ADMIN-only mutation of character_meta. Validated enums only (no free-text
// interpolation). Writes character_meta + character_meta_audit in one MariaDB
// session (START TRANSACTION … COMMIT). Never touches the rAthena char table.
// Operator identity is owned by the outer security boundary, which does not
// pass an app-level operator id. A fixed sentinel is recorded until the columns
// are widened (separate migration) to hold a human-readable operator source.
const SERVER_OPS_OPERATOR_ID = 0;
async function setCharacterMeta(charId, input) {
  const id = Number(charId);
  if (!Number.isFinite(id) || id <= 0) throw new HttpError(400, 'char_id 不合法');
  const origin = input?.characterOrigin;
  const role = input?.characterRole;
  if (origin !== undefined && !CHARACTER_ORIGINS.has(origin))
    throw new HttpError(400, 'character_origin 不合法');
  if (role !== undefined && !CHARACTER_ROLES.has(role))
    throw new HttpError(400, 'character_role 不合法');
  if (origin === undefined && role === undefined)
    throw new HttpError(400, '沒有要修改的欄位');
  const current = await readCharacterMeta(id);
  const nextOrigin = origin ?? current.characterOrigin;
  const nextRole = role ?? current.characterRole;
  const now = Date.now();
  const by = SERVER_OPS_OPERATOR_ID;
  const statements = [
    `INSERT INTO character_meta (char_id,character_origin,character_role,updated_at,updated_by) VALUES (${id},'${nextOrigin}','${nextRole}',${now},${by}) ON DUPLICATE KEY UPDATE character_origin=VALUES(character_origin),character_role=VALUES(character_role),updated_at=VALUES(updated_at),updated_by=VALUES(updated_by);`,
  ];
  if (origin !== undefined && origin !== current.characterOrigin) {
    statements.push(
      `INSERT INTO character_meta_audit (char_id,field,old_value,new_value,changed_at,changed_by) VALUES (${id},'character_origin','${current.characterOrigin}','${origin}',${now},${by});`,
    );
  }
  if (role !== undefined && role !== current.characterRole) {
    statements.push(
      `INSERT INTO character_meta_audit (char_id,field,old_value,new_value,changed_at,changed_by) VALUES (${id},'character_role','${current.characterRole}','${role}',${now},${by});`,
    );
  }
  await sql(`START TRANSACTION;\n${statements.join('\n')}\nCOMMIT;`);
  return {
    charId: id,
    characterOrigin: nextOrigin,
    characterRole: nextRole,
    updatedAt: now,
    updatedBy: by,
  };
}

function parseAdminFarmTargetSource(targetRules) {
  try {
    const parsed = JSON.parse(String(targetRules ?? ''));
    const source = String(parsed?.source ?? parsed?.targetSource ?? '').toUpperCase();
    return ['DEFAULT_POLICY', 'PLAYER_OVERRIDE'].includes(source) ? source : 'UNCLASSIFIED';
  } catch {
    return 'UNCLASSIFIED';
  }
}

function adminFreshness({ resident, online, liveAgeMs }) {
  if (!online && !resident) return 'OFFLINE';
  if (Number.isFinite(liveAgeMs)) {
    if (liveAgeMs <= LIVE_STATUS_MAX_AGE_MS && resident) return 'LIVE';
    if (liveAgeMs > LIVE_STATUS_MAX_AGE_MS) return 'STALE';
  }
  return 'UNKNOWN';
}

const adminActivityEventTypes = Object.freeze([
  'MAP_CHANGED', 'MONSTER_TARGET', 'MONSTER_ATTACK', 'MONSTER_HIT',
  'MONSTER_KILL', 'LOOT_ACQUIRED', 'PLAYER_DEATH',
]);

function adminActivityEvent(row) {
  const columns = String(row).split('\t');
  return {
    charId: Number(columns[0]),
    eventId: Number(columns[1]),
    occurredAt: Number(columns[2]) || null,
    eventType: columns[3] || '',
    map: columns[4] && columns[4] !== 'NULL' ? columns[4] : null,
    facts: persistentLifeFactsFromHex(columns[5]),
    source: columns[6] || null,
  };
}

function buildAdminActivity(events) {
  const byChar = new Map();
  for (const event of events) {
    if (!Number.isSafeInteger(event.charId)) continue;
    const current = byChar.get(event.charId) ?? { events: [] };
    current.events.push(event);
    byChar.set(event.charId, current);
  }
  for (const entry of byChar.values()) {
    entry.events.sort((left, right) => right.occurredAt - left.occurredAt || right.eventId - left.eventId);
    const latest = (type) => entry.events.find((event) => event.eventType === type) ?? null;
    const movement = latest('MAP_CHANGED');
    const combat = entry.events.find((event) => ['MONSTER_TARGET', 'MONSTER_ATTACK', 'MONSTER_HIT', 'MONSTER_KILL', 'LOOT_ACQUIRED'].includes(event.eventType)) ?? null;
    const toMap = movement?.map ?? movement?.facts?.to ?? null;
    entry.lastMovement = movement ? {
      at: movement.occurredAt,
      type: movement.eventType,
      fromMap: movement.facts?.from ?? null,
      fromX: movement.facts?.fromX ?? null,
      fromY: movement.facts?.fromY ?? null,
      toMap,
      toX: movement.facts?.toX ?? null,
      toY: movement.facts?.toY ?? null,
      source: movement.source,
      gap: movement.facts?.fromX === undefined,
    } : null;
    entry.lastCombat = combat ? {
      at: combat.occurredAt,
      eventType: combat.eventType,
      targetId: combat.facts?.entityId ?? combat.facts?.targetId ?? null,
      targetMobId: combat.facts?.mobId ?? null,
      targetName: Number.isSafeInteger(Number(combat.facts?.mobId)) && Number(combat.facts?.mobId) > 0
        ? resolveMonsterDisplayName({ mobId: Number(combat.facts.mobId) }) ?? null
        : null,
      damage: combat.facts?.damage ?? null,
      map: combat.map ?? combat.facts?.map ?? null,
      x: combat.facts?.x ?? null,
      y: combat.facts?.y ?? null,
      source: combat.source,
    } : null;
    entry.lastAttack = latest('MONSTER_ATTACK');
    entry.lastHit = latest('MONSTER_HIT');
    entry.lastKill = latest('MONSTER_KILL');
    entry.lastLoot = latest('LOOT_ACQUIRED');
    entry.lastDeath = latest('PLAYER_DEATH');
    entry.lastRecovery = null;
  }
  return byChar;
}

async function readAdminCharacterActivity(charIds) {
  const ids = [...new Set(charIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (!ids.length) return { available: true, byChar: new Map() };
  try {
    const types = adminActivityEventTypes.map((type) => `'${type}'`).join(',');
    const output = await sql(
      `SELECT char_id,event_id,ROUND(UNIX_TIMESTAMP(occurred_at)*1000),event_type,COALESCE(map,''),HEX(COALESCE(facts,'')),source FROM persistent_life_event WHERE char_id IN (${ids.join(',')}) AND event_type IN (${types}) ORDER BY occurred_at DESC,event_id DESC LIMIT ${Math.max(100, ids.length * 16)};`,
    );
    const events = (output ? output.split(/\r?\n/) : []).filter(Boolean).map(adminActivityEvent);
    return { available: true, byChar: buildAdminActivity(events) };
  } catch (error) {
    if (persistentLifeEventSchemaUnavailable(error)) return { available: false, byChar: new Map() };
    throw error;
  }
}

// ADMIN character roster for the Server Ops surface. Read-only; joins the
// existing char table with PA state/live projections and the factual Event Ledger.
async function listAdminCharacters(limit = 200) {
  const out = await sql(
    `SELECT c.char_id,c.account_id,COALESCE(l.userid,''),c.name,c.class,c.base_level,c.job_level,COALESCE(s.map,c.last_map),c.online,COALESCE(m.character_origin,'UNKNOWN'),COALESCE(m.character_role,'UNKNOWN'),COALESCE(s.resident,0),COALESCE(s.hp,0),COALESCE(s.max_hp,0),COALESCE(s.sp,0),COALESCE(s.max_sp,0),COALESCE(s.zeny,c.zeny,0),COALESCE(s.x,c.last_x,0),COALESCE(s.y,c.last_y,0),COALESCE(c.save_map,''),COALESCE(c.save_x,0),COALESCE(c.save_y,0),COALESCE(s.runtime_phase,''),COALESCE(s.control_owner,''),COALESCE(s.ownership_state,''),COALESCE(s.runtime_state,''),COALESCE(s.agent_mode,''),COALESCE(st.task_type,''),COALESCE(st.task_phase,''),COALESCE(st.last_error_code,''),ROUND(TIMESTAMPDIFF(MICROSECOND,s.updated_at,CURRENT_TIMESTAMP(3))/1000),ROUND(UNIX_TIMESTAMP(s.updated_at)*1000),COALESCE(st.target_map,''),COALESCE(st.target_rules,''),COALESCE(a.last_web_activity_at,0),COALESCE(a.last_web_login_at,0) FROM \`char\` c LEFT JOIN login l ON l.account_id=c.account_id LEFT JOIN character_meta m ON m.char_id=c.char_id LEFT JOIN persistent_agent_live_status s ON s.char_id=c.char_id LEFT JOIN persistent_agent_state st ON st.char_id=c.char_id LEFT JOIN web_account_activity a ON a.account_id=c.account_id ORDER BY c.char_id ASC LIMIT ${Number(limit)};`,
  );
  if (!out) return [];
  const rows = String(out)
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const r = line.split('\t');
      const liveAge = r[30] && r[30] !== 'NULL' ? Number(r[30]) : null;
      const resident = r[11] === '1';
      const online = r[8] === '1';
      const classId = Number(r[4]);
      return {
        charId: Number(r[0]),
        accountId: Number(r[1]),
        accountName: r[2] || '',
        name: r[3],
        classId,
        jobName: resolveJobName(classId),
        jobMappingSource: JOB_MAPPING_SOURCE,
        baseLevel: Number(r[5]),
        jobLevel: Number(r[6]),
        map: r[7],
        online,
        characterOrigin: r[9] || 'UNKNOWN',
        characterRole: r[10] || 'UNKNOWN',
        resident,
        hp: Number(r[12]),
        maxHp: Number(r[13]),
        sp: Number(r[14]),
        maxSp: Number(r[15]),
        zeny: Number(r[16]),
        x: Number(r[17]),
        y: Number(r[18]),
        saveMap: r[19] || '',
        saveX: Number(r[20]),
        saveY: Number(r[21]),
        runtimePhase: r[22] || '',
        controlOwner: r[23] || '',
        ownershipState: r[24] || '',
        runtimeState: r[25] || '',
        agentMode: r[26] || '',
        taskType: r[27] || '',
        taskPhase: r[28] || '',
        lastErrorCode: r[29] || '',
        liveAgeMs: Number.isFinite(liveAge) ? liveAge : null,
        updatedAt: Number(r[31]) || null,
        farmTarget: r[32] || '',
        farmTargetSource: parseAdminFarmTargetSource(r[33]),
        lastWebActivityAt: Number(r[34]) || 0,
        lastWebLoginAt: Number(r[35]) || 0,
        freshness: adminFreshness({ resident, online, liveAgeMs: liveAge }),
      };
    });
  const activity = await readAdminCharacterActivity(rows.map((row) => row.charId));
  return rows.map((row) => ({
    ...row,
    activitySourceStatus: activity.available ? 'AVAILABLE' : 'UNAVAILABLE',
    lastRecovery: null,
    ...((activity.byChar.get(row.charId) ?? {})),
  }));
}

// --- ADMIN character agent controls (啟動角色自主 / 啟動掛機) ---------------
// Reuses the existing SERVER_AGENT claim_agent activation and start_farm
// command surface. The admin path NEVER creates a Web session, never spawns
// OpenKore and never writes ownership/agent fields directly — rAthena remains
// the only executor. The pure transition rules live in admin-agent-control.mjs
// so the transport, UI and tests share one decision.
const ADMIN_ACTIVATION_DEADLINE_MS = 90_000;
const ADMIN_ACTIVATION_POLL_MS = 1_500;
const adminAgentOperationLocks = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readAdminCharacterIdentity(charId) {
  const id = Number(charId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'char_id 不合法');
  const out = await sql(
    `SELECT account_id,online,COALESCE(name,'') FROM \`char\` WHERE char_id=${id} LIMIT 1;`,
  );
  if (!out) throw new HttpError(404, 'character_not_found');
  const row = out.split('\t');
  const accountId = Number(row[0]);
  if (!Number.isSafeInteger(accountId) || accountId <= 0)
    throw new HttpError(404, 'character_not_found');
  return { charId: id, accountId, online: row[1] === '1', name: row[2] || '' };
}

async function readAdminAgentSnapshot(charId) {
  const [stateRow, live] = await Promise.all([
    readAgentStateRow(charId),
    readPersistentAgentLiveStatusView(charId),
  ]);
  return { stateRow, live };
}

function adminAgentStatusPayload(charId, snapshot) {
  const stateRow = snapshot?.stateRow ?? null;
  const live = snapshot?.live ?? null;
  return {
    charId: Number(charId),
    controlOwner: stateRow?.controlOwner ?? null,
    ownershipState: stateRow?.ownershipState ?? null,
    agentEnabled: Boolean(stateRow?.agentEnabled),
    agentMode: stateRow?.agentMode ?? null,
    runtimeState: stateRow?.runtimeState ?? null,
    lastCommandId: stateRow?.lastCommandId ?? null,
    lastErrorCode: stateRow?.lastErrorCode ?? null,
    resident: Boolean(live?.resident),
    liveFresh: Boolean(live?.fresh),
    liveAgeMs: Number.isFinite(live?.ageMs) ? live.ageMs : null,
  };
}

// Ensure the character is a live SERVER_AGENT resident. Direct when already
// resident; otherwise queue the existing claim_agent activation and wait for the
// authoritative resident flag. Never proceeds past an explicit blocker.
async function ensureAdminServerAgentAutonomy(charId) {
  const identity = await readAdminCharacterIdentity(charId);
  const account = { accountId: identity.accountId, characterId: identity.charId };
  let snapshot = await readAdminAgentSnapshot(identity.charId);
  let decision = decideActivation({
    stateRow: snapshot.stateRow,
    live: snapshot.live,
    characterOnline: identity.online,
  });
  if (decision.phase === AGENT_PHASE.BLOCKED)
    return { ok: false, blocker: decision.blocker, account, snapshot, activated: false, alreadyResident: false, claimCommand: null };
  if (decision.phase === AGENT_PHASE.RESIDENT)
    return { ok: true, blocker: null, account, snapshot, activated: false, alreadyResident: true, claimCommand: null };

  let claimCommand = null;
  if (decision.phase === AGENT_PHASE.CLAIM) {
    // Existing activation/claim/resident mechanism (idempotent): initializes
    // the canonical persistent_agent_state row + rollout allowlist, then queues
    // claim_agent. No ownership field is written directly here.
    const queued = await bootstrapServerAgentOwnership(account, identity.charId);
    claimCommand = queued?.commandId ?? null;
  }

  snapshot = await readAdminAgentSnapshot(identity.charId);
  decision = decideActivation({ stateRow: snapshot.stateRow, live: snapshot.live });
  if (decision.phase === AGENT_PHASE.RESIDENT)
    return { ok: true, blocker: null, account, snapshot, activated: Boolean(claimCommand), alreadyResident: false, claimCommand };
  return { ok: false, blocker: 'resident_not_confirmed', account, snapshot, activated: Boolean(claimCommand), alreadyResident: false, claimCommand };
}

async function runAdminAgentAutonomy(charId) {
  const result = await ensureAdminServerAgentAutonomy(charId);
  return {
    ok: result.ok,
    charId: Number(charId),
    action: 'autonomy',
    phase: result.ok ? 'confirmed' : 'failed',
    activated: Boolean(result.activated),
    alreadyResident: Boolean(result.alreadyResident),
    command: result.claimCommand ? { commandId: result.claimCommand, action: 'claim_agent' } : null,
    blocker: result.blocker ?? null,
    agent: adminAgentStatusPayload(charId, result.snapshot),
  };
}

// Start farm for an admin-selected character. Activation first (reusing the
// autonomy path); if activation fails, the farm command is never sent. A
// missing farm target is an explicit blocker — the admin path does NOT use the
// web canonical fallback, so the player's persisted target stays authoritative.
async function runAdminAgentFarm(charId) {
  assertHandlerNativeWaitAllowed("runAdminAgentFarm");
  const id = Number(charId);
  const activation = await ensureAdminServerAgentAutonomy(id);
  const base = {
    charId: id,
    action: 'farm',
    activated: Boolean(activation.activated),
    alreadyResident: Boolean(activation.alreadyResident),
  };
  if (!activation.ok)
    return {
      ...base,
      ok: false,
      phase: 'activating',
      alreadyFarming: false,
      relocation: false,
      target: null,
      command: null,
      blocker: activation.blocker ?? 'activation_failed',
      agent: adminAgentStatusPayload(id, activation.snapshot),
    };
  const controller = await readCharacterControllerStatus(activation.account, id, {
    includeFarmTarget: true,
    allowFarmTargetFallback: false,
  });
  if (!controller.available)
    return {
      ...base,
      ok: false,
      phase: 'starting',
      alreadyFarming: false,
      relocation: false,
      target: null,
      command: null,
      blocker: controller.unavailableReason ?? 'agent_status_unavailable',
      agent: adminAgentStatusPayload(id, await readAdminAgentSnapshot(id)),
    };
  const decision = decideFarmStart({
    resident: true,
    startFarmAllowed: controller.actions.startFarm,
    startFarmBlocker: controller.actionBlockers.startFarm ?? null,
    farmTarget: controller.farmTarget ?? null,
  });
  if (decision.decision === FARM_DECISION.ALREADY_FARMING)
    return {
      ...base,
      ok: true,
      phase: 'confirmed',
      alreadyFarming: true,
      relocation: false,
      target: controller.farmTarget ?? null,
      command: null,
      blocker: null,
      agent: adminAgentStatusPayload(id, await readAdminAgentSnapshot(id)),
    };
  if (decision.decision === FARM_DECISION.BLOCKED)
    return {
      ...base,
      ok: false,
      phase: 'starting',
      alreadyFarming: false,
      relocation: false,
      target: controller.farmTarget ?? null,
      command: null,
      blocker: decision.blocker,
      agent: adminAgentStatusPayload(id, await readAdminAgentSnapshot(id)),
    };
  const dispatched = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::runAdminAgentFarm::call:queueCanaryAutomation", "(activation.account,controller,{action:'start',})", "queueCanaryAutomation", () => queueCanaryAutomation(activation.account, controller, {
    action: 'start',
  }));
  return {
    ...base,
    ok: true,
    phase: 'confirmed',
    alreadyFarming: false,
    relocation: Boolean(dispatched?.policy),
    target: controller.farmTarget ?? null,
    command: dispatched?.command ?? null,
    blocker: null,
    agent: adminAgentStatusPayload(id, await readAdminAgentSnapshot(id)),
  };
}

function runAdminAgentAction(charId, action) {
  assertHandlerNativeWaitAllowed("runAdminAgentAction");
  return action === 'autonomy'
    ? runAdminAgentAutonomy(charId)
    : withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::runAdminAgentAction::call:runAdminAgentFarm", "(charId) @:(action==='autonomy')", "runAdminAgentFarm", () => runAdminAgentFarm(charId));
}

// C3-OPS-CONTROL-PLANE: the ONLY lifecycle control path. It shells the
// canonical ro-stack.ps1; it never spawns login/char/map directly. MariaDB and
// the Dashboard control plane are never targeted by stop/restart.
const roStackScriptPath = join(root, 'ops', 'ro-stack', 'ro-stack.ps1');
async function runStackLifecycle(action) {
  try {
    const { stdout, stderr } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', roStackScriptPath, action],
      { cwd: root, windowsHide: true, timeout: 180_000 },
    );
    return { ok: true, output: String(stdout ?? '').trim(), stderr: String(stderr ?? '').trim() };
  } catch (error) {
    return {
      ok: false,
      output: String(error?.stdout ?? '').trim(),
      stderr: String(error?.stderr ?? error?.message ?? '').trim(),
      exitCode: Number.isFinite(Number(error?.code)) ? Number(error.code) : null,
    };
  }
}

const STACK_LIFECYCLE_STATES = new Set([
  'ALREADY_RUNNING',
  'ALREADY_STOPPED',
  'STARTING',
  'STOPPING',
  'RESTARTING',
  'STOPPED',
  'STOP_FAILED',
  'RESTART_SUCCESS',
  'RESTART_FAILED',
  'LIFECYCLE_BUSY',
]);
function parseStackLifecycleState(output) {
  const lines = String(output ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (const line of lines) {
    const token = line.split(/\s+/)[0];
    if (STACK_LIFECYCLE_STATES.has(token)) return token;
  }
  return null;
}

async function queryCharacter(accountId) {
  const output = await sql(
    `SELECT c.char_id,c.name,c.class,c.sex,c.hair,c.hair_color,c.base_level,c.job_level,c.base_exp,c.job_exp,c.zeny,c.str,c.agi,c.vit,c.\`int\`,c.dex,c.luk,c.hp,c.max_hp,c.sp,c.max_sp,c.status_point,c.skill_point,c.last_map,c.last_x,c.last_y,c.online,j.value FROM \`char\` c LEFT JOIN char_reg_str j ON j.char_id=c.char_id AND j.\`key\`='terminal_target_job$' AND j.\`index\`=0 WHERE c.account_id=${Number(accountId)} AND c.char_num=0 LIMIT 1;`,
  );
  if (!output) return null;
  const row = output.split('\t'),
    n = (i) => Number(row[i] ?? 0);
  const meta = await readCharacterMeta(row[0]);
  return {
    charId: n(0),
    name: row[1],
    classId: n(2),
    sex: row[3],
    hair: n(4),
    hairColor: n(5),
    baseLevel: n(6),
    jobLevel: n(7),
    baseExp: n(8),
    jobExp: n(9),
    zeny: n(10),
    str: n(11),
    agi: n(12),
    vit: n(13),
    int: n(14),
    dex: n(15),
    luk: n(16),
    hp: n(17),
    maxHp: n(18),
    sp: n(19),
    maxSp: n(20),
    statusPoint: n(21),
    skillPoint: n(22),
    map: row[23],
    x: n(24),
    y: n(25),
    online: row[26] === '1',
    targetJob: row[27] && row[27] !== 'NULL' ? row[27] : null,
    characterOrigin: meta.characterOrigin,
    characterRole: meta.characterRole,
  };
}

async function queryClassRanking(classId) {
  const normalizedClassId = Number(classId);
  if (!rankingClassIds.has(normalizedClassId))
    throw new HttpError(400, '尚未開放此職業排行榜');
  const now = Date.now();
  const cached = rankingCache.get(normalizedClassId);
  if (cached && now - cached.generatedAt < rankingCacheDurationMs)
    return cached;
  const output = await sql(
    `SELECT c.char_id,c.name,c.class,c.base_level,c.job_level,c.sex,c.hair,c.hair_color,c.clothes_color,c.body
    FROM \`char\` c
    JOIN login l ON l.account_id=c.account_id
    JOIN web_accounts w ON w.account_id=c.account_id
    LEFT JOIN web_account_flags f ON f.account_id=c.account_id
    WHERE c.class=${normalizedClassId}
      AND c.delete_date=0
      AND l.state=0
      AND l.group_id=0
      AND COALESCE(f.is_test,0)=0
    ORDER BY c.base_level DESC,c.job_level DESC,c.base_exp DESC,c.job_exp DESC,c.char_id ASC
    LIMIT 100;`,
  );
  const rows = output ? output.split(/\r?\n/) : [];
  const equipmentByCharacter = await queryEquipmentForCharacters(
    rows.map((line) => Number(line.split('\t')[0])),
  );
  const entries = rows.length
    ? rows.map((line, index) => {
        const row = line.split('\t');
        const charId = Number(row[0]);
        return {
          rank: index + 1,
          name: row[1],
          classId: Number(row[2]),
          baseLevel: Number(row[3]),
          jobLevel: Number(row[4]),
          appearance: {
            sex: row[5] === 'F' ? 'F' : 'M',
            hair: Number(row[6] ?? 1),
            hairColor: Number(row[7] ?? 0),
            clothesColor: Number(row[8] ?? 0),
            body: Number(row[9] ?? 0),
          },
          equipment: equipmentByCharacter.get(charId) ?? [],
        };
      })
    : [];
  const result = { classId: normalizedClassId, generatedAt: now, entries };
  rankingCache.set(normalizedClassId, result);
  return result;
}

const renewalNoviceQuests = Object.freeze([
  { id: 21001, title: '逃離沉船', place: '沉船船艙' },
  { id: 7471, title: '初次相遇', place: '漂流島' },
  { id: 21008, title: '第一次戰鬥', place: '漂流島' },
  { id: 7472, title: '新世界的第一步', place: '伊斯魯得島' },
  { id: 7473, title: '清涼飲料', place: '伊斯魯得島' },
  { id: 4269, title: '新生學院報到', place: '克里圖拉學院' },
]);

async function queryOnboardingProgress(charId) {
  const [questOutput, graduationOutput, classOutput, stageOutput, retired] =
    await Promise.all([
      sql(
        `SELECT quest_id,state,count1,count2,count3 FROM quest WHERE char_id=${Number(charId)} AND quest_id IN (${renewalNoviceQuests.map((quest) => quest.id).join(',')});`,
      ),
      sql(
        `SELECT value FROM char_reg_num WHERE char_id=${Number(charId)} AND \`key\`='terminal_academy_graduated' AND \`index\`=0 LIMIT 1;`,
      ),
      sql(
        `SELECT \`class\` FROM \`char\` WHERE char_id=${Number(charId)} LIMIT 1;`,
      ),
      sql(
        `SELECT value FROM char_reg_num WHERE char_id=${Number(charId)} AND \`key\`='terminal_onboarding_stage' AND \`index\`=0 LIMIT 1;`,
      ),
      noviceOnboardingRetired(charId),
    ]);
  const alreadyFirstJob = Number(classOutput || 0) > 0;
  const rows = new Map(
    questOutput
      ? questOutput.split(/\r?\n/).map((line) => {
          const [id, state, count1, count2, count3] = line
            .split('\t')
            .map(Number);
          return [id, { state, counts: [count1, count2, count3] }];
        })
      : [],
  );
  const quests = renewalNoviceQuests.map((quest) => {
    const row = rows.get(quest.id);
    return {
      ...quest,
      status:
        alreadyFirstJob || row?.state === 2
          ? 'complete'
          : row
            ? 'active'
            : 'locked',
      counts: row?.counts ?? [0, 0, 0],
    };
  });
  quests.push({
    id: 'graduation',
    title: '一轉結業',
    place: '克里圖拉學院',
    status:
      alreadyFirstJob || Number(graduationOutput || 0) > 0
        ? 'complete'
        : 'locked',
    counts: [0, 0, 0],
  });
  const activeIndex = quests.findIndex((quest) => quest.status === 'active');
  const nextIndex = quests.findIndex((quest) => quest.status === 'locked');
  const onboardingStage = Number(stageOutput || 0);
  const graduated = alreadyFirstJob || Number(graduationOutput || 0) > 0;
  const checkpoint =
    alreadyFirstJob || graduated || onboardingStage >= 3
      ? 'FIRST_JOB_READY'
      : onboardingStage >= 2
        ? 'ACADEMY_TRANSPORTED'
        : onboardingStage >= 1
          ? 'ONBOARDING_STARTED'
          : 'WEB_CHARACTER_CREATED';
  return {
    source: '遊戲伺服器任務資料',
    quests,
    currentIndex: activeIndex >= 0 ? activeIndex : nextIndex,
    // A retired character has no onboarding to run: report complete so no client starts one.
    complete: retired || quests.every((quest) => quest.status === 'complete'),
    retired,
    graduated,
    stage: onboardingStage,
    checkpoint,
  };
}

// G8L-108 (PC: REMOVE_FIRST_JOB_INTENT_FROM_CHARACTER_CREATE): the novice quest flow and the
// creation-time first-job intent are retired for every character. Historical terminal_target_job$
// rows stay in the database but are ignored: no onboarding, AUTO_QUEST or automatic job change, and
// the first job is chosen only at World Tree -> 轉職 (Native rule table, Base/Job Lv 10).
async function noviceOnboardingRetired(_charId) {
  return true;
}

// Native CP2/CP3 Quest Sequence projection (read-only). Web consumes it; it
// never executes. The tables arrive with migration 011, so until then this
// honestly reports unavailable instead of fabricating progress.
async function readQuestSequenceProjection(charId) {
  const id = Number(charId);
  const tableCount = Number(
    (await sql(
      `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('persistent_agent_live_quest_sequence','persistent_agent_quest_checkpoint');`,
    )) || 0,
  );
  if (tableCount < 2)
    return { available: false, reason: 'migration_011_pending', projection: null, checkpoint: null };
  let projection = null;
  const rows = await sql(
    `SELECT sequence_id,root_step_index,step_index,frame_depth,status,COALESCE(blocked_reason,''),checkpoint_at,last_transition_at,ROUND(TIMESTAMPDIFF(MICROSECOND,updated_at,CURRENT_TIMESTAMP(3))/1000) FROM persistent_agent_live_quest_sequence WHERE char_id=${id} LIMIT 1;`,
  );
  if (rows) {
    const [
      sequenceId, rootStepIndex, stepIndex, frameDepth, status, blockedReason,
      checkpointAt, lastTransitionAt, ageMs,
    ] = rows.split('\t');
    projection = {
      sequenceId,
      rootStepIndex: Number(rootStepIndex),
      stepIndex: Number(stepIndex),
      frameDepth: Number(frameDepth),
      status,
      blockedReason: blockedReason || null,
      checkpointAt: Number(checkpointAt) || null,
      lastTransitionAt: Number(lastTransitionAt) || null,
      ageMs: Number(ageMs) || 0,
    };
  }
  let checkpoint = null;
  const checkpointRows = await sql(
    `SELECT sequence_id,status,COALESCE(blocked_reason,''),updated_at FROM persistent_agent_quest_checkpoint WHERE char_id=${id} LIMIT 1;`,
  );
  if (checkpointRows) {
    const [sequenceId, status, blockedReason, updatedAt] = checkpointRows.split('\t');
    checkpoint = {
      sequenceId,
      status,
      blockedReason: blockedReason || null,
      updatedAt,
    };
  }
  return { available: true, projection, checkpoint };
}

const edenEquipment12Quests = Object.freeze({
  7128: {
    objective: '前往夢羅克南東方綠洲',
    nextAction: '與 Talking Dog 對話',
  },
  7129: { mobId: 1009, mobName: 'Condor', goal: 10 },
  7130: { mobId: 1107, mobName: 'Baby Desert Wolf', goal: 10 },
  7131: { mobId: 1001, mobName: 'Scorpion', goal: 5 },
  7132: { objective: '沙漠訓練完成', nextAction: `返回 ${edenInstructorName()} 回報` },
});
const edenEquipment12Rewards = Object.freeze([
  { itemId: 5583, name: 'Eden Team Hat I' },
  { itemId: 2560, name: 'Eden Team Manteau I' },
  { itemId: 2456, name: 'Eden Team Boots I' },
  { itemId: 15009, name: 'Eden Team Uniform I' },
]);
const edenEquipment26Quests = Object.freeze({
  7138: {
    objective: '前往斐揚洞穴入口',
    nextAction: '與 Eden Member Karl 對話',
  },
  7139: { mobId: 1076, mobName: 'Skeleton', goal: 15 },
  7140: { mobId: 1031, mobName: 'Poporing', goal: 10 },
  7141: {
    objective: '幽靈洞穴訓練完成',
    nextAction: `返回 ${edenInstructorName()} 回報`,
  },
});
const edenEquipment26Rewards = Object.freeze([
  { itemId: 1747, name: 'Eden Bow I' },
  { itemId: 2457, name: 'Eden Team Boots II' },
  { itemId: 15010, name: 'Eden Team Uniform II' },
]);
const edenEquipment40Quests = Object.freeze({
  7147: { objective: '前往獸人村據點', nextAction: '與 Eden Member Hooksha 對話' },
  7148: { mobId: 1686, mobName: 'Orc Baby', goal: 10 },
  7149: { mobId: 1023, mobName: 'Orc Warrior', goal: 10 },
  7150: { mobId: 1273, mobName: 'Orc Lady', goal: 10 },
  7151: { objective: '獸人村訓練完成', nextAction: `返回 ${edenInstructorName()} 回報` },
});
const edenEquipment40Rewards = Object.freeze([
  { itemId: 2458, name: 'Eden Team Boots III' },
  { itemId: 15011, name: 'Eden Team Uniform III' },
]);
const edenMilestones = Object.freeze([
  { id: 'member', title: '加入伊甸園', minimumLevel: 1, implemented: true },
  {
    id: 'equipment12',
    title: 'Lv.12 裝備訓練',
    minimumLevel: 12,
    implemented: true,
  },
  {
    id: 'equipment26',
    title: 'Lv.26 裝備訓練',
    minimumLevel: 26,
    implemented: true,
  },
  {
    id: 'equipment40',
    title: 'Lv.40 裝備訓練',
    minimumLevel: 40,
    implemented: true,
  },
]);

async function queryEdenProgress(charId, baseLevel = 0) {
  const [
    markOutput,
    progressOutput,
    equipmentRecordOutput,
    questOutput,
    rewardOutput,
  ] = await Promise.all([
    sql(
      `SELECT COALESCE(SUM(amount),0) FROM inventory WHERE char_id=${Number(charId)} AND nameid IN (6219,22508);`,
    ),
    sql(
      `SELECT value FROM char_reg_num WHERE char_id=${Number(charId)} AND \`key\`='para_suv01' AND \`index\`=0 LIMIT 1;`,
    ),
    sql(
      `SELECT value FROM char_reg_num WHERE char_id=${Number(charId)} AND \`key\`='para_suv02' AND \`index\`=0 LIMIT 1;`,
    ),
    sql(
      `SELECT quest_id,state,count1,count2,count3 FROM quest WHERE char_id=${Number(charId)} AND quest_id IN (7128,7129,7130,7131,7132,7138,7139,7140,7141,7147,7148,7149,7150,7151);`,
    ),
    sql(
      `SELECT nameid,SUM(amount) FROM inventory WHERE char_id=${Number(charId)} AND nameid IN (${[...edenEquipment12Rewards, ...edenEquipment26Rewards, ...edenEquipment40Rewards].map((item) => item.itemId).join(',')}) GROUP BY nameid;`,
    ),
  ]);
  const member = Number(markOutput || 0) > 0;
  const trainingStage = Number(progressOutput || 0);
  const equipmentRecord = Number(equipmentRecordOutput || 0);
  const questStates = new Map(
    questOutput
      ? questOutput.split(/\r?\n/).map((line) => {
          const [questId, state, count1, count2, count3] = line
            .split('\t')
            .map(Number);
          return [questId, { state, counts: [count1, count2, count3] }];
        })
      : [],
  );
  const rewardAmounts = new Map(
    rewardOutput
      ? rewardOutput.split(/\r?\n/).map((line) => line.split('\t').map(Number))
      : [],
  );
  const reward = edenEquipment12Rewards.map((item) => ({
    ...item,
    name: localizedItemName(item.itemId, item.name),
    amount: Number(rewardAmounts.get(item.itemId) || 0),
  }));
  const reward26 = edenEquipment26Rewards.map((item) => ({
    ...item,
    name: localizedItemName(item.itemId, item.name),
    amount: Number(rewardAmounts.get(item.itemId) || 0),
  }));
  const reward40 = edenEquipment40Rewards.map((item) => ({
    ...item,
    name: localizedItemName(item.itemId, item.name),
    amount: Number(rewardAmounts.get(item.itemId) || 0),
  }));
  const currentQuestId = [7128, 7129, 7130, 7131, 7132].find((questId) =>
    questStates.has(questId),
  );
  const questDefinition = edenEquipment12Quests[currentQuestId];
  const dbProgress = questDefinition?.mobId
    ? {
        mobId: questDefinition.mobId,
        mobName: questDefinition.mobName,
        count: Number(questStates.get(currentQuestId)?.counts?.[0] || 0),
        goal: questDefinition.goal,
        source: 'MariaDB quest',
      }
    : null;
  const rewardComplete = reward.every((item) => item.amount > 0);
  const rewardComplete26 = reward26.slice(1).every((item) => item.amount > 0);
  const rewardComplete40 = reward40.every((item) => item.amount > 0);
  const completionStages = Object.freeze({
    member: member,
    equipment12:
      trainingStage === 12 || equipmentRecord === 1 || rewardComplete,
    equipment26: trainingStage >= 23,
    equipment40: trainingStage >= 38,
  });
  const milestones = edenMilestones.map((milestone) => {
    if (milestone.id === 'member')
      return {
        ...milestone,
        status: member ? 'complete' : 'available',
        currentObjective: member
          ? '已取得伊甸園徽章'
          : `向 ${edenSecretaryName()} 辦理入團`,
        nextAction: member ? '可進行裝備訓練' : '雙擊後自動前往伊甸園總部',
        canReport: false,
        reward: [
          { itemId: 22508, name: localizedItemName(22508, 'Eden Group Mark') },
        ],
      };
    if (milestone.id === 'equipment40') {
      const questIds = [7147, 7148, 7149, 7150, 7151];
      const milestoneQuestId = questIds.find((questId) => questStates.has(questId));
      const milestoneQuest = edenEquipment40Quests[milestoneQuestId];
      const progress = milestoneQuest?.mobId
        ? {
            mobId: milestoneQuest.mobId,
            mobName: milestoneQuest.mobName,
            count: Number(questStates.get(milestoneQuestId)?.counts?.[0] || 0),
            goal: milestoneQuest.goal,
            source: 'MariaDB quest',
          }
        : null;
      const complete = completionStages.equipment40 || rewardComplete40;
      const active = trainingStage >= 24 && trainingStage < 38;
      const available = Number(baseLevel) >= 40 && trainingStage === 23;
      return {
        ...milestone,
        status: complete
          ? 'complete'
          : active
            ? 'active'
            : available
              ? 'available'
              : 'locked',
        questId: milestoneQuestId || 7147,
        questState: milestoneQuestId
          ? (questStates.get(milestoneQuestId)?.state ?? null)
          : null,
        currentObjective: complete
          ? '第三套伊甸園裝備已領取'
          : milestoneQuest?.mobId
            ? `擊殺 ${milestoneQuest.mobName}`
            : milestoneQuest?.objective || 'Base Lv.40 以上可補做獸人村訓練',
        progress,
        nextAction: complete
          ? '無'
          : progress
            ? progress.count >= progress.goal
              ? '返回 Eden Member Hooksha 回報'
              : '前往 gef_fild10 完成擊殺'
            : milestoneQuest?.nextAction || `向 ${edenInstructorName()} 接取任務`,
        canReport:
          milestoneQuestId === 7151 ||
          Boolean(progress && progress.count >= progress.goal),
        reward: reward40,
      };
    }

    const isEquipment26 = milestone.id === 'equipment26';
    const definitions = isEquipment26
      ? edenEquipment26Quests
      : edenEquipment12Quests;
    const questIds = isEquipment26
      ? [7138, 7139, 7140, 7141]
      : [7128, 7129, 7130, 7131, 7132];
    const milestoneQuestId = questIds.find((questId) =>
      questStates.has(questId),
    );
    const milestoneQuest = definitions[milestoneQuestId];
    const milestoneProgress = milestoneQuest?.mobId
      ? {
          mobId: milestoneQuest.mobId,
          mobName: milestoneQuest.mobName,
          count: Number(questStates.get(milestoneQuestId)?.counts?.[0] || 0),
          goal: milestoneQuest.goal,
          source: 'MariaDB quest',
        }
      : null;
    const milestoneComplete = isEquipment26
      ? completionStages.equipment26 || rewardComplete26
      : completionStages.equipment12 || rewardComplete;
    let status = 'locked';
    if (milestoneComplete) status = 'complete';
    else if (isEquipment26 && trainingStage >= 13 && trainingStage < 23)
      status = 'active';
    else if (!isEquipment26 && trainingStage > 0 && trainingStage < 12)
      status = 'active';
    else if (
      isEquipment26 &&
      Number(baseLevel) >= 26 &&
      [0, 12].includes(trainingStage)
    )
      status = 'available';
    else if (
      !isEquipment26 &&
      Number(baseLevel) >= 12 &&
      trainingStage === 0
    )
      status = 'available';
    let currentObjective = isEquipment26
      ? 'Base Lv.26 後可進行幽靈洞穴訓練'
      : 'Base Lv.12 後可進行沙漠訓練';
    let nextAction = member
      ? `向 ${edenInstructorName()} 接取任務`
      : `先加入伊甸園，再向 ${edenInstructorName()} 接取任務`;
    let canReport = false;
    if (milestoneComplete) {
      currentObjective = isEquipment26
        ? '第二套伊甸園裝備已領取'
        : '第一套伊甸園裝備已領取';
      nextAction = '無';
    } else if (!isEquipment26 && trainingStage >= 13) {
      currentObjective = '已進入 Lv.26 訓練，第一套裝備未曾領取';
      nextAction = '完成 Lv.26 訓練並領取第二套裝備';
    } else if (
      (!isEquipment26 && trainingStage === 11) ||
      (isEquipment26 && trainingStage === 22)
    ) {
      currentObjective = '訓練回報完成，裝備待領取';
      nextAction = '向 Administrator Michael 領取裝備';
      canReport = true;
    } else if (milestoneQuestId && milestoneQuest) {
      currentObjective = milestoneQuest.mobId
        ? `擊殺 ${milestoneQuest.mobName}`
        : milestoneQuest.objective;
      nextAction = milestoneQuest.mobId
        ? milestoneProgress.count >= milestoneProgress.goal
          ? isEquipment26
            ? '返回 Eden Member Karl 回報'
            : '返回 Talking Dog 回報'
          : isEquipment26
            ? '前往 pay_dun00 完成擊殺'
            : '前往 moc_fild11 完成擊殺'
        : milestoneQuest.nextAction;
      canReport =
        milestoneQuestId === (isEquipment26 ? 7141 : 7132) ||
        Boolean(
          milestoneProgress &&
          milestoneProgress.count >= milestoneProgress.goal,
        );
    }
    return {
      ...milestone,
      status,
      questId: milestoneQuestId || (isEquipment26 ? 7138 : 7128),
      questState: milestoneQuestId
        ? (questStates.get(milestoneQuestId)?.state ?? null)
        : null,
      currentObjective,
      progress: milestoneProgress,
      nextAction,
      canReport,
      reward: isEquipment26 ? reward26 : reward,
    };
  });
  return {
    source: '遊戲伺服器伊甸園資料',
    member,
    trainingStage,
    equipmentRecord,
    rewardComplete,
    rewardComplete26,
    rewardComplete40,
    questStates: Object.fromEntries(questStates),
    milestones,
  };
}

const equipmentCatalog = {
  1201: { aegisName: 'Knife_', name: '短劍 [3]' },
  1202: { aegisName: 'Knife_', name: '短劍 [4]' },
  1243: { aegisName: 'Knife_', name: '初學者笨拙短劍' },
  1381: { aegisName: 'N_Battle_Axe', name: '新手專用戰斧' },
  1545: { aegisName: 'N_Mace', name: '新手專用鐵錘' },
  1639: { aegisName: 'N_Rod', name: '新手專用手杖 [3]' },
  1702: { aegisName: 'Bow_', name: '弓 [3]' },
  1742: { aegisName: 'N_Composite_Bow', name: '新手專用坎普茲弓 [3]' },
  2101: { aegisName: 'Guard_', name: '鐵盾' },
  2102: { aegisName: 'Guard_', name: '鐵盾 [1]' },
  2112: { aegisName: 'Novice_Guard', name: '新手鐵盾' },
  2301: { aegisName: 'Cotton_Shirt', name: '棉襯衫' },
  2302: { aegisName: 'Cotton_Shirt', name: '棉襯衫 [1]' },
  2352: { aegisName: 'Novice_Plate', name: '新手忍服' },
  2414: { aegisName: 'Novice_Boots', name: '新手便鞋' },
  2510: { aegisName: 'Novice_Hood', name: '新手斗篷' },
  2456: { aegisName: 'Para_Team_Boots1', name: '伊甸園短靴 I' },
  2560: { aegisName: 'Para_Team_Manteau', name: '伊甸園斗篷' },
  5055: { aegisName: 'Novice_Egg_Cap', name: '新手蛋殼帽' },
  5583: { aegisName: 'Para_Team_Hat', name: '伊甸園圓帽' },
  13100: { aegisName: 'Six_Shooter', name: '六輪發手槍' },
  13101: { aegisName: 'Six_Shooter', name: '六輪發手槍 [1]' },
  15009: { aegisName: 'Para_Team_Uniform1', name: '伊甸園制服 I' },
  18730: { aegisName: 'Cryptura_Academy_Hat', name: '克里圖拉學院帽' },
  13041: { aegisName: 'Knife_', name: '新手專用笨拙短劍' },
  13415: { aegisName: 'N_Falchion', name: '新手專用圓月刀' },
};
const inventoryCatalog = {
  501: { aegisName: 'Red_Potion', name: '紅色藥水', category: 'consumable' },
  507: { aegisName: 'Red_Herb', name: '紅色藥草', category: 'consumable' },
  511: { aegisName: 'Green_Herb', name: '綠色藥草', category: 'consumable' },
  512: { aegisName: 'Apple', name: '蘋果', category: 'consumable' },
  569: { aegisName: 'Novice_Potion', name: '新手藥水', category: 'consumable' },
  515: { aegisName: 'Carrot', name: '紅蘿蔔', category: 'consumable' },
  517: { aegisName: 'Meat', name: '肉', category: 'consumable' },
  582: { aegisName: 'Orange', name: '柳橙', category: 'consumable' },
  601: { aegisName: 'Wing_Of_Fly', name: '蒼蠅翅膀', category: 'consumable' },
  602: { aegisName: 'Wing_Of_Butterfly', name: '蝴蝶翅膀', category: 'consumable' },
  705: { aegisName: 'Clover', name: '三葉幸運草', category: 'etc' },
  909: { aegisName: 'Jellopy', name: '傑勒比結晶', category: 'etc' },
  904: { aegisName: 'Scorpion_Tail', name: '蠍子尾巴', category: 'etc' },
  914: { aegisName: 'Fluff', name: '柔毛', category: 'etc' },
  915: { aegisName: 'Chrysalis', name: '蛹殼', category: 'etc' },
  916: { aegisName: 'Feather_Of_Birds', name: '羽毛', category: 'etc' },
  917: { aegisName: 'Talon', name: '鳥指甲', category: 'etc' },
  919: { aegisName: 'Animal_Skin', name: '動物外皮', category: 'etc' },
  924: { aegisName: 'Powder_Of_Butterfly', name: '蝴蝶粉末', category: 'etc' },
  935: { aegisName: 'Shell', name: '硬殼', category: 'etc' },
  938: { aegisName: 'Sticky_Mucus', name: '黏稠液體', category: 'etc' },
  943: { aegisName: 'Solid_Shell', name: '堅硬外皮', category: 'etc' },
  949: { aegisName: 'Feather', name: '羽毛', category: 'etc' },
  1002: { aegisName: 'Iron_Ore', name: '鐵礦石', category: 'etc' },
  1010: { aegisName: 'Phracon', name: '強化武器金屬-級數一', category: 'etc' },
  1201: { aegisName: 'Knife_', name: '短劍 [3]', category: 'equipment' },
  1202: { aegisName: 'Knife_', name: '短劍 [4]', category: 'equipment' },
  1243: {
    aegisName: 'Knife_',
    name: '初學者笨拙短劍',
    category: 'equipment',
  },
  1381: {
    aegisName: 'N_Battle_Axe',
    name: '新手專用戰斧',
    category: 'equipment',
  },
  1545: { aegisName: 'N_Mace', name: '新手專用鐵錘', category: 'equipment' },
  1639: { aegisName: 'N_Rod', name: '新手專用手杖 [3]', category: 'equipment' },
  1702: { aegisName: 'Bow_', name: '弓 [3]', category: 'equipment' },
  1742: {
    aegisName: 'N_Composite_Bow',
    name: '新手專用坎普茲弓 [3]',
    category: 'equipment',
  },
  2101: { aegisName: 'Guard_', name: '鐵盾', category: 'equipment' },
  2102: { aegisName: 'Guard_', name: '鐵盾 [1]', category: 'equipment' },
  2112: { aegisName: 'Novice_Guard', name: '新手鐵盾', category: 'equipment' },
  2301: { aegisName: 'Cotton_Shirt', name: '棉襯衫', category: 'equipment' },
  2302: { aegisName: 'Cotton_Shirt', name: '棉襯衫 [1]', category: 'equipment' },
  2352: { aegisName: 'Novice_Plate', name: '新手忍服', category: 'equipment' },
  2414: { aegisName: 'Novice_Boots', name: '新手便鞋', category: 'equipment' },
  2510: { aegisName: 'Novice_Hood', name: '新手斗篷', category: 'equipment' },
  2456: { aegisName: 'Para_Team_Boots1', name: '伊甸園短靴 I', category: 'equipment' },
  2560: { aegisName: 'Para_Team_Manteau', name: '伊甸園斗篷', category: 'equipment' },
  5055: {
    aegisName: 'Novice_Egg_Cap',
    name: '新手蛋殼帽',
    category: 'equipment',
  },
  6593: {
    aegisName: 'Cryptura_Hair_Coupon',
    name: '克里圖拉髮型券',
    category: 'etc',
  },
  5583: { aegisName: 'Para_Team_Hat', name: '伊甸園圓帽', category: 'equipment' },
  18730: {
    aegisName: 'Cryptura_Academy_Hat',
    name: '克里圖拉學院帽',
    category: 'equipment',
  },
  7060: {
    aegisName: 'Warp_Free_Ticket',
    name: '卡普拉傳送點 免費利用券',
    category: 'etc',
  },
  12004: {
    aegisName: 'Arrow_Container',
    name: '箭矢筒',
    category: 'consumable',
  },
  12008: {
    aegisName: 'Fire_Arrow_Container',
    name: '火箭矢筒',
    category: 'consumable',
  },
  12009: {
    aegisName: 'Silver_Arrow_Container',
    name: '銀箭矢筒',
    category: 'consumable',
  },
  13100: { aegisName: 'Six_Shooter', name: '六輪發手槍', category: 'equipment' },
  13101: { aegisName: 'Six_Shooter', name: '六輪發手槍 [1]', category: 'equipment' },
  13200: { aegisName: 'Bullet', name: '子彈', category: 'equipment' },
  15009: { aegisName: 'Para_Team_Uniform1', name: '伊甸園制服 I', category: 'equipment' },
  22508: { aegisName: 'Para_Team_Mark_', name: '伊甸園徽章', category: 'consumable' },
  23484: { aegisName: 'Firstaid_Box_5', name: '急救箱', category: 'consumable' },
  13041: {
    aegisName: 'Knife_',
    name: '新手專用笨拙短劍',
    category: 'equipment',
  },
  13415: {
    aegisName: 'N_Falchion',
    name: '新手專用圓月刀',
    category: 'equipment',
  },
  4006: { aegisName: 'Lunatic_Card', name: '瘋兔卡片', category: 'card' },
};
function indexedCatalogEntry(itemId) {
  const resolved = resolveItemAsset(itemId);
  // Classification comes from the authoritative rAthena equipment index, which
  // also covers items that have no asset-verified icon yet. Only fully unknown
  // items (no classification and no asset) are treated as absent.
  const classified =
    resolved.category === 'equipment' || resolved.equipment === true;
  if (resolved.assetStatus === 'missing' && !classified) return null;
  return {
    aegisName: resolved.aegisName ?? null,
    name: resolved.name,
    category: resolved.category ?? (classified ? 'equipment' : 'etc'),
    slots: Number(resolved.slots ?? 0),
    equipLocations: resolved.equipLocations ?? [],
  };
}
function catalogEntry(itemId) {
  return inventoryCatalog[itemId] ?? equipmentCatalog[itemId] ?? indexedCatalogEntry(itemId);
}
// G8L-211 P-INVHYDRATE: catalog facts of one item id (not job dependent), the one rule for /api/state rows
// (serverAgentInventoryItems), the push read model and the bag slots of pushed frames (the stream broker adds them, so a
// full alone draws the bag). No catalog equip mask (undefined): the worn mask stands in (nativeSlot, serverAgentInventoryItems).
function inventoryItemFacts(itemId) {
  const known = catalogEntry(itemId), resolved = resolveItemAsset(itemId);
  return {category: known?.category ?? 'etc', name: localizedItemName(itemId, known?.name), aegisName: known?.aegisName ?? null,
    equipTarget: resolved?.equipMask, slotCount: Number(resolved?.slots ?? known?.slots ?? 0),
    equipLocations: resolved?.equipLocations ?? known?.equipLocations ?? []};
}
const noviceOnlyEquipmentIds = new Set([1243, 2112, 2352, 2414, 2510, 5055]);
const noviceEquipmentJobIds = new Set([0, 23, 4190]);
function equipmentRestriction(itemId, jobId, identified = true) {
  if (!identified) return '此裝備尚未鑑定';
  if (
    noviceOnlyEquipmentIds.has(Number(itemId)) &&
    !noviceEquipmentJobIds.has(Number(jobId))
  )
    return '限定初心者／超級初心者使用';
  return '';
}
const equipSlots = [
  [1024, 'costumeHeadTop'],
  [2048, 'costumeHeadMid'],
  [4096, 'costumeHeadLow'],
  [8192, 'costumeGarment'],
  [256, 'headTop'],
  [512, 'headMid'],
  [1, 'headLow'],
  [2, 'rightHand'],
  [4, 'garment'],
  [8, 'accessoryRight'],
  [16, 'armor'],
  [32, 'leftHand'],
  [64, 'shoes'],
  [128, 'accessoryLeft'],
];
function equipmentSlot(mask) {
  return (
    equipSlots.find(([bit]) => (Number(mask) & bit) !== 0)?.[1] ?? 'unknown'
  );
}
async function queryEquipment(charId) {
  const output = await sql(
    `SELECT nameid,equip,amount,refine FROM inventory WHERE char_id=${Number(charId)} AND equip<>0 ORDER BY equip,nameid;`,
  );
  if (!output) return [];
  return output.split(/\r?\n/).map((line) => {
    const row = line.split('\t'),
      itemId = Number(row[0]),
      known = equipmentCatalog[itemId] ?? indexedCatalogEntry(itemId);
    return {
      itemId,
      equipMask: Number(row[1]),
      slot: equipmentSlot(row[1]),
      amount: Number(row[2]),
      refine: Number(row[3]),
      aegisName: known?.aegisName ?? null,
      name: localizedItemName(itemId, known?.name),
    };
  });
}

async function queryEquipmentForCharacters(charIds) {
  const ids = [...new Set(charIds.map(Number).filter(Number.isSafeInteger))];
  const byCharacter = new Map(ids.map((charId) => [charId, []]));
  if (!ids.length) return byCharacter;
  const output = await sql(
    `SELECT char_id,nameid,equip,amount,refine FROM inventory WHERE char_id IN (${ids.join(',')}) AND equip<>0 ORDER BY char_id,equip,nameid;`,
  );
  if (!output) return byCharacter;
  for (const line of output.split(/\r?\n/)) {
    const row = line.split('\t');
    const charId = Number(row[0]);
    const itemId = Number(row[1]);
    const known = equipmentCatalog[itemId] ?? indexedCatalogEntry(itemId);
    byCharacter.get(charId)?.push({
      itemId,
      equipMask: Number(row[2]),
      slot: equipmentSlot(row[2]),
      amount: Number(row[3]),
      refine: Number(row[4]),
      aegisName: known?.aegisName ?? null,
      name: localizedItemName(itemId, known?.name),
    });
  }
  return byCharacter;
}
async function queryInventory(charId) {
  const output = await sql(
    `SELECT nameid,amount,equip,identify,refine,card0,card1,card2,card3 FROM inventory WHERE char_id=${Number(charId)} ORDER BY nameid;`,
  );
  if (!output) return [];
  return output.split(/\r?\n/).map((line) => {
    const row = line.split('\t'),
      itemId = Number(row[0]),
      known = catalogEntry(itemId),
      resolved = resolveItemAsset(itemId);
    return {
      itemId,
      amount: Number(row[1]),
      equipped: Number(row[2]) !== 0,
      identified: row[3] === '1',
      refine: Number(row[4]),
      slots: Number(resolved?.slots ?? 0),
      cardIds: row.slice(5, 9).map(Number).filter(Number.isFinite),
      aegisName: known?.aegisName ?? null,
      name: localizedItemName(itemId, known?.name),
      category: known?.category ?? 'etc',
    };
  });
}

function mergeLiveInventory(items, derived, jobId = 0) {
  const liveItems = derived?.inventory ?? [];
  if (!liveItems.length)
    return items.map((item) => {
      const equipRestriction = equipmentRestriction(
        item.itemId,
        jobId,
        item.identified,
      );
      return {
        ...item,
        binId: null,
        inventoryIndex: null,
        inventoryGeneration: null,
        usable: false,
        equippable: item.category === 'equipment',
        canEquip: item.category === 'equipment' && !equipRestriction,
        equipRestriction,
        mergeable: item.category === 'card',
      };
    });
  const stored = [...items];
  return liveItems.map((live) => {
    const index = stored.findIndex((item) => item.itemId === live.itemId),
      fallback = index >= 0 ? stored.splice(index, 1)[0] : null,
      known = catalogEntry(live.itemId),
      category =
        known?.category ??
        (live.mergeable
          ? 'card'
          : live.equippable
            ? 'equipment'
            : live.usable
              ? 'consumable'
              : 'etc');
    const identified = live.identified ?? fallback?.identified ?? true,
      equipRestriction = equipmentRestriction(live.itemId, jobId, identified);
    return {
      itemId: Number(live.itemId),
      itemKey: String(live.itemKey ?? ''),
      amount: Number(live.amount),
      equipped: Boolean(live.equipped),
      equipMask: Number(live.equipMask ?? 0),
      equipTarget: Number(live.equipTarget ?? 0),
      itemType: Number(live.itemType ?? -1),
      weaponType: String(live.weaponType ?? ''),
      identified,
      refine: Number(live.refine ?? fallback?.refine ?? 0),
      slots: Number(live.slotCount ?? fallback?.slots ?? 0),
      cardIds: Array.isArray(live.cardIds)
        ? live.cardIds.map((cardId) => Number(cardId)).filter(Number.isFinite)
        : fallback?.cardIds ?? [],
      aegisName: known?.aegisName ?? fallback?.aegisName ?? null,
      name: localizedItemName(
        live.itemId,
        known?.name ?? live.name ?? fallback?.name,
      ),
      category,
      binId: live.binId == null ? null : Number(live.binId),
      inventoryIndex: Number.isInteger(live.inventoryIndex)
        ? live.inventoryIndex
        : null,
      inventoryGeneration:
        live.inventoryGeneration != null
          ? Number(live.inventoryGeneration)
          : null,
      usable: Boolean(live.usable),
      equippable: Boolean(live.equippable),
      canEquip: Boolean(live.equippable) && !equipRestriction,
      equipRestriction,
      mergeable: Boolean(live.mergeable),
    };
  });
}

function liveEquipment(items) {
  return items
    .filter((item) => item.equipped && item.category === 'equipment')
    .map((item) => ({
      binId: item.binId,
      itemKey: item.itemKey,
      inventoryIndex: item.inventoryIndex ?? null,
      inventoryGeneration: item.inventoryGeneration ?? null,
      itemId: item.itemId,
      equipMask: item.equipMask,
      equipTarget: item.equipTarget,
      slot: equipmentSlot(item.equipMask || item.equipTarget),
      amount: item.amount,
      refine: item.refine,
      aegisName: item.aegisName,
      name: item.name,
    }));
}

function findInventoryEntry(entries, key, bin, index) {
  if (!Array.isArray(entries)) return null;
  if (/^[a-f0-9]+$/i.test(key))
    return entries.find((entry) => entry.itemKey === key) ?? null;
  if (Number.isInteger(index) && index >= 0)
    return entries.find((entry) => entry.inventoryIndex === index) ?? null;
  return entries.find((entry) => entry.binId === bin) ?? null;
}

async function queueItemAction(account, input) {
  assertHandlerNativeWaitAllowed("queueItemAction");
  const action = String(input.action ?? ''),
    binId = Number(input.binId),
    requestedItemKey = String(input.itemKey ?? ''),
    requestedIndex = Number(input.inventoryIndex),
    hasIndexIdentity = Number.isInteger(requestedIndex) && requestedIndex >= 0,
    allowed = new Set(['use', 'equip', 'unequip', 'card']);
  if (
    !allowed.has(action) ||
    (!/^[a-f0-9]+$/i.test(requestedItemKey) &&
      (!Number.isInteger(binId) || binId < 0) &&
      !hasIndexIdentity)
  )
    throw new HttpError(400, '無效的道具操作', 0, '', 'invalid');
  const id = instanceId(account.accountId),
    // For SERVER_AGENT characters the authoritative snapshot (and therefore the
    // authoritative inventory identity) comes from the read model, not from
    // OpenKore status.json.
    snapshot = await currentCharacterLiveSnapshot(account, id),
    item = findInventoryEntry(
      snapshot?.inventory,
      requestedItemKey,
      binId,
      requestedIndex,
    );
  if (!item) throw new HttpError(400, '遊戲伺服器尚未同步此道具', 0, '', 'refused');
  const serverAgent = snapshot?.serverAgentReadModel === true;
  // P2-OPENKORE-EXIT-MAINLINE: normal production no longer writes OpenKore .cmd
  // for item actions (use/equip/unequip/card). A SERVER_AGENT snapshot uses the
  // native primitives below; a legacy OPENKORE controller is refused.
  if (!serverAgent && runtimeMode !== 'isolated-test')
    throw new HttpError(409, 'LEGACY_OPENKORE_MIGRATION_REQUIRED', 0, '', 'refused');
  if (action === 'card') {
    const targetBinId = Number(input.targetBinId),
      requestedTargetKey = String(input.targetItemKey ?? ''),
      requestedTargetIndex = Number(input.targetInventoryIndex),
      hasTargetIndex =
        Number.isInteger(requestedTargetIndex) && requestedTargetIndex >= 0,
      target = findInventoryEntry(
        snapshot?.inventory,
        requestedTargetKey,
        targetBinId,
        hasTargetIndex ? requestedTargetIndex : Number.NaN,
      );
    if (serverAgent) {
      // Authoritative SERVER_AGENT card insert: the card row and the target
      // equipment row are both rAthena inventory identities and the native
      // pc_insert_card path decides compatibility, slot and result.
      if (
        !Number.isInteger(item.inventoryIndex) ||
        !target ||
        !Number.isInteger(target.inventoryIndex) ||
        item.inventoryIndex === target.inventoryIndex
      )
        throw new HttpError(503, '背包資料尚未就緒，請稍後再試', 0, 'INVENTORY_INDEX_UNAVAILABLE', 'refused');
      const charId = Number(account.characterId);
      const inventoryGeneration = Number.isSafeInteger(
        Number(input.inventoryGeneration),
      )
        ? Number(input.inventoryGeneration)
        : Number(item.inventoryGeneration ?? 0);
      return await queueOwnershipCommand(account, charId, {
        action: 'card_insert',
        expectedRevision: STATE_REVISION,
        commandId: input.commandId,
        cardItemId: Number(item.itemId),
        cardInventoryIndex: Number(item.inventoryIndex),
        targetItemId: Number(target.itemId),
        targetInventoryIndex: Number(target.inventoryIndex),
        inventoryGeneration,
      });
    }
    const cardDefinition = resolveItemAsset(item.itemId);
    const targetDefinition = target ? resolveItemAsset(target.itemId) : null;
    const allowedLocations = new Set(cardDefinition?.equipLocations ?? []);
    const targetLocations = targetDefinition?.equipLocations ?? [];
    const targetSlots = Number(targetDefinition?.slots ?? target?.slotCount ?? 0);
    const occupiedSlots = (target?.cardIds ?? [])
      .filter((cardId) => Number(cardId) > 0 && ![254, 255].includes(Number(cardId))).length;
    const compatibleLocation = targetLocations.some((location) => allowedLocations.has(location));
    if (
      !item.mergeable ||
      cardDefinition?.category !== 'card' ||
      !target?.equippable ||
      !compatibleLocation ||
      targetSlots <= occupiedSlots
    )
      throw new HttpError(400, '卡片或裝備狀態不符', 0, '', 'refused');
    const itemArgument = /^[a-f0-9]+$/i.test(String(item.itemKey ?? ''))
      ? `id:${item.itemKey}`
      : String(item.binId);
    const targetArgument = /^[a-f0-9]+$/i.test(String(target.itemKey ?? ''))
      ? `id:${target.itemKey}`
      : String(target.binId);
    return await queueCharacterCommand(
      account,
      'card',
      `${itemArgument},${targetArgument}`,
      validateCharacterCommandRevision(
        input,
        snapshot,
        'inventory',
        account.characterId,
      ),
    );
  }
  if (!serverAgent && action === 'use' && !item.usable)
    throw new HttpError(400, '此道具無法使用', 0, '', 'refused');
  const equipRestriction = equipmentRestriction(
    item.itemId,
    snapshot.jobId,
    item.identified,
  );
  if (action === 'equip' && equipRestriction) throw new HttpError(400, equipRestriction, 0, '', 'refused');
  if (action === 'equip' && (!item.equippable || item.equipped))
    throw new HttpError(400, '此裝備目前無法穿上', 0, '', 'refused');
  if (action === 'unequip' && !item.equipped)
    throw new HttpError(400, '此裝備目前未穿戴', 0, '', 'refused');
  if (serverAgent && action === 'use') {
    // Authoritative SERVER_AGENT item use: rAthena inventory index + generation,
    // executed by native pc_useitem over persistent_agent_command. Native
    // restrictions remain authoritative; the Web only names the row.
    // P-IR-0: wings are refused while supplying, before the 602 Stop below, so the supply
    // continuation is never cancelled (I-27). Same check as the button layer (supply-travel-guard.js).
    if (isSupplyTravelItemBlocked(item.itemId, snapshot?.runtimePhase, snapshot?.supplyPhase, snapshot?.supplyFlowOwns))
      throw new HttpError(409, SUPPLY_TRAVEL_BLOCKED_TEXT, 0, 'SUPPLY_IN_PROGRESS', 'refused');
    if (!Number.isInteger(item.inventoryIndex))
      throw new HttpError(503, '背包資料尚未就緒，請稍後再試', 0, 'INVENTORY_INDEX_UNAVAILABLE', 'refused');
    const charId = Number(account.characterId);
    if (Number(item.itemId) === 602 && !farmOperations.owns(charId)) {
      const controller = await readCharacterControllerStatus(account, charId, { includeFarmTarget: false });
      const persisted = await readPersistedRelocation(account.accountId);
      if (controller.agentMode !== 'PERSISTENT_IDLE' || pendingRelocations.has(charId) ||
          relocationRequests.has(charId) || persisted?.targetMap) {
        const result = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueItemAction::call:queueCanaryAutomation", "(account,controller,{action:'stop'}) @if(serverAgent&&action==='u)>if(Number(item.itemId)===60)>if(controller.agentMode!==')", "queueCanaryAutomation", () => queueCanaryAutomation(account, controller, { action: 'stop' }));
        if (result.command) {
          const stopped = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueItemAction::call:waitForResetCommand", "(account,charId,result.command.commandId) @if(serverAgent&&action==='u)>if(Number(item.itemId)===60)>if(controller.agentMode!==')>if(result.command)", "waitForResetCommand", () => waitForResetCommand(account, charId, result.command.commandId));
          if (stopped?.status !== 'CONFIRMED')
            throw new HttpError(409, stopped?.reasonCode || 'BUTTERFLY_STOP_UNCONFIRMED');
        }
      }
      // Re-read inventory and revision after Stop; the original caller identity
      // is retained and Native still decides whether the item can be used.
      return farmOperations.run(charId, () => withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueItemAction::call:queueItemAction", "(account,input) @if(serverAgent&&action==='u)>if(Number(item.itemId)===60)", "queueItemAction", () => queueItemAction(account, input)), { allowStopped: true });
    }
    // G8L-211 P-ASYNC-Q: a use takes the push mirror revision (no state-row read). The one exception is a use inside this
    // character's farm fence, i.e. the Butterfly Wing re-entry right after its confirmed Stop: that Stop moved the revision a
    // moment ago and Native compares the whole revision, so the state row is read as before (P-ASYNC-4 replaces the
    // whole path with one use_item{stopFarm:true}, N-STOPFIRST-b).
    let expectedRevision = STATE_REVISION;
    if (farmOperations.owns(charId)) {
      const stateRow = await readAgentStateRow(charId);
      if (!stateRow) throw new Error('SERVER_AGENT 狀態不可用');
      expectedRevision = Number(stateRow.revision);
    }
    const inventoryGeneration = Number.isSafeInteger(
      Number(input.inventoryGeneration),
    )
      ? Number(input.inventoryGeneration)
      : Number(item.inventoryGeneration ?? 0);
    return await queueOwnershipCommand(account, charId, {
      action: 'use_item',
      expectedRevision,
      commandId: input.commandId,
      itemId: Number(item.itemId),
      inventoryIndex: Number(item.inventoryIndex),
      inventoryGeneration,
    });
  }
  if (serverAgent && (action === 'equip' || action === 'unequip')) {
    // Authoritative SERVER_AGENT equipment path: rAthena inventory index +
    // generation, executed by the Persistent Agent over persistent_agent_command.
    // No OpenKore status export supplies the identity here.
    if (!Number.isInteger(item.inventoryIndex))
      throw new HttpError(503, '背包資料尚未就緒，請稍後再試', 0, 'INVENTORY_INDEX_UNAVAILABLE', 'refused');
    const charId = Number(account.characterId);
    return await queueOwnershipCommand(
      account,
      charId,
      {
        action: action === 'equip' ? 'equip_item' : 'unequip_item',
        expectedRevision: STATE_REVISION,
        commandId: input.commandId,
      },
      {
        itemId: Number(item.itemId),
        inventoryIndex: Number(item.inventoryIndex),
        // Preserve the caller-observed generation when supplied so the
        // map-server can reject a stale Web action; fall back to the snapshot's
        // generation (server-resolved) otherwise.
        inventoryGeneration: Number.isSafeInteger(
          Number(input.inventoryGeneration),
        )
          ? Number(input.inventoryGeneration)
          : Number(item.inventoryGeneration ?? 0),
      },
    );
  }
  const itemArgument = /^[a-f0-9]+$/i.test(String(item.itemKey ?? ''))
    ? `id:${item.itemKey}`
    : String(item.binId);
  return await queueCharacterCommand(
    account,
    action,
    itemArgument,
    validateCharacterCommandRevision(
      input,
      snapshot,
      'inventory',
      account.characterId,
    ),
  );
}

// G8L-239 emotes: session-bound social_emotion PA command + Native emotion receipts (emotion-contract.mjs).
const submitEmotion = createEmotionSubmit({ readCapability: readPublicChatCapability, enforceRateLimit: enforceSocialRateLimit, queueCommand: queueOwnershipCommand, newCommandId: randomUUID, HttpError, serverAgentOwner: SERVER_AGENT_OWNER }),
  withEmotionFeed = createEmotionFeed({ sql, decodeHexText, windowMinutes: PUBLIC_CHAT_WINDOW_MINUTES });
const allowedSocialChannels = new Set([
  'public',
  'private',
  'party',
  'guild',
  'clan',
  'battleground',
  'map',
  'global',
  'trade',
  'support',
  'ally',
]);
const socialTargetPattern = /^[\p{L}\p{N}_ ]{2,24}$/u;
const allowedFirstJobs = new Set([
  'swordman',
  'mage',
  'archer',
  'acolyte',
  'merchant',
  'thief',
  'supernovice',
  'taekwon',
  'gunslinger',
  'ninja',
]);
const allowedFirstJobIds = new Set([1, 2, 3, 4, 5, 6, 21, 23, 24, 25, 4046]);
const renewalStartPoints = Object.freeze([
  { map: 'iz_int', x: 18, y: 26 },
  { map: 'iz_int01', x: 18, y: 26 },
  { map: 'iz_int02', x: 18, y: 26 },
  { map: 'iz_int03', x: 18, y: 26 },
  { map: 'iz_int04', x: 18, y: 26 },
]);
// G8L-108: saveFirstJobTarget (the only terminal_target_job$ writer) was removed with the
// retired creation-time first-job intent. Historical rows are only read, never written.
function enforceSocialRateLimit(accountId, action) {
  const key = `${accountId}:${action}`,
    now = Date.now(),
    previous = socialRateLimits.get(key) ?? 0,
    wait = action === 'voice' ? 3000 : action.startsWith('chat') ? 800 : 1100;
  if (now - previous < wait) throw new Error('訊息發送過快');
  socialRateLimits.set(key, now);
}
// G8L-71 authoritative Player public chat. The session names the actor; the
// server reads the current revision and queues one social_public PA command.
// Native rAthena accepts or rejects it; no optimistic success is produced here.
const connectionObservationCache = createConnectionObservationCache({
  load: async account => {
    const [world, onboarding, edenProgress, questRuntime, persistentAgentRollout, reset] = await Promise.all([
      publicWorldHealth(),
      account.characterId ? queryOnboardingProgress(account.characterId) : null,
      account.characterId ? queryEdenProgress(account.characterId) : null,
      account.characterId ? readQuestRuntimeForAccount(account) : null,
      account.characterId ? readEdenCourseARollout(sql, account.accountId, account.characterId) : null,
      account.characterId ? readCharacterResetCooldowns(account.characterId) : null,
    ]);
    return {world, onboarding, edenProgress, questRuntime, persistentAgentRollout, reset};
  },
  state: id => pushReadModel.state(id), reset: id => pushReadModel.reset(id),
});
const connectionChatCache = createConnectionChatCache({
  load: async account => {
    const [stateRow, liveStatus] = await Promise.all([
      readAgentStateRow(Number(account.characterId)), readPersistentAgentLiveStatusView(Number(account.characterId))]);
    return {stateRow, liveStatus};
  },
  input: (account, baseline) => pushReadModel.chatInput(account, baseline),
  project: (account, {stateRow, liveStatus}) => {
    const input = {accountId: account.accountId, charId: Number(account.characterId), stateRow, liveStatus};
    const pushed = pushReadModel.capabilities(account.characterId);
    return {stateRow, ...restrictChatCapability(publicChatCapability(input), pushed?.publicText),
      party: restrictChatCapability(partyChatCapability(input), pushed?.partyText),
      whisper: restrictChatCapability(whisperChatCapability(input), pushed?.privateText),
      global: restrictChatCapability(globalChatCapability(input), pushed?.globalText),
      guild: restrictChatCapability(guildChatCapability(input), pushed?.guildText)};
  },
});
async function readPublicChatCapability(account) {
  return connectionChatCache.read(account);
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
// Inbound reads Native-confirmed receipts of resident senders (plus the viewer)
// through the (char_id,command_status,requested_at) index, bounded by time.
async function readPublicChatFeed(account, cursorText) {
  const viewer = Number(account.characterId);
  const output = await sql(
    `SELECT c.command_id,c.char_id,ROUND(UNIX_TIMESTAMP(c.confirmed_at)*1000),HEX(c.result_json),c.action FROM persistent_agent_live_status s STRAIGHT_JOIN persistent_agent_command c FORCE INDEX (ix_agent_command_pending) ON c.char_id=s.char_id AND c.command_status='CONFIRMED' AND c.requested_at>=CURRENT_TIMESTAMP(3)-INTERVAL ${PUBLIC_CHAT_WINDOW_MINUTES} MINUTE WHERE (s.resident=1 OR s.char_id=${viewer}) AND c.action IN (${enabledChatActions().map((action) => `'${action}'`).join(',')}) AND c.result_json IS NOT NULL ORDER BY c.confirmed_at,c.command_id LIMIT 600;`,
  );
  const rows = (output ? output.split(/\r?\n/) : []).filter(Boolean).map((line) => {
    const [commandId, charId, at, hex, action] = line.split('\t');
    let text = '';
    try { text = decodeHexText(hex); } catch { text = ''; }
    return [commandId, charId, at, text, action];
  });
  return selectPublicChatFeed(rows, viewer, cursorText);
}

// P2I: never turn a SERVER_AGENT character into a legacy OpenKore worker. When a
// Web quest action has no native SERVER_AGENT path yet, fail explicitly with a
// bounded code so the gap stays visible instead of silently regressing.
async function assertNotServerAgentOpenKoreFallback(account, charId, code) {
  const controller = await readCharacterControllerStatus(account, charId, {
    includeFarmTarget: false,
  });
  if (controller.available && controller.controller === SERVER_AGENT_OWNER)
    throw new HttpError(501, code);
  if (
    !controller.available &&
    controller.unavailableReason === 'agent_status_unavailable'
  )
    throw new HttpError(503, '系統狀態暫時無法讀取，已停止操作以保護角色', 0, '', 'refused');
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
// Project onboarding forward transition. The Web expresses onboarding intent
// only; the native bound command `terminal_onboarding_advance` owns the
// authoritative relocation and the onboarding checkpoint. SERVER_AGENT only.
async function queueOnboardingAdvance(account) {
  if (!account.characterId) throw new Error('請先建立角色');
  const charId = Number(account.characterId);
  if (await noviceOnboardingRetired(charId)) throw new HttpError(409, 'onboarding_retired');
}

// Authoritative auto first-job graduation. Same protected native command path as
// advance: the Web only expresses intent; the bound rAthena NPC command owns the
// `jobchange` and the terminal_target_job$ mapping. Idempotent by native state.
async function queueOnboardingGraduate(account) {
  if (!account.characterId) throw new Error('請先建立角色');
  const charId = Number(account.characterId);
  if (await noviceOnboardingRetired(charId)) throw new HttpError(409, 'onboarding_retired');
}

async function queueOnboardingResume(account, questId) {
  if (!account.characterId) throw new Error('請先建立角色');
  const [character, progress] = await Promise.all([
    queryCharacter(account.accountId),
    queryOnboardingProgress(account.characterId),
  ]);
  if (!character) throw new Error('找不到角色');
  const questIndex = progress.quests.findIndex(
    (entry) => String(entry.id) === String(questId),
  );
  if (questIndex < 0) throw new HttpError(409, 'not_available');
  if (progress.quests[questIndex].status === 'complete')
    throw new HttpError(409, 'already_completed');
  const currentQuestIndex = progress.quests.findIndex(
    (entry) => entry.status !== 'complete',
  );
  if (questIndex !== currentQuestIndex)
    throw new HttpError(409, 'prerequisite_incomplete');
  if (Number(character.classId) !== 0 || progress.graduated)
    throw new Error('新生訓練已結束，無法再次傳送或領取獎勵');

  // P2I native onboarding resume. The official resume relocation is already a
  // bound rAthena NPC command (`terminal_onboarding_resume`); the SERVER_AGENT
  // runs it directly through the generic server-command primitive. The bound
  // script alone decides the real checkpoint from authoritative quest state.
  const onboardingCharId = Number(account.characterId);
  const controller = await readCharacterControllerStatus(account, onboardingCharId, {
    includeFarmTarget: false,
  });
  if (controller.available && controller.controller === SERVER_AGENT_OWNER) {
    const stateRow = await readAgentStateRow(onboardingCharId);
    if (!stateRow) throw new HttpError(409, 'agent_state_unavailable');
    return {
      executor: 'SERVER_AGENT',
      source: 'persistent_agent',
      command: await queueOwnershipCommand(account, onboardingCharId, {
        action: 'run_server_command',
        command: 'terminal_onboarding_resume',
        expectedRevision: Number(stateRow.revision),
      }),
    };
  }
  if (
    !controller.available &&
    controller.unavailableReason === 'agent_status_unavailable'
  )
    throw new HttpError(503, '系統狀態暫時無法讀取，已停止操作以保護角色', 0, '', 'refused');

  throw new HttpError(409, 'SERVER_AGENT_REQUIRED');
}
// Stable ASCII identity for the native Eden membership NPC. The upstream
// rAthena script name `Secretary Lime Evenor` contains spaces/sprites that the
// Persistent Agent dialog payload does not accept, so the content layer binds a
// duplicate() alias at the same cell instead of relaxing the payload contract.
const EDEN_SECRETARY_NPC = 'terminal_eden_secretary';
const EDEN_SECRETARY_MAP = 'moc_para01';

async function queueEdenEnrollment(account) {
  if (!account.characterId) throw new Error('請先建立角色');
  const character = await queryCharacter(account.accountId);
  if (!character) throw new Error('找不到角色');
  if (Number(character.classId) === 0)
    throw new Error('請先完成一轉，再加入伊甸園');
  const progress = await queryEdenProgress(
    account.characterId,
    character.baseLevel,
  );
  if (progress.member) throw new Error('角色已經是伊甸園成員');
  const charId = Number(account.characterId);
  // P2I controller routing. SERVER_AGENT characters open the real Lime Evenor
  // membership script through the native dialog bridge; the script alone grants
  // the Eden Group Mark. A SERVER_AGENT character is never silently turned into
  // an OpenKore worker, and an unreadable agent status fails closed.
  const controller = await readCharacterControllerStatus(account, charId, {
    includeFarmTarget: false,
  });
  if (controller.available && controller.controller === SERVER_AGENT_OWNER) {
    const stateRow = await readAgentStateRow(charId);
    if (!stateRow) throw new HttpError(409, 'agent_state_unavailable');
    const command = await queueOwnershipCommand(account, charId, {
      action: 'talk_to_npc',
      npcName: EDEN_SECRETARY_NPC,
      targetMap: EDEN_SECRETARY_MAP,
      goal: 'dialog',
      expectedRevision: Number(stateRow.revision),
    });
    return {
      executor: 'SERVER_AGENT',
      source: 'persistent_agent',
      action: 'eden_enroll',
      npcName: EDEN_SECRETARY_NPC,
      command: command.commandId,
    };
  }
  if (
    !controller.available &&
    controller.unavailableReason === 'agent_status_unavailable'
  )
    throw new HttpError(503, '系統狀態暫時無法讀取，已停止操作以保護角色', 0, '', 'refused');

  throw new HttpError(409, 'SERVER_AGENT_REQUIRED');
}

function claimTaskCommandLock(accountId, charId = 0) {
  const key = Number(accountId),
    now = Date.now(),
    activeUntil = Number(taskCommandLocks.get(key) || 0);
  if (activeUntil > now) {
    void recordRolloutEvent(sql, {
      accountId: key,
      charId: Number(charId),
      eventType: 'DUPLICATE_COMMAND_REJECTED',
      errorCode: 'command_rejected',
    }).catch(() => {});
    throw new HttpError(409, 'command_rejected');
  }
  taskCommandLocks.set(key, now + 5000);
  return () => taskCommandLocks.delete(key);
}

async function queueEdenTask(account, taskId) {
  if (!account.characterId) throw new Error('請先建立角色');
  const releaseLock = claimTaskCommandLock(account.accountId, account.characterId);
  let queued = false;
  try {
    if (!edenMilestones.some((milestone) => milestone.id === taskId))
      throw new HttpError(409, 'not_available');
    if (!['member', 'equipment12', 'equipment26', 'equipment40'].includes(taskId))
      throw new HttpError(409, 'not_available');

    if (taskId === 'equipment12') {
      const gate = await readEdenCourseARollout(
        sql,
        account.accountId,
        Number(account.characterId),
      );
      if (!gate.allowed) {
        await recordRolloutEvent(sql, {
          accountId: account.accountId,
          charId: Number(account.characterId),
          eventType: 'ROLLOUT_REJECTED',
          errorCode: gate.reason,
        });
        throw new HttpError(403, gate.reason);
      }
    }

    const character = await queryCharacter(account.accountId);
    if (!character) throw new Error('找不到角色');
    const progress = await queryEdenProgress(
      account.characterId,
      character.baseLevel,
    );
    if (taskId === 'member') {
      if (progress.member) throw new HttpError(409, 'already_completed');
      queued = true;
      return await queueEdenEnrollment(account);
    }

    const isEquipment26 = taskId === 'equipment26';
    const isEquipment40 = taskId === 'equipment40';
    if (
      (isEquipment40 &&
        (progress.rewardComplete40 || progress.trainingStage >= 38)) ||
      (isEquipment26 &&
        (progress.rewardComplete26 || progress.trainingStage >= 23)) ||
      (!isEquipment26 && !isEquipment40 &&
        (progress.rewardComplete || progress.trainingStage >= 12))
    )
      throw new HttpError(409, 'already_completed');
    if (!progress.member)
      throw new HttpError(409, 'prerequisite_incomplete');
    if (Number(character.baseLevel) < (isEquipment40 ? 40 : isEquipment26 ? 26 : 12))
      throw new HttpError(409, 'prerequisite_incomplete');
    if (
      (isEquipment40 &&
        ![23, 24, 25, 26, 27, 28, 37].includes(progress.trainingStage)) ||
      (isEquipment26 &&
        ![0, 12, 13, 14, 15, 16, 22].includes(progress.trainingStage)) ||
      (!isEquipment26 && !isEquipment40 &&
        ![0, 1, 2, 3, 4, 5, 11].includes(progress.trainingStage))
    )
      throw new HttpError(409, 'not_available');

    const inventoryOutput = await sql(
      `SELECT c.inventory_slots,COUNT(i.id) FROM \`char\` c LEFT JOIN inventory i ON i.char_id=c.char_id WHERE c.char_id=${Number(account.characterId)} GROUP BY c.char_id,c.inventory_slots;`,
    );
    const [inventorySlots, inventoryCount] = inventoryOutput
      .split('\t')
      .map(Number);
    const requiredSlots = isEquipment40
      ? edenEquipment40Rewards.length + 1
      : isEquipment26
        ? edenEquipment26Rewards.length
        : edenEquipment12Rewards.length;
    if (inventorySlots - inventoryCount < requiredSlots)
      throw new HttpError(409, 'inventory_full');

    const ownership = await getOwnershipStatusOrNull(
      account,
      Number(account.characterId),
    );
    if (taskId === 'equipment12' && ownership) {
      if (
        ownership.owner === 'OPENKORE' &&
        ownership.ownershipState === 'OPENKORE'
      ) {
        queued = true;
        return {
          executor: 'SERVER_AGENT',
          ownershipTransition: 'CLAIMING_AGENT',
          command: await queueOwnershipCommand(
            account,
            Number(account.characterId),
            {
              action: 'claim_agent',
              expectedRevision: ownership.revision,
            },
          ),
        };
      }
      if (
        ownership.owner !== 'SERVER_AGENT' ||
        ownership.ownershipState !== 'SERVER_AGENT'
      )
        throw new HttpError(409, 'ownership_conflict');
      if (
        ownership.agentMode === 'AUTO_QUEST' &&
        ownership.targetRules?.sequenceId === edenCourseASequence.sequenceId
      ) {
        queued = true;
        return {
          executor: 'SERVER_AGENT',
          resumed: true,
          revision: ownership.revision,
        };
      }
      if (ownership.agentMode !== 'PERSISTENT_IDLE')
        throw new HttpError(409, 'command_rejected');
      queued = true;
      return {
        executor: 'SERVER_AGENT',
        command: await queueOwnershipCommand(
          account,
          Number(account.characterId),
          {
            action: 'start_quest_sequence',
            taskId: edenCourseASequence.taskId,
            sequenceId: edenCourseASequence.sequenceId,
            steps: edenCourseASequence.steps,
            expectedRevision: ownership.revision,
          },
        ),
      };
    }

    throw new HttpError(409, 'eden_native_transport_unavailable');
  } finally {
    if (!queued) releaseLock();
  }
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

async function socialEventRevision(id) {
  try {
    const metadata = await stat(join(instancesRoot, id, 'social.jsonl'));
    return `${metadata.size}:${Math.trunc(metadata.mtimeMs)}`;
  } catch {
    return 'missing';
  }
}

const baseStats = new Set(['str', 'agi', 'vit', 'int', 'dex', 'luk']);
const statCommandConfirmationTimeoutMs = 5_000;
const statCommandResultCacheMs = 60_000;
function statusPointCost(value) {
  return value < 100
    ? 2 + Math.floor((value - 1) / 10)
    : 16 + 4 * Math.floor((value - 100) / 5);
}
function spentStatusPoints(character) {
  let total = 0;
  for (const statName of baseStats)
    for (let value = 1; value < Number(character[statName]); value++)
      total += statusPointCost(value);
  return total;
}
function validateCharacterCommandRevision(
  input,
  snapshot,
  domain,
  characterId,
) {
  const commandId = String(input?.commandId ?? '').toLowerCase();
  if (commandId && !commandIdPattern.test(commandId))
    throw new HttpError(400, 'commandId 格式不符');
  if (
    input?.characterId !== undefined &&
    Number(input.characterId) !== Number(characterId)
  )
    throw new HttpError(409, '角色識別已更新，請重試操作');
  if (input?.expectedRevision !== undefined) {
    const expectedRevision = Number(input.expectedRevision),
      currentRevision = Number(snapshot?.domainRevisions?.[domain]);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
      throw new HttpError(400, 'expectedRevision 格式不符');
    if (!Number.isSafeInteger(currentRevision))
      throw new HttpError(409, '角色 revision 尚未同步');
    if (expectedRevision !== currentRevision)
      throw new HttpError(409, '角色狀態已更新，請重試操作');
  }
  return {
    commandId: commandId || randomUUID(),
    expectedRevision:
      input?.expectedRevision === undefined
        ? null
        : Number(input.expectedRevision),
    domain,
  };
}
function statDomainFingerprint(snapshot) {
  if (!snapshot) return undefined;
  return [...baseStats, 'statusPoint']
    .map((field) => Number(snapshot[field] ?? 0))
    .join('|');
}
function statDomainState(characterId, snapshot) {
  if (!snapshot) return null;
  const key = Number(characterId),
    fingerprint = statDomainFingerprint(snapshot),
    observedAt = Number(snapshot.updatedAt ?? 0),
    previous = statDomainRevisionState.get(key);
  if (previous && observedAt < previous.observedAt) return previous.state;
  const revision = previous
      ? previous.fingerprint === fingerprint
        ? previous.revision
        : previous.revision + 1
      : 1,
    state = Object.freeze({
      str: Number(snapshot.str ?? 0),
      agi: Number(snapshot.agi ?? 0),
      vit: Number(snapshot.vit ?? 0),
      int: Number(snapshot.int ?? 0),
      dex: Number(snapshot.dex ?? 0),
      luk: Number(snapshot.luk ?? 0),
      remainingStatPoints: Number(snapshot.statusPoint ?? 0),
      statRevision: revision,
    });
  statDomainRevisionState.set(key, {
    fingerprint,
    observedAt: Math.max(observedAt, Number(previous?.observedAt ?? 0)),
    revision,
    state,
  });
  return state;
}
function withStatDomainSnapshot(characterId, snapshot) {
  if (!snapshot) return null;
  const state = statDomainState(characterId, snapshot);
  return {
    ...snapshot,
    str: state.str,
    agi: state.agi,
    vit: state.vit,
    int: state.int,
    dex: state.dex,
    luk: state.luk,
    statusPoint: state.remainingStatPoints,
    includedDomains: [
      ...new Set([...(snapshot.includedDomains ?? []), 'stat']),
    ],
    domainRevisions: {
      ...(snapshot.domainRevisions ?? {}),
      stat: state.statRevision,
    },
  };
}
function statResultCacheKey(characterId, commandId) {
  return `${Number(characterId)}:${commandId}`;
}
function cachedStatCommandResult(characterId, commandId) {
  const key = statResultCacheKey(characterId, commandId),
    cached = statCommandResultCache.get(key);
  if (!cached) return null;
  if (Date.now() - cached.at > statCommandResultCacheMs) {
    statCommandResultCache.delete(key);
    return null;
  }
  return cached.result;
}
function rememberStatCommandResult(characterId, commandId, result) {
  statCommandResultCache.set(statResultCacheKey(characterId, commandId), {
    at: Date.now(),
    result,
  });
  return result;
}
async function withStatCommandLock(characterId, operation) {
  const key = Number(characterId),
    prior = statCommandLocks.get(key) ?? Promise.resolve(),
    current = prior.catch(() => {}).then(operation);
  statCommandLocks.set(key, current);
  try {
    return await current;
  } finally {
    if (statCommandLocks.get(key) === current) statCommandLocks.delete(key);
  }
}
function rejectedStatResult(commandId, statName, reason, state) {
  return {
    commandId,
    stat: statName,
    newValue: Number(state?.[statName] ?? 0),
    remainingStatPoints: Number(state?.remainingStatPoints ?? 0),
    statRevision: Number(state?.statRevision ?? 0),
    accepted: false,
    rejected: true,
    reason,
    statState: state,
  };
}
async function queueCharacterCommand() {
  // C4 / CMD_RESULT_TRANSPORT_PRODUCTION_REACHABLE = NO: the OpenKore
  // `.cmd`/`.result` filesystem transport has been physically removed from the
  // production Web backend. SERVER_AGENT uses `persistent_agent_command`.
  throw new HttpError(409, 'LEGACY_OPENKORE_MIGRATION_REQUIRED');
}

async function readGrindTarget(account) {
  const key = `grind:${Number(account.accountId)}`,
    now = Date.now(),
    cached = observationConfigCache.get(key);
  if (cached?.value !== undefined && now - cached.at < 1_000)
    return cached.value;
  if (cached?.pending) return await cached.pending;
  const pending = (async () => {
    try {
      const value = JSON.parse(
        await readFile(
          join(instancesRoot, instanceId(account.accountId), 'grind-target.json'),
          'utf8',
        ),
      );
      // MOB_SELECTION_REMOVED / LEGACY_MOBID_IGNORED: only targetMap is read.
      // A legacy mobId in an old grind-target.json is ignored, never exposed,
      // never a filter and never used to reject or rewrite the map.
      return /^[a-z0-9_]{1,31}$/.test(value?.mapId ?? '')
        ? {
            mapId: value.mapId,
            name: String(value.name ?? value.mapId),
            levelRange: value.levelRange ?? null,
            updatedAt: Number(value.updatedAt ?? 0),
            source: Object.values(FARM_MAP_SOURCE).includes(String(value.source ?? ''))
              ? String(value.source)
              : null,
            legacyUnclassified: !Object.values(FARM_MAP_SOURCE).includes(
              String(value.source ?? ''),
            ),
          }
        : null;
    } catch {
      return null;
    }
  })();
  observationConfigCache.set(key, {
    at: cached?.at ?? 0,
    value: cached?.value,
    pending,
  });
  try {
    const value = await pending;
    observationConfigCache.set(key, { at: Date.now(), value, pending: null });
    return value;
  } catch (error) {
    observationConfigCache.delete(key);
    throw error;
  }
}

async function readCharacterSavePoint(accountId, charId = null) {
  const output = await sql(
    `SELECT save_map,save_x,save_y FROM \`char\` WHERE account_id=${Number(accountId)} AND ${Number.isSafeInteger(Number(charId)) && Number(charId) > 0 ? `char_id=${Number(charId)}` : 'char_num=0'} LIMIT 1;`,
  );
  if (!output) return null;
  const [map, xText, yText] = output.split('\t'),
    x = Number(xText),
    y = Number(yText);
  return /^[a-z0-9_]{1,31}$/.test(map) &&
    Number.isSafeInteger(x) &&
    Number.isSafeInteger(y)
    ? { map, x, y }
    : null;
}

function supplyHubForMap(mapId) {
  const normalizedMapId = String(mapId ?? '');
  return normalizedMapId
    ? nearestSupplyHubForMap(
        normalizedMapId,
        physicalMapGraph,
        mapRoutingIndex.maps?.[normalizedMapId],
      )
    : supplyHubs.prontera;
}

function configLineValue(config, name) {
  return config.match(new RegExp(`^${name}(?:[\\t ]+(.*))?$`, 'm'))?.[1]?.trim() ?? '';
}

async function writeJsonAtomic(path, value) {
  await mkdir(dirname(path), { recursive: true });
  const pendingPath = `${path}.pending-${randomUUID()}`;
  await writeFile(pendingPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(pendingPath, path);
}

function applySupplyHub(config, mapId) {
  const hub = supplyHubForMap(mapId);
  config = replaceConfigLine(config, 'storageAuto_npc', hub.storageNpc);
  config = replaceConfigLine(config, 'sellAuto_npc', hub.shopNpc);
  return config.replace(
    /^buyAuto 501\s*\{[\s\S]*?^\}/m,
    (block) => block.replace(/^\s*npc\s+.*$/m, `\tnpc ${hub.shopNpc}`),
  );
}

async function ensureGrindHubTransitionWorker() {
  throw new HttpError(409, 'SERVER_AGENT_REQUIRED');
}

function countAuthoritativeRedPotions(inventory) {
  if (!Array.isArray(inventory))
    throw new HttpError(503, '角色背包狀態無法確認');
  let count = 0;
  for (const item of inventory) {
    if (Number(item?.itemId ?? item?.id) !== 501) continue;
    const amount = Number(item?.amount ?? 0);
    if (!Number.isFinite(amount) || amount < 0)
      throw new HttpError(503, '角色背包狀態無法確認');
    count += amount;
  }
  return count;
}

function grindTargetRedPotionShortage(count, redPotionMin) {
  const threshold = Math.max(1, Number(redPotionMin ?? 20));
  if (!Number.isFinite(count) || !Number.isFinite(threshold))
    throw new HttpError(503, '角色背包狀態無法確認');
  return count < threshold;
}

async function authoritativeGrindRedPotions(charId) {
  const id = Number(charId);
  if (!Number.isSafeInteger(id) || id <= 0)
    throw new HttpError(503, '角色背包狀態無法確認');
  let inventory;
  try {
    inventory = await queryInventory(id);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(503, '角色背包狀態無法確認');
  }
  if (!Array.isArray(inventory))
    throw new HttpError(503, '角色背包狀態無法確認');
  return countAuthoritativeRedPotions(inventory);
}

async function saveGrindTarget(account, requestedMapId) {
  const mapId = String(requestedMapId ?? '').trim();
  if (!/^[a-z0-9_]{1,31}$/.test(mapId))
    throw new HttpError(400, 'farm_target_unresolved');
  // MOB_SELECTION_REMOVED: the player selects the MAP only. All canonical maps
  // stay visible, but only a map with at least one monster spawn is farm
  // selectable. No town-name rule, no region unlock, no rollout/static
  // allowlist, and no default-map fallback.
  const eligibility = farmMapEligibility(mapId);
  if (!eligibility.map) throw new HttpError(400, 'farm_target_unresolved');
  if (!eligibility.farmable) throw new HttpError(409, 'farm_map_not_farmable');
  if (!eligibility.farmSelectionAvailable)
    throw new HttpError(409, 'farm_map_not_released');
  const map = eligibility.map;

  const id = await ensureWorker(account);
  const [snapshot, supplyCycle, savePoint] = await Promise.all([
    ensureGrindHubTransitionWorker(account, id),
    readSupplyCycle(account),
    readCharacterSavePoint(account.accountId),
  ]);
  if (!snapshot) throw new HttpError(409, '角色狀態尚未同步');
  if (
    snapshot.onboarding?.active ||
    snapshot.edenJourney?.active ||
    snapshot.questRuntimeAgent?.active ||
    snapshot.grindHubTransition?.active
  )
    throw new HttpError(409, '任務執行中，暫時不能更換掛機地圖');
  const hp = Number(snapshot.hp ?? 0),
    maxHp = Number(snapshot.maxHp ?? 0);
  if (maxHp > 0 && hp * 100 < maxHp * 60)
    throw new HttpError(409, 'HP 低於 60%，請先恢復後再出發');
  const redPotions = await authoritativeGrindRedPotions(account.characterId);
  if (grindTargetRedPotionShortage(redPotions, supplyCycle.redPotionMin))
    throw new HttpError(409, '紅色藥水不足，請先完成補給後再出發');

  const target = {
    mapId,
    name: map.name,
    levelRange: map.levelRange,
    source: FARM_MAP_SOURCE.PLAYER_OVERRIDE,
    updatedAt: Date.now(),
  };
  const previousTarget = await readGrindTarget(account),
    targetPath = join(instancesRoot, id, 'grind-target.json');
  await writeJsonAtomic(targetPath, target);
  observationConfigCache.set(`grind:${Number(account.accountId)}`, {
    at: Date.now(),
    value: target,
    pending: null,
  });
  const configPath = join(instancesRoot, id, 'control', 'config.txt');
  let config = await readFile(configPath, 'utf8');
  const originalConfig = config;
  const hub = supplyHubForMap(mapId),
    savePointMatchesHub = savePoint?.map === hub.saveMap;
  const routeSettings = [
    ['lockMap', savePointMatchesHub ? mapId : ''],
    ['lockMap_x', ''],
    ['lockMap_y', ''],
    ['lockMap_randX', ''],
    ['lockMap_randY', ''],
    ['route_warpByItem', '1'],
    ['route_warpByItem_chaining', '0'],
    ['route_warpByItem_minDistance', '150'],
    ['route_warpItem_minGain', '40'],
    ['saveMap_warp', '1'],
    ['saveMap_warp_minDistance', '80'],
  ];
  if (savePoint)
    routeSettings.push(
      ['saveMap', savePoint.map],
      ['saveMap_x', String(savePoint.x)],
      ['saveMap_y', String(savePoint.y)],
    );
  for (const [name, value] of routeSettings)
    config = replaceConfigLine(config, name, value);
  await writeFile(configPath, config, 'utf8');
  if (!savePointMatchesHub) {
    const transition = {
      version: 1,
      stage: 'requested',
      active: true,
      createdAt: Date.now(),
      target,
      previousTarget,
      previousSavePoint: savePoint,
      hub,
      priorConfig: {
        lockMap: configLineValue(originalConfig, 'lockMap'),
        saveMap: configLineValue(originalConfig, 'saveMap'),
        saveMapX: configLineValue(originalConfig, 'saveMap_x'),
        saveMapY: configLineValue(originalConfig, 'saveMap_y'),
        storageNpc: configLineValue(originalConfig, 'storageAuto_npc'),
        sellNpc: configLineValue(originalConfig, 'sellAuto_npc'),
      },
    };
    await writeJsonAtomic(
      join(instancesRoot, id, 'grind-hub-transition.json'),
      transition,
    );
    await queueCharacterCommand(
      account,
      'grind_hub_transition',
      JSON.stringify({ mapId, hubId: hub.id }),
    );
    return {
      ...target,
      hubTransition: {
        active: true,
        hubId: hub.id,
        hubName: hub.name,
        stage: 'requested',
      },
    };
  }
  config = applySupplyHub(config, mapId);
  await writeFile(configPath, config, 'utf8');
  await queueCharacterCommand(account, 'supply_cycle_reload', '1');
  return target;
}

const supplyCycleDefaults = Object.freeze({
  enabled: false,
  returnWeight: 75,
  store: true,
  sell: true,
  buy: true,
  redPotionMin: 20,
  redPotionMax: 100,
  rules: [],
});
const redPotionNpcPrice = 10;
const supplyRuleActions = new Set([
  'default',
  'ignore',
  'discard',
  'sell',
  'store',
  'keep',
]);
const permanentInventoryItemIds = new Set([601, 602]);
function normalizeSupplyCycle(input = {}) {
  const returnWeight = Math.trunc(Number(input.returnWeight)),
    redPotionMin = Math.trunc(Number(input.redPotionMin)),
    redPotionMax = Math.trunc(Number(input.redPotionMax)),
    rules = Array.isArray(input.rules)
      ? input.rules
          .slice(0, 100)
          .map((rule) => ({
            itemId: Math.trunc(Number(rule?.itemId)),
            action: String(rule?.action ?? 'default'),
          }))
          .filter(
            (rule) =>
              rule.itemId > 0 &&
              rule.itemId !== 501 &&
              !permanentInventoryItemIds.has(rule.itemId) &&
              rule.itemId <= 1_000_000 &&
              supplyRuleActions.has(rule.action),
          )
      : [];
  const normalized = {
    enabled: Boolean(input.enabled),
    returnWeight: Number.isInteger(returnWeight)
      ? Math.min(88, Math.max(40, returnWeight))
      : supplyCycleDefaults.returnWeight,
    store: input.store !== false,
    sell: input.sell !== false,
    buy: input.buy !== false,
    redPotionMin: Number.isInteger(redPotionMin)
      ? Math.min(500, Math.max(0, redPotionMin))
      : supplyCycleDefaults.redPotionMin,
    redPotionMax: Number.isInteger(redPotionMax)
      ? Math.min(1_000, Math.max(0, redPotionMax))
      : supplyCycleDefaults.redPotionMax,
    rules: [...new Map(rules.map((rule) => [rule.itemId, rule])).values()],
  };
  normalized.redPotionMax = Math.max(
    normalized.redPotionMin,
    normalized.redPotionMax,
  );
  if (
    normalized.enabled &&
    !normalized.store &&
    !normalized.sell &&
    !normalized.buy
  )
    throw new Error('請至少啟用存倉、販售或補給其中一項');
  return normalized;
}
function replaceConfigLine(text, name, value) {
  const pattern = new RegExp(`^${name}(?:[\\t ]+.*)?$`, 'm'),
    line = value === '' ? name : `${name} ${value}`;
  return pattern.test(text)
    ? text.replace(pattern, line)
    : `${text.trimEnd()}\n${line}\n`;
}
async function readSupplyCycle(account) {
  const target = join(
    instancesRoot,
    instanceId(account.accountId),
    'supply-cycle.json',
  ),
    key = `supply:${Number(account.accountId)}`,
    now = Date.now(),
    cached = observationConfigCache.get(key);
  if (cached?.value !== undefined && now - cached.at < 1_000)
    return cached.value;
  if (cached?.pending) return await cached.pending;
  const pending = readFile(target, 'utf8')
    .then((content) => normalizeSupplyCycle(JSON.parse(content)))
    .catch(() => ({ ...supplyCycleDefaults, rules: [] }));
  observationConfigCache.set(key, {
    at: cached?.at ?? 0,
    value: cached?.value,
    pending,
  });
  const value = await pending;
  observationConfigCache.set(key, { at: Date.now(), value, pending: null });
  return value;
}
async function saveSupplyCycle(account, input) {
  const settings = normalizeSupplyCycle(input),
    id = await ensureWorker(account),
    folder = join(instancesRoot, id),
    control = join(folder, 'control'),
    configPath = join(control, 'config.txt'),
    pickupPath = join(control, 'pickupitems.txt'),
    itemControlPath = join(control, 'items_control.txt');
  const grindTarget = await readGrindTarget(account),
    supplyHub = supplyHubForMap(grindTarget?.mapId);
  let config = await readFile(configPath, 'utf8');
  for (const [name, value] of [
    ['itemsTakeAuto', 2],
    ['itemsMaxWeight', 89],
    ['itemsMaxWeight_sellOrStore', settings.returnWeight],
    ['storageAuto', settings.enabled && settings.store ? 1 : 0],
    ['storageAuto_npc', supplyHub.storageNpc],
    ['storageAuto_npc_type', 1],
    ['storageAuto_keepOpen', 0],
    ['relogAfterStorage', 0],
    ['minStorageZeny', 40],
    ['sellAuto', settings.enabled && settings.sell ? 1 : 0],
    ['sellAuto_npc', supplyHub.shopNpc],
    ['sellAuto_npc_steps', 's'],
  ])
    config = replaceConfigLine(config, name, value);
  const buyBlock = `buyAuto 501 {
\tnpc ${supplyHub.shopNpc}
\tnpc_steps b
\tisMarket 0
\tstandpoint
\tdistance 3
\tprice ${redPotionNpcPrice}
\tminAmount ${settings.redPotionMin}
\tmaxAmount ${settings.redPotionMax}
\tbatchSize ${settings.redPotionMax}
\tonlyIdentified 0
\tzeny >= ${redPotionNpcPrice}
\tminDistance
\tmaxDistance
\tdisabled ${settings.enabled && settings.buy ? 0 : 1}
\tdcOnEmpty 0
}`;
  config = config.replace(
    /^buyAuto(?:\s+[^\r\n{]+)?\s*\{[\s\S]*?^\}/m,
    buyBlock,
  );
  await writeFile(configPath, config, 'utf8');

  const pickupLines = [
    '# Managed by the player supply-cycle settings.',
    'all 1',
    '601 1 # Permanent Fly Wing',
    '602 1 # Permanent Butterfly Wing',
  ];
  for (const rule of settings.rules) {
    if (rule.action === 'ignore') pickupLines.push(`${rule.itemId} 0`);
    if (rule.action === 'discard') pickupLines.push(`${rule.itemId} -1`);
  }
  await writeFile(pickupPath, `${pickupLines.join('\n')}\n`, 'utf8');

  const managedStart = '# BEGIN PLAYER SUPPLY RULES',
    managedEnd = '# END PLAYER SUPPLY RULES';
  let itemControl = await readFile(itemControlPath, 'utf8');
  itemControl = replaceConfigLine(
    itemControl,
    '501',
    `${settings.redPotionMax} 0 0 # Red Potion`,
  );
  itemControl = replaceConfigLine(
    itemControl,
    '601',
    '30000 0 0 # Permanent Fly Wing',
  );
  itemControl = replaceConfigLine(
    itemControl,
    '602',
    '30000 0 0 # Permanent Butterfly Wing',
  );
  itemControl = itemControl.replace(
    new RegExp(`${managedStart}[\\s\\S]*?${managedEnd}\\s*`, 'g'),
    '',
  );
  const itemLines = [managedStart];
  for (const rule of settings.rules) {
    if (rule.action === 'sell') itemLines.push(`${rule.itemId} 0 0 1`);
    if (rule.action === 'store') itemLines.push(`${rule.itemId} 0 1 0`);
    if (rule.action === 'keep') itemLines.push(`${rule.itemId} 30000 0 0`);
  }
  itemLines.push(managedEnd);
  await writeFile(
    itemControlPath,
    `${itemControl.trimEnd()}\n\n${itemLines.join('\n')}\n`,
    'utf8',
  );
  await writeFile(
    join(folder, 'supply-cycle.json'),
    `${JSON.stringify(settings, null, 2)}\n`,
    'utf8',
  );
  observationConfigCache.set(`supply:${Number(account.accountId)}`, {
    at: Date.now(),
    value: settings,
    pending: null,
  });
  await queueCharacterCommand(account, 'supply_cycle_reload', '1');
  return settings;
}

const configOnlyExecution = () => ({ applied: false, controller: 'CONFIG_ONLY',
  reason: 'CONFIG_ONLY_NO_EXECUTOR_COMMAND' });

async function nativeSupplyConfigExecution(account, config) {
  if (!nativeSupplyPolicyCommandEnabled) return configOnlyExecution();
  const charId = Number(account.characterId);
  const controller = await readCharacterControllerStatus(account, charId,
    { includeFarmTarget: false });
  if (!controller.available || controller.controller !== SERVER_AGENT_OWNER)
    return { ...configOnlyExecution(), reason: 'NATIVE_SUPPLY_POLICY_UNAVAILABLE' };
  const ownership = await getOwnershipStatus(account, charId).catch(() => null);
  if (!ownership)
    return { ...configOnlyExecution(), reason: 'SUPPLY_STATE_UNAVAILABLE' };
  const activePolicy = ownership.agentMode === 'AUTO_FARM'
    ? ownership.targetRules?.supplyPolicy : null;
  const applied = activePolicy != null &&
    isDeepStrictEqual(activePolicy, nativeSupplyPolicy(config));
  return { applied, editable: true, controller: SERVER_AGENT_OWNER,
    reason: applied ? null : ownership.agentMode === 'PERSISTENT_IDLE'
      ? 'SAVED_FOR_NEXT_FARM' : 'POLICY_NOT_YET_CONFIRMED',
    capabilities: m1ConfigExecutionCapabilities(nativeSupplyPolicyCommandEnabled, true, undefined,
      ownership.targetRules?.supplyWeightContractVersion === 1),
    weightMigration: config.supply.potionWeights === undefined ?
      migratePotionWeights(config, ownership.targetRules?.supplyWeightFacts) : null,
    weightFacts: ownership.targetRules?.supplyWeightContractVersion === 1 ? ownership.targetRules?.supplyWeightFacts : null };
}

async function configureSavedNativeSupplyPolicy(account, execution) {
  assertHandlerNativeWaitAllowed("configureSavedNativeSupplyPolicy");
  if (!execution.editable) return execution;
  try {
    const charId = Number(account.characterId);
    const state = await readAgentStateRow(charId);
    if (!state || state.accountId !== Number(account.accountId))
      return { ...execution, reason: 'SUPPLY_STATE_UNAVAILABLE' };
    const command = await queueOwnershipCommand(account, charId,
      { action: 'configure_supply_policy', expectedRevision: state.revision });
    const settled = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::configureSavedNativeSupplyPolicy::call:waitForResetCommand", "(account,charId,command.commandId) @try", "waitForResetCommand", () => waitForResetCommand(account, charId, command.commandId));
    return { ...execution, applied: settled.status === 'CONFIRMED',
      reason: settled.status === 'CONFIRMED' ? null :
        settled.reasonCode || `SUPPLY_POLICY_${settled.status}`,
      command: settled };
  } catch (error) {
    return { ...execution, reason: error?.message || 'SUPPLY_POLICY_UNAVAILABLE' };
  }
}

// Character-scoped config is the durable source. The native command applies
// supply policy to a resident agent only after the deployment gate is enabled.
async function readCharacterZeny(account) {
  try {
    const output = String(await sql(`SELECT zeny FROM \`char\` WHERE char_id=${Number(account.characterId)} AND account_id=${Number(account.accountId)} LIMIT 1;`) ?? '').trim();
    return /^\d+$/.test(output) ? Number(output) : null;
  } catch { return null; }
}

async function readPlayerConfig(account) {
  if (!account?.characterId) throw new HttpError(409, '請先建立角色');
  const result = await loadCanonicalConfig({
    instancesRoot,
    accountId: account.accountId,
    characterId: account.characterId,
    persistMigration: true,
  });
  const execution = await nativeSupplyConfigExecution(account, result.config);
  return {
    config: result.config,
    migration: result.migration,
    source: result.source,
    schemaVersion: result.config.version,
    adapter: canonicalToOpenKorePreview(result.config),
    execution,
    ...supplyWeightDisplay(execution.weightFacts, await readCharacterZeny(account), await readPersistentAgentLiveStatusView(Number(account.characterId)).catch(() => null)),
  };
}

async function savePlayerConfig(account, body) {
  assertHandlerNativeWaitAllowed("savePlayerConfig");
  if (!account?.characterId) throw new HttpError(409, '請先建立角色');
  const config = body?.config;
  const errors = validateCanonicalConfig(config);
  if (errors.length) {
    const exception = new HttpError(422, '設定驗證失敗');
    exception.details = errors;
    throw exception;
  }
  const current = await loadCanonicalConfig({
    instancesRoot, accountId: account.accountId,
    characterId: account.characterId, persistMigration: false,
  });
  const currentExecution = await nativeSupplyConfigExecution(account, current.config);
  if (config.supply.potionWeights !== undefined) {
    if (!supplyWeightCommandEnabled() || currentExecution.capabilities?.['supply.potionWeights'] !== 'SUPPORTED')
      throw new HttpError(422, 'SUPPLY_WEIGHT_NATIVE_UNAVAILABLE');
    const facts = currentExecution.weightFacts;
    const unsupported = config.supply.potionWeights.rules.some(row =>
      !facts?.rules?.some(item => item.itemId === row.itemId && item.potion && item.itemWeight > 0));
    if (unsupported) throw new HttpError(422, 'SUPPLY_WEIGHT_INVALID');
    // Sum plus non-deposited carried weight must stay strictly below the return threshold.
    const carried = carriedBasisPoints(facts);
    if (carried === null) throw new HttpError(422, 'SUPPLY_WEIGHT_NATIVE_UNAVAILABLE');
    const exceeded = validatePotionWeights(config.supply.potionWeights, config.supply.weightTriggerPercent, carried);
    if (exceeded.length) {
      const exception = new HttpError(422, 'SUPPLY_WEIGHT_SUM_EXCEEDED');
      exception.details = exceeded;
      throw exception;
    }
  }
  const admission = configWriteAdmission(current.config, config, currentExecution);
  if (!admission.ok) {
    const exception = new HttpError(422, 'CONFIG_EXECUTOR_UNAVAILABLE');
    exception.details = admission.unsupportedPaths.map((path) => ({ path,
      message: 'CONFIG_EXECUTOR_UNAVAILABLE' }));
    throw exception;
  }
  if (nativeSupplyPolicyCommandEnabled) {
    try { nativeSupplyPolicy(config); }
    catch (error) { throw new HttpError(422, error?.message || 'SUPPLY_POLICY_UNAVAILABLE'); }
  }
  const result = await saveCanonicalConfig({
    instancesRoot,
    accountId: account.accountId,
    characterId: account.characterId,
    config,
    expectedRevision: body?.expectedRevision,
  });
  const execution = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::savePlayerConfig::call:configureSavedNativeSupplyPolicy", "(account,awaitnativeSupplyConfigExecution(account,result.conf)", "configureSavedNativeSupplyPolicy", async () => configureSavedNativeSupplyPolicy(account,
    await nativeSupplyConfigExecution(account, result.config)));
  return {
    config: result.config,
    migration: result.migration,
    source: result.source,
    schemaVersion: result.config.version,
    adapter: canonicalToOpenKorePreview(result.config),
    execution,
  };
}

// SERVER_AGENT stat allocation: explicit player intent executed by rAthena's
// native status-up path over persistent_agent_command. G8L-211 P-ASYNC-Q: acceptance is the INSERT (202);
// N-STAT orders and validates by the stat domain key, and the CONFIRMED result with its receipt
// {stat,value,points,applied} reaches the page on the command push. The handler neither locks, reads nor waits.
const queueServerAgentStatPoint = createServerAgentStatQueue({
  HttpError, baseStats, commandIdPattern, queueOwnershipCommand, STATE_REVISION,
});

// SERVER_AGENT skill allocation: explicit "raise by one" intent. rAthena
// revalidates the job skill tree, prerequisites, available points and maximum
// level; the Web never dictates the resulting level.
async function queueServerAgentSkillPoint(account, skillId, input = {}) {
  const charId = Number(account.characterId);
  if (!Number.isSafeInteger(charId) || charId <= 0)
    throw new HttpError(409, 'character_required');
  const numericSkillId = Number(skillId);
  if (!Number.isSafeInteger(numericSkillId) || numericSkillId <= 0 || numericSkillId > 65535)
    throw new HttpError(400, '無效的技能');
  const command = await queueOwnershipCommand(account, charId, {
    action: 'allocate_skill_point',
    skillId: numericSkillId,
    expectedRevision: STATE_REVISION,
    commandId: input.commandId,
  });
  return {
    commandId: command.commandId,
    skillId: numericSkillId,
    accepted: true,
    rejected: false,
    reason: null,
    command,
  };
}

// SERVER_AGENT generic native NPC dialog. talk/next/select/close are the exact
// PA dialog actions; the Web supplies only identities/indices and never dialog
// text or NPC rules. Controller routing happens in the request handler so an
// OPENKORE character keeps the legacy .cmd path during the transition.
async function queueServerAgentNpcDialog(account, input = {}) {
  const charId = Number(account.characterId);
  if (!Number.isSafeInteger(charId) || charId <= 0)
    throw new HttpError(409, 'character_required');
  const action = String(input.action ?? '');
  const base = {
    expectedRevision: STATE_REVISION,
    commandId: input.commandId,
  };
  if (action === 'talk') {
    const npcName = String(input.npcName ?? '');
    const targetMap = String(input.targetMap ?? '');
    if (!rAthenaNpcNamePattern.test(npcName) || !/^[a-z0-9_]{1,31}$/.test(targetMap))
      throw new HttpError(422, 'invalid_transition');
    const command = await queueOwnershipCommand(account, charId, {
      action: 'talk_to_npc',
      npcName,
      targetMap,
      goal: 'dialog',
      ...base,
    });
    return { commandId: command.commandId, action: 'talk', accepted: true, rejected: false, reason: null, command };
  }
  if (action === 'next' || action === 'close') {
    const command = await queueOwnershipCommand(account, charId, {
      action: action === 'next' ? 'dialog_next' : 'dialog_close',
      ...base,
    });
    return { commandId: command.commandId, action, accepted: true, rejected: false, reason: null, command };
  }
  if (action === 'select') {
    const index = Number(input.index);
    if (!Number.isSafeInteger(index) || index < 1 || index > 254)
      throw new HttpError(422, 'invalid_transition');
    const command = await queueOwnershipCommand(account, charId, {
      action: 'dialog_select',
      index,
      ...base,
    });
    return {
      commandId: command.commandId,
      action: 'select',
      index,
      accepted: true,
      rejected: false,
      reason: null,
      command,
    };
  }
  if (action === 'input') {
    const text = String(input.text ?? '');
    if (!text || text.length > 40 || /[\r\n\0]/.test(text))
      throw new HttpError(422, 'invalid_transition');
    const command = await queueOwnershipCommand(account, charId, {
      action: 'dialog_input',
      text,
      ...base,
    });
    return {
      commandId: command.commandId,
      action: 'input',
      accepted: true,
      rejected: false,
      reason: null,
      command,
    };
  }
  throw new HttpError(422, 'invalid_transition');
}

const characterResetCooldownSeconds = 8 * 60 * 60;
async function readCharacterResetCooldowns(charId) {
  const id = Number(charId);
  if (!Number.isSafeInteger(id) || id <= 0)
    throw new HttpError(409, 'character_required');
  const output = await sql(
    `SELECT FLOOR(UNIX_TIMESTAMP()),` +
    `COALESCE(MAX(CASE WHEN \`key\`='last_stat_reset_at' THEN value END),0),` +
    `COALESCE(MAX(CASE WHEN \`key\`='last_skill_reset_at' THEN value END),0) ` +
    `FROM char_reg_num WHERE char_id=${id} AND \`index\`=0 ` +
    `AND \`key\` IN ('last_stat_reset_at','last_skill_reset_at');`,
  );
  const [nowText, statText, skillText] = String(output ?? '').split('\t');
  const serverNow = Number(nowText);
  if (!Number.isSafeInteger(serverNow) || serverNow <= 0)
    throw new HttpError(503, 'reset_cooldown_unavailable');
  const state = (valueText) => {
    const lastResetAt = Number(valueText ?? 0);
    const availableAt = lastResetAt > 0
      ? lastResetAt + characterResetCooldownSeconds : 0;
    return {
      lastResetAt,
      availableAt,
      remainingSeconds: Math.max(0, availableAt - serverNow),
      available: availableAt <= serverNow,
    };
  };
  return {
    cost: 0,
    cooldownSeconds: characterResetCooldownSeconds,
    scope: 'CHARACTER',
    serverNow,
    stat: state(statText),
    skill: state(skillText),
  };
}

async function waitForResetCommand(account, charId, commandId, pollInterval = 1000) {
  assertHandlerNativeWaitAllowed("waitForResetCommand");
  return withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::waitForResetCommand::call:waitForCommandResult", "({getOwnershipCommand:readOwnershipCommand,sleep,resultWake:p)", "waitForCommandResult", () => waitForCommandResult({ getOwnershipCommand: readOwnershipCommand, sleep, resultWake: persistentAgentResultWake }, account, charId, commandId, pollInterval));
}

// P-ASYNC-1 (I-27): while supplying, town travel (POST /api/world-map-teleport; the World Tree hub is never refused)
// and character reset are refused at their entry, before any SQL or Stop, so the supply continuation is never cancelled.
// Push read model (0 SQL), same check as the button layer (supply-travel-guard.js); Native refuses both while supplying too.
// Native's supply owner flag decides when the frame carries it (review rv-276 MINOR-2), else the phase fallback.
function refuseWhileSupplying(account, townMapId = null) {
  const snapshot = pushReadModel.snapshot(account);
  if (townMapId === null ? isSupplyTravelBlocked(snapshot?.runtimePhase, snapshot?.supplyPhase, snapshot?.supplyFlowOwns)
    : isSupplyTownTravelBlocked(townMapId, snapshot?.runtimePhase, snapshot?.supplyPhase, snapshot?.supplyFlowOwns))
    throw new HttpError(409, SUPPLY_TRAVEL_BLOCKED_TEXT, 0, 'SUPPLY_IN_PROGRESS', 'refused'); // before any write: the page closes the wait with this reason (W2); transitional, W-HUNT-a removes it (DECISIONS 2026-10-20: #293 closed, P-ASYNC-5)
}
async function queueCharacterReset(account, type, commandId) {
  assertHandlerNativeWaitAllowed("queueCharacterReset");
  const charId = Number(account.characterId);
  if (!Number.isSafeInteger(charId) || charId <= 0)
    throw new HttpError(409, 'character_required');
  if (type !== 'stat' && type !== 'skill')
    throw new HttpError(422, 'invalid_reset_type');
  if (!commandIdPattern.test(commandId))
    throw new HttpError(422, 'invalid_command_id');
  refuseWhileSupplying(account);
  return withStatCommandLock(charId, async () => {
    let prior = null;
    try {
      prior = await readOwnershipCommand(account, charId, commandId);
    } catch (error) {
      if (!(error instanceof HttpError) || error.statusCode !== 404) throw error;
    }
    const action = type === 'stat' ? 'reset_character_stat' : 'reset_character_skill';
    if (prior) {
      if (prior.action !== action) throw new HttpError(409, 'idempotency_conflict');
      return { command: await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueCharacterReset::call:waitForResetCommand", "(account,charId,commandId) @if(prior)", "waitForResetCommand", () => waitForResetCommand(account, charId, commandId)),
        cooldowns: pushReadModel.reset(charId) };
    }
    const controller = await readCharacterControllerStatus(account, charId, {
      includeFarmTarget: false,
    });
    if (!controller.available || controller.controller !== SERVER_AGENT_OWNER)
      throw new HttpError(409, 'server_agent_required');
    const cooldowns = await readCharacterResetCooldowns(charId);
    if (!cooldowns[type].available)
      throw new HttpError(409, 'reset_cooldown_active');
    let state = await readAgentStateRow(charId);
    if (!state) throw new HttpError(503, 'agent_state_unavailable');
    if (state.agentMode !== 'PERSISTENT_IDLE') {
      const stop = await queueOwnershipCommand(account, charId, {
        action: 'stop_farm', expectedRevision: Number(state.revision),
      });
      const stopped = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueCharacterReset::call:waitForResetCommand", "(account,charId,stop.commandId) @if(state.agentMode!=='PERSI)", "waitForResetCommand", () => waitForResetCommand(account, charId, stop.commandId));
      if (stopped.status !== 'CONFIRMED')
        throw new HttpError(409, 'reset_safe_stop_failed');
      state = await readAgentStateRow(charId);
      if (!state || state.agentMode !== 'PERSISTENT_IDLE')
        throw new HttpError(409, 'reset_safe_stop_failed');
    }
    const command = await queueOwnershipCommand(account, charId, {
      action, expectedRevision: Number(state.revision), commandId,
    });
    return { command: await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::queueCharacterReset::call:waitForResetCommand", "(account,charId,command.commandId)", "waitForResetCommand", () => waitForResetCommand(account, charId, command.commandId)),
      cooldowns: pushReadModel.reset(charId) };
  });
}

async function allocateStatusPoint(account, statName, input = {}) {
  if (!baseStats.has(statName)) throw new Error('無效的能力值');
  const requestedCommandId = String(input?.commandId ?? '').toLowerCase(),
    commandId = requestedCommandId || randomUUID();
  if (!commandIdPattern.test(commandId))
    throw new HttpError(400, 'commandId 格式不符');
  return await withStatCommandLock(account.characterId, async () => {
    const priorResult = cachedStatCommandResult(account.characterId, commandId);
    if (priorResult) return priorResult;
    const snapshot = await currentStatusSnapshot(instanceId(account.accountId));
    if (!snapshot) throw new Error('角色目前不在線上');
    const state = statDomainState(account.characterId, snapshot),
      commandInput = { ...input, commandId },
      expectedRevision = Number(commandInput.expectedRevision);
    if (
      commandInput.expectedRevision !== undefined &&
      (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
    )
      throw new HttpError(400, 'expectedRevision 格式不符');
    if (
      commandInput.characterId !== undefined &&
      Number(commandInput.characterId) !== Number(account.characterId)
    )
      return rememberStatCommandResult(
        account.characterId,
        commandId,
        rejectedStatResult(commandId, statName, 'character_mismatch', state),
      );
    if (
      commandInput.expectedRevision !== undefined &&
      expectedRevision !== state.statRevision
    )
      return rememberStatCommandResult(
        account.characterId,
        commandId,
        rejectedStatResult(commandId, statName, 'revision_mismatch', state),
      );
    const current = Number(state[statName]),
      available = Number(state.remainingStatPoints),
      cost = statusPointCost(current);
    if (current >= 130)
      return rememberStatCommandResult(
        account.characterId,
        commandId,
        rejectedStatResult(commandId, statName, 'stat_cap_reached', state),
      );
    if (available < cost)
      return rememberStatCommandResult(
        account.characterId,
        commandId,
        rejectedStatResult(commandId, statName, 'insufficient_points', state),
      );
    await queueCharacterCommand(account, 'stat', statName, {
      commandId,
      expectedRevision: state.statRevision,
    });
  });
}
async function queueSkillAutomation(account, input) {
  const mode = String(input.mode ?? ''),
    enabled = input.enabled === true;
  if (!['attack', 'selfRecovery', 'selfBuff'].includes(mode))
    throw new Error('無效的技能自動化類型');
  if (!enabled) {
    const action =
      mode === 'attack'
        ? 'skill_auto_attack'
        : mode === 'selfRecovery'
          ? 'skill_auto_self'
          : 'skill_auto_buff';
    return await queueCharacterCommand(account, action, 'off');
  }
  const snapshot = await currentStatusSnapshot(instanceId(account.accountId));
  if (!snapshot) throw new Error('角色目前不在線上');
  const skillId = Number(input.skillId),
    definition = skillAutomationDefinitions.get(
      `${Number(snapshot.jobId)}:${skillId}`,
    ),
    live = snapshot.skills?.find((skill) => Number(skill.id) === skillId);
  if (!definition || !live || Number(live.level) < 1)
    throw new Error('角色尚未習得此技能');
  const resolvedMode =
    definition.automationMode === 'selfRecovery'
      ? 'selfRecovery'
      : definition.automationMode === 'selfBuff'
        ? 'selfBuff'
        : definition.automationMode
          ? 'attack'
          : '';
  if (resolvedMode !== mode) throw new Error('技能自動化類型不符');
  const level = Math.min(
      Number(live.level),
      Math.max(1, Math.trunc(Number(input.level) || Number(live.level))),
    ),
    minimumSp = Number.isFinite(Number(input.minimumSp))
      ? Math.trunc(Number(input.minimumSp))
      : 20;
  if (minimumSp < 0 || minimumSp > 95)
    throw new Error('最低 SP 必須介於 0% 至 95%');
  if (mode === 'attack') {
    const resources = definition.resources ?? {},
      zenyCost = Number(resources.zenyCostByLevel?.[level - 1] ?? 0),
      requiredWeapons = Array.isArray(resources.weapons)
        ? resources.weapons
        : [],
      requiredAmmo = Array.isArray(resources.ammo) ? resources.ammo : [],
      ammoAmount = Math.max(0, Number(resources.ammoAmount) || 0),
      inventory = Array.isArray(snapshot.inventory) ? snapshot.inventory : [];
    if (zenyCost > Number(snapshot.zeny ?? 0))
      throw new Error(`Zeny 不足，此技能每次需要 ${zenyCost}`);
    const equippedWeapon = requiredWeapons.length
      ? inventory.find(
          (item) =>
            item.equipped && requiredWeapons.includes(String(item.weaponType)),
        )
      : null;
    if (requiredWeapons.length && !equippedWeapon)
      throw new Error(`技能需要裝備 ${requiredWeapons.join('／')}`);
    const ammoTypes = requiredAmmo
        .map((name) => openKoreAmmoItemTypes[name])
        .filter(Number.isInteger),
      equippedAmmo = ammoTypes.length
        ? inventory.find(
            (item) =>
              item.equipped &&
              ammoTypes.includes(Number(item.itemType)) &&
              Number(item.amount) >= ammoAmount,
          )
        : null;
    if (requiredAmmo.length && !equippedAmmo)
      throw new Error(
        `技能需要已裝備 ${requiredAmmo.join('／')} × ${ammoAmount}`,
      );
    return await queueCharacterCommand(
      account,
      'skill_auto_attack',
      `${definition.handle},${level},${minimumSp},${definition.automationMode === 'attackSelf' ? 1 : 0},${zenyCost},${requiredWeapons.join('+')},${Number(equippedAmmo?.itemId ?? 0)},${ammoAmount}`,
    );
  }
  if (mode === 'selfBuff') {
    if (!/^EFST_[A-Z0-9_]+$/.test(definition.automationStatus ?? ''))
      throw new Error('技能狀態來源不完整');
    return await queueCharacterCommand(
      account,
      'skill_auto_buff',
      `${definition.handle},${level},${minimumSp},${definition.automationStatus}`,
    );
  }
  const hpBelow = Number.isFinite(Number(input.hpBelow))
    ? Math.trunc(Number(input.hpBelow))
    : 70;
  if (hpBelow < 5 || hpBelow > 95)
    throw new Error('恢復門檻必須介於 5% 至 95%');
  return await queueCharacterCommand(
    account,
    'skill_auto_self',
    `${definition.handle},${level},${minimumSp},${hpBelow}`,
  );
}

const { serviceHealth, publicWorldHealth } = createWorldHealth({ sql });

// OPENKORE_WEB_REACHABLE = NO.
// The production Web backend no longer has ANY capability to create, spawn,
// hand off to, or return an OpenKore worker. The `openkore-instance.ps1`
// invocation and the `start.exe` spawn were physically deleted from this file.
// Historical scripts/plugins/patches remain on disk as archive only and are
// unreachable from a request. Legacy callers fail closed (no silent migration).
function openKoreWebControlRetired() {
  throw new HttpError(409, 'LEGACY_OPENKORE_MIGRATION_REQUIRED');
}
async function ensureWorker() {
  openKoreWebControlRetired();
}
function isolatedWorkerLaunchRejection(account) {
  return isolatedWorkerStartRejection({
    runtimeMode,
    databaseName,
    instanceRoot: instancesRoot,
    defaultInstanceRoot: defaultInstancesRoot,
    accountId: account?.accountId,
    characterId: account?.characterId,
    accountAllowlist: isolatedAutomationAccountAllowlist,
    characterAllowlist: isolatedAutomationCharacterAllowlist,
  });
}
// Fail fast, never silently fall back. Production mode returns null here, so
// the default path is byte-for-byte unchanged.
function authorizeWorkerLaunch(account) {
  const rejection = isolatedWorkerLaunchRejection(account);
  if (!rejection) return;
  const error = new Error(`${rejection.code}: ${rejection.reason}`);
  error.code = rejection.code;
  console.error(error.message);
  throw error;
}
async function startWorker() {
  openKoreWebControlRetired();
}
async function startWorkerOnce() {
  openKoreWebControlRetired();
}
async function stopWorker() {
  openKoreWebControlRetired();
}
async function setAutomationIntent(accountId, desired) {
  await sql(
    `INSERT INTO web_automation (account_id,desired_running,updated_at) VALUES (${Number(accountId)},${desired ? 1 : 0},${Date.now()}) ON DUPLICATE KEY UPDATE desired_running=VALUES(desired_running),updated_at=VALUES(updated_at);`,
  );
}
const defaultPreferences = Object.freeze({
  musicEnabled: true,
  soundEnabled: true,
  musicVolume: 40,
  soundVolume: 70,
  masterVolume: 100,
  damageFloatsEnabled: true,
  damageFloatSize: 14,
  damageFloatScale: 500,
  damageFloatOpacity: 100,
  damageFloatWeight: 800,
  damageFloatFont: 'classic',
  damageFloatPositionX: 72,
  damageFloatPositionY: 72,
  damageFloatArc: 100,
  petCompanionEnabled: true,
  petCompanionSpecies: 'bulbasaur',
  petCompanionSize: 72,
  petActivityLevel: 'normal',
  petIdleSleepEnabled: true,
  petReduceActivityInLog: true,
  showPetInProfile: false,
  showPetInRanking: false,
});
const preferenceVolume = (value, fallback) =>
  Number.isFinite(Number(value))
    ? Math.max(0, Math.min(100, Math.round(Number(value))))
    : fallback;
const preferenceDamageSize = (value, fallback) =>
  Number.isFinite(Number(value))
    ? Math.max(10, Math.min(28, Math.round(Number(value))))
    : fallback;
const preferenceRange = (value, fallback, minimum, maximum) =>
  Number.isFinite(Number(value))
    ? Math.max(minimum, Math.min(maximum, Math.round(Number(value))))
    : fallback;
const damageFloatFonts = new Set([
  'classic',
  'traditional',
  'arial',
  'consolas',
  'system',
]);
const petActivityLevels = new Set(['quiet', 'normal', 'lively']);
const petCompanionSpecies = new Set(['bulbasaur', 'terasoid', 'baphomet', 'angeling', 'moonlight', 'tamadora']);
async function queryPreferences(accountId) {
  const cached = preferenceCache.get(Number(accountId));
  if (cached && Date.now() - cached.at < 60000) return { ...cached.value };
  const output = await sql(
    `SELECT music_enabled,sound_enabled,music_volume,sound_volume,damage_floats_enabled,damage_float_size,damage_float_scale,damage_float_opacity,damage_float_weight,damage_float_font,damage_float_position_x,damage_float_position_y,damage_float_arc,pet_companion_enabled,pet_companion_species,pet_companion_size,pet_activity_level,pet_idle_sleep_enabled,pet_reduce_activity_in_log,show_pet_in_profile,show_pet_in_ranking,master_volume FROM web_preferences WHERE account_id=${Number(accountId)} LIMIT 1;`,
  );
  if (!output) {
    const value = { ...defaultPreferences };
    preferenceCache.set(Number(accountId), { at: Date.now(), value });
    return value;
  }
  const row = output.split('\t');
  const value = {
    musicEnabled: row[0] === '1',
    soundEnabled: row[1] === '1',
    musicVolume: Number(row[2]),
    soundVolume: Number(row[3]),
    damageFloatsEnabled: row[4] === '1',
    damageFloatSize: Number(row[5]),
    damageFloatScale: Number(row[6]),
    damageFloatOpacity: Number(row[7]),
    damageFloatWeight: Number(row[8]),
    damageFloatFont: damageFloatFonts.has(row[9]) ? row[9] : 'classic',
    damageFloatPositionX: Number(row[10]),
    damageFloatPositionY: Number(row[11]),
    damageFloatArc: Number(row[12]),
    petCompanionEnabled: row[13] === '1',
    petCompanionSpecies: petCompanionSpecies.has(row[14]) ? row[14] : 'bulbasaur',
    petCompanionSize: preferenceRange(row[15], 72, 48, 1200),
    petActivityLevel: petActivityLevels.has(row[16]) ? row[16] : 'normal',
    petIdleSleepEnabled: row[17] === '1',
    petReduceActivityInLog: row[18] === '1',
    showPetInProfile: row[19] === '1',
    showPetInRanking: row[20] === '1',
    masterVolume: preferenceVolume(row[21], 100),
  };
  preferenceCache.set(Number(accountId), { at: Date.now(), value });
  return { ...value };
}
async function savePreferences(accountId, input) {
  const current = await queryPreferences(accountId),
    next = {
      musicEnabled:
        typeof input.musicEnabled === 'boolean'
          ? input.musicEnabled
          : current.musicEnabled,
      soundEnabled:
        typeof input.soundEnabled === 'boolean'
          ? input.soundEnabled
          : current.soundEnabled,
      musicVolume: preferenceVolume(input.musicVolume, current.musicVolume),
      soundVolume: preferenceVolume(input.soundVolume, current.soundVolume),
      masterVolume: preferenceVolume(input.masterVolume, current.masterVolume),
      damageFloatsEnabled:
        typeof input.damageFloatsEnabled === 'boolean'
          ? input.damageFloatsEnabled
          : current.damageFloatsEnabled,
      damageFloatSize: preferenceDamageSize(
        input.damageFloatSize,
        current.damageFloatSize,
      ),
      damageFloatScale: preferenceRange(
        input.damageFloatScale,
        current.damageFloatScale,
        10,
        1000,
      ),
      damageFloatOpacity: preferenceRange(
        input.damageFloatOpacity,
        current.damageFloatOpacity,
        10,
        100,
      ),
      damageFloatWeight: [400, 500, 600, 700, 800, 900].includes(
        Number(input.damageFloatWeight),
      )
        ? Number(input.damageFloatWeight)
        : current.damageFloatWeight,
      damageFloatFont: damageFloatFonts.has(String(input.damageFloatFont))
        ? String(input.damageFloatFont)
        : current.damageFloatFont,
      damageFloatPositionX: preferenceRange(
        input.damageFloatPositionX,
        current.damageFloatPositionX,
        0,
        100,
      ),
      damageFloatPositionY: preferenceRange(
        input.damageFloatPositionY,
        current.damageFloatPositionY,
        0,
        100,
      ),
      damageFloatArc: preferenceRange(
        input.damageFloatArc,
        current.damageFloatArc,
        0,
        200,
      ),
      petCompanionEnabled:
        typeof input.petCompanionEnabled === 'boolean'
          ? input.petCompanionEnabled
          : current.petCompanionEnabled,
      petCompanionSpecies: petCompanionSpecies.has(String(input.petCompanionSpecies))
        ? String(input.petCompanionSpecies)
        : current.petCompanionSpecies,
      petCompanionSize: preferenceRange(
        input.petCompanionSize,
        current.petCompanionSize,
        48,
        1200,
      ),
      petActivityLevel: petActivityLevels.has(String(input.petActivityLevel))
        ? String(input.petActivityLevel)
        : current.petActivityLevel,
      petIdleSleepEnabled:
        typeof input.petIdleSleepEnabled === 'boolean'
          ? input.petIdleSleepEnabled
          : current.petIdleSleepEnabled,
      petReduceActivityInLog:
        typeof input.petReduceActivityInLog === 'boolean'
          ? input.petReduceActivityInLog
          : current.petReduceActivityInLog,
      showPetInProfile:
        typeof input.showPetInProfile === 'boolean'
          ? input.showPetInProfile
          : current.showPetInProfile,
      showPetInRanking:
        typeof input.showPetInRanking === 'boolean'
          ? input.showPetInRanking
          : current.showPetInRanking,
    };
  await sql(
    `INSERT INTO web_preferences (account_id,music_enabled,sound_enabled,music_volume,sound_volume,damage_floats_enabled,damage_float_size,damage_float_scale,damage_float_opacity,damage_float_weight,damage_float_font,damage_float_position_x,damage_float_position_y,damage_float_arc,pet_companion_enabled,pet_companion_species,pet_companion_size,pet_activity_level,pet_idle_sleep_enabled,pet_reduce_activity_in_log,show_pet_in_profile,show_pet_in_ranking,master_volume,updated_at) VALUES (${Number(accountId)},${next.musicEnabled ? 1 : 0},${next.soundEnabled ? 1 : 0},${next.musicVolume},${next.soundVolume},${next.damageFloatsEnabled ? 1 : 0},${next.damageFloatSize},${next.damageFloatScale},${next.damageFloatOpacity},${next.damageFloatWeight},'${next.damageFloatFont}',${next.damageFloatPositionX},${next.damageFloatPositionY},${next.damageFloatArc},${next.petCompanionEnabled ? 1 : 0},'${next.petCompanionSpecies}',${next.petCompanionSize},'${next.petActivityLevel}',${next.petIdleSleepEnabled ? 1 : 0},${next.petReduceActivityInLog ? 1 : 0},${next.showPetInProfile ? 1 : 0},${next.showPetInRanking ? 1 : 0},${next.masterVolume},${Date.now()}) ON DUPLICATE KEY UPDATE music_enabled=VALUES(music_enabled),sound_enabled=VALUES(sound_enabled),music_volume=VALUES(music_volume),sound_volume=VALUES(sound_volume),damage_floats_enabled=VALUES(damage_floats_enabled),damage_float_size=VALUES(damage_float_size),damage_float_scale=VALUES(damage_float_scale),damage_float_opacity=VALUES(damage_float_opacity),damage_float_weight=VALUES(damage_float_weight),damage_float_font=VALUES(damage_float_font),damage_float_position_x=VALUES(damage_float_position_x),damage_float_position_y=VALUES(damage_float_position_y),damage_float_arc=VALUES(damage_float_arc),pet_companion_enabled=VALUES(pet_companion_enabled),pet_companion_species=VALUES(pet_companion_species),pet_companion_size=VALUES(pet_companion_size),pet_activity_level=VALUES(pet_activity_level),pet_idle_sleep_enabled=VALUES(pet_idle_sleep_enabled),pet_reduce_activity_in_log=VALUES(pet_reduce_activity_in_log),show_pet_in_profile=VALUES(show_pet_in_profile),show_pet_in_ranking=VALUES(show_pet_in_ranking),master_volume=VALUES(master_volume),updated_at=VALUES(updated_at);`,
  );
  preferenceCache.set(Number(accountId), { at: Date.now(), value: next });
  return next;
}

function safeTarget(base, pathname) {
  const target = normalize(join(base, pathname));
  const rel = relative(base, target);
  return !rel.startsWith('..') && !isAbsolute(rel) ? target : null;
}

async function loadRathenaMapCache() {
  if (!rathenaMapCachePromise) {
    rathenaMapCachePromise = (async () => {
      const maps = new Map();
      for (const path of [
        join(rAthenaRuntimeRoot, 'db', 'import', 'map_cache.dat'),
        join(rAthenaRuntimeRoot, 'db', 're', 'map_cache.dat'),
        join(rAthenaRuntimeRoot, 'db', 'map_cache.dat'),
      ]) {
        try {
          for (const [name, map] of parseRathenaMapCache(
            await readFile(path),
          )) {
            if (!maps.has(name)) maps.set(name, map);
          }
        } catch {
          // An optional cache may be absent; continue to the next source.
        }
      }
      return maps;
    })();
  }
  return await rathenaMapCachePromise;
}

async function runtimeMapField(mapName) {
  if (mapFieldResponseCache.has(mapName))
    return mapFieldResponseCache.get(mapName);

  const fieldsRoot = join(runtime, 'openkore', 'fields');
  const target = safeTarget(fieldsRoot, `${mapName}.fld2.gz`);
  if (target) {
    try {
      const content = await readFile(target);
      if (validFld2(gunzipSync(content))) {
        const result = { content, source: 'openkore-runtime' };
        mapFieldResponseCache.set(mapName, result);
        return result;
      }
    } catch {
      // Missing or invalid OpenKore fields fall through to the server cache.
    }
  }

  const map = (await loadRathenaMapCache()).get(mapName);
  if (!map) return null;
  try {
    const rawCells = inflateSync(map.compressed);
    if (rawCells.length !== map.width * map.height) return null;
    const fld2 = Buffer.alloc(rawCells.length + 4);
    fld2.writeUInt16LE(map.width, 0);
    fld2.writeUInt16LE(map.height, 2);
    const fld2CellByGatType = Uint8Array.from([1, 0, 4, 5, 6, 10, 8]);
    for (let index = 0; index < rawCells.length; index += 1)
      fld2[index + 4] = fld2CellByGatType[rawCells[index]] ?? 0;
    const result = {
      content: gzipSync(fld2, { level: 9 }),
      source: 'rathena-cache',
    };
    mapFieldResponseCache.set(mapName, result);
    return result;
  } catch {
    return null;
  }
}

async function serveRuntimeMapField(pathname, response) {
  const match = pathname.match(/^\/ro\/maps\/([^/]+)\.fld2\.bin$/i);
  if (!match) return false;
  let mapName;
  try {
    mapName = decodeURIComponent(match[1]);
  } catch {
    return false;
  }
  if (!/^[a-z0-9_@-]{1,24}$/i.test(mapName)) return false;
  const field = await runtimeMapField(mapName);
  if (!field) return false;
  response.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-encoding': 'gzip',
    'content-length': field.content.length,
    'cache-control': 'public, max-age=3600',
    'x-ro-map-source': field.source,
    ...securityHeaders,
  });
  response.end(field.content);
  return true;
}
// Host-based surface split: the Admin hostname must land on the Server Ops
// surface at `/`, never on the Player Web login. Only the root path differs;
// /admin/* and /api/* are unchanged, and play/localhost are untouched.
const adminSurfaceHosts = new Set(
  String(process.env.RO_ADMIN_HOSTS ?? 'admin.g8land.com')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean),
);
function isAdminSurfaceHost(request) {
  const host = String(request?.headers?.host ?? '')
    .split(':')[0]
    .toLowerCase();
  return adminSurfaceHosts.has(host);
}
async function serveFile(pathname, response, request) {
  const isPublic = pathname.startsWith('/ro/');
  if (pathname.startsWith('/admin/') &&
      !isAdminSurfaceHost(request) && !adminActorFromRequest(request))
    return false;
  // Admin host root must redirect to the Server Ops document at its REAL url so
  // that the document's relative assets (./server-ops.js, styles) resolve under
  // /admin/ instead of / (which 404s and leaves the page stuck at 載入中).
  if (!isPublic && pathname === '/' && isAdminSurfaceHost(request)) {
    response.writeHead(302, { location: '/admin/server-ops.html', ...securityHeaders });
    response.end();
    return true;
  }
  const base = isPublic ? publicRoot : webRoot,
    requested = isPublic
      ? pathname.slice(1)
      : pathname === '/'
        ? 'index.html'
        : pathname.slice(1),
    target = productionItemDropFile(root, pathname) ?? safeTarget(base, requested);
  if (!target) return false;
  try {
    // Theme films are streamed in byte ranges; iOS Safari requires 206 for video.
    if (extname(target).toLowerCase() === '.mp4') return await serveMediaRange(target, response, request);
    const content = await readFile(target);
    if (serveServiceEntryMedia(pathname, content, response, request, securityHeaders)) return true;
    return serveStaticContent(pathname, target, content, response, request, mime, securityHeaders);
  } catch {
    return await serveRuntimeMapField(pathname, response);
  }
}
async function serveMediaRange(target, response, request) {
  const content = await readFile(target);
  const size = content.length;
  const headers = {
    'content-type': mime['.mp4'],
    'accept-ranges': 'bytes',
    'cache-control': 'public, max-age=86400',
    ...securityHeaders,
  };
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(request?.headers?.range ?? '').trim());
  if (!match || (!match[1] && !match[2])) {
    response.writeHead(200, { ...headers, 'content-length': size });
    response.end(content);
    return true;
  }
  let start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  let end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!(start <= end && start < size)) {
    response.writeHead(416, { ...headers, 'content-range': `bytes */${size}` });
    response.end();
    return true;
  }
  response.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}`,
    'content-length': end - start + 1 });
  response.end(content.subarray(start, end + 1));
  return true;
}
function sessionCookie(token, request, maxAgeSeconds = 604800) {
  const secure =
    request.headers['cf-connecting-ip'] ||
    String(request.headers['x-forwarded-proto'] ?? '')
      .split(',')[0]
      .trim() === 'https';
  const boundedMaxAge = Math.max(1, Math.min(604800, Number(maxAgeSeconds) || 604800));
  return `ro_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${boundedMaxAge}${secure ? '; Secure' : ''}`;
}

// PHASE_4B_ADMIN_FIXTURE_NAVIGATION_PRODUCER: the Admin surface may submit a
// bounded fixture movement intent for an already-authorized test character.
// The route is resolved here and delivered through the existing ownership
// command contract. No player session, projection write, Social dispatch or
// second navigation executor is introduced.
async function runAdminFixtureNavigation(charId, input) {
  const id = Number(charId);
  const identity = await readAdminCharacterIdentity(id);
  const parsed = parseAdminFixtureNavigationInput(input);
  if (!parsed.ok) throw new HttpError(422, parsed.reason);
  if (!mapRoutingIndex.maps?.[parsed.targetMap])
    throw new HttpError(409, 'target_map_unresolved');

  const rollout = await readPersistentAgentRollout(
    sql,
    identity.accountId,
    id,
  );
  if (!rollout.allowed) throw new HttpError(403, rollout.reason);

  const snapshot = await readAdminAgentSnapshot(id);
  const stateRow = snapshot.stateRow;
  const live = snapshot.live;
  if (
    !stateRow ||
    stateRow.controlOwner !== SERVER_AGENT_OWNER ||
    stateRow.ownershipState !== SERVER_AGENT_OWNER ||
    !stateRow.agentEnabled
  )
    throw new HttpError(409, 'agent_not_owner');
  if (!live?.resident || !live.fresh || !live.map)
    throw new HttpError(409, 'agent_position_unavailable');

  const latestNavigation = await readLatestNoviceCommand(id, 'start_navigation');
  if (
    pendingRelocations.has(id) ||
    navigationCommandIsPending(latestNavigation?.status)
  )
    throw new HttpError(409, 'navigation_already_pending');

  const plan = live.map === parsed.targetMap
    ? { route: null, reason: 'already_at_destination' }
    : planWebRelocation(
      await serverAgentWarpGraph(),
      live.map,
      parsed.targetMap,
    );
  const route = buildAdminFixtureNavigationRoute({
    currentMap: live.map,
    targetMap: parsed.targetMap,
    targetX: parsed.targetX,
    targetY: parsed.targetY,
    resolvedRoute: plan.route,
  });
  if (!route) throw new HttpError(409, 'route_failed');

  const account = { accountId: identity.accountId, characterId: id };
  const command = await queueOwnershipCommand(
    account,
    id,
    { action: 'start_navigation', expectedRevision: Number(stateRow.revision) },
    { route },
  );
  await recordRolloutEvent(sql, {
    accountId: identity.accountId,
    charId: id,
    eventType: 'ADMIN_FIXTURE_NAVIGATION_QUEUED',
    commandId: command.commandId,
  }).catch(() => {});
  return {
    ok: true,
    charId: id,
    executor: SERVER_AGENT_OWNER,
    target: {
      map: parsed.targetMap,
      x: parsed.targetX,
      y: parsed.targetY,
    },
    command,
  };
}

async function readCharacterBaseLevel(account) {
  const output = await sql(
    `SELECT base_level FROM \`char\` WHERE char_id=${Number(account.characterId)} AND account_id=${Number(account.accountId)} LIMIT 1;`,
  );
  if (!output) return null;
  const level = Number(output.trim());
  return Number.isSafeInteger(level) && level >= 1 ? level : null;
}

async function ensureDefaultGrindTarget(account, existingTarget) {
  if (existingTarget?.source === FARM_MAP_SOURCE.PLAYER_OVERRIDE)
    return existingTarget;
  // A legacy record without source is preserved and excluded from automatic
  // policy writes until a player explicitly chooses a map again.
  if (existingTarget?.legacyUnclassified) return existingTarget;
  let baseLevel;
  try {
    baseLevel = await readCharacterBaseLevel(account);
  } catch {
    return existingTarget;
  }
  if (baseLevel === null) return existingTarget;
  const resolved = resolveDefaultFarmTarget(firstJobContent, baseLevel);
  const eligibility = farmMapEligibility(resolved.mapId);
  if (!eligibility.map || !eligibility.farmable) return existingTarget;
  if (
    existingTarget?.source === FARM_MAP_SOURCE.DEFAULT_POLICY &&
    existingTarget.mapId === resolved.mapId
  )
    return existingTarget;
  const target = {
    mapId: resolved.mapId,
    name: eligibility.map.name ?? resolved.mapId,
    levelRange: eligibility.map.levelRange ?? null,
    source: FARM_MAP_SOURCE.DEFAULT_POLICY,
    updatedAt: Date.now(),
  };
  const targetPath = join(
    instancesRoot,
    instanceId(account.accountId),
    'grind-target.json',
  );
  try {
    await writeJsonAtomic(targetPath, target);
  } catch {
    return existingTarget;
  }
  observationConfigCache.set(`grind:${Number(account.accountId)}`, {
    at: Date.now(),
    value: target,
    pending: null,
  });
  return target;
}

async function handleAdminFixtureNavigationRequest(url, request, response) {
  const match = url.pathname.match(
    /^\/api\/admin\/characters\/(\d{1,10})\/agent\/fixture-navigation$/,
  );
  if (!match) return false;
  const requestedCharId = Number(match[1]);
  if (!isAdminSurfaceHost(request)) {
    await recordRolloutEvent(sql, {
      accountId: 0,
      charId: requestedCharId,
      eventType: 'ADMIN_FIXTURE_NAVIGATION_REJECTED',
      errorCode: 'admin_auth_required',
    }).catch(() => {});
    json(response, 403, { error: 'admin_auth_required' });
    return true;
  }
  if (request.method !== 'POST') {
    json(response, 405, { error: 'method_not_allowed' });
    return true;
  }
  if (adminAgentOperationLocks.has(requestedCharId)) {
    json(response, 409, {
      ok: false,
      charId: requestedCharId,
      action: 'fixture_navigation',
      phase: 'failed',
      error: 'operation_in_progress',
      blocker: 'operation_in_progress',
    });
    return true;
  }
  adminAgentOperationLocks.set(requestedCharId, 'fixture_navigation');
  try {
    const result = await runAdminFixtureNavigation(
      requestedCharId,
      await requestBody(request),
    );
    json(response, 202, result);
  } catch (error) {
    const blocker =
      error instanceof HttpError ? error.message : 'fixture_navigation_failed';
    await recordRolloutEvent(sql, {
      accountId: 0,
      charId: requestedCharId,
      eventType: 'ADMIN_FIXTURE_NAVIGATION_REJECTED',
      errorCode: blocker,
    }).catch(() => {});
    console.error(
      `Admin fixture navigation failed char=${requestedCharId}:`,
      error,
    );
    json(response, error instanceof HttpError ? error.statusCode : 500, {
      ok: false,
      charId: requestedCharId,
      action: 'fixture_navigation',
      phase: 'failed',
      error: blocker,
      blocker,
    });
  } finally {
    adminAgentOperationLocks.delete(requestedCharId);
  }
  return true;
}

const adminTestFixtureTransportContext = createAdminTestFixtureContext({ adminActorFromRequest, loopbackRequest, isAdminSurfaceHost });
const handleCrSupplyConfigTest = withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::handleCrSupplyConfigTest::pass:createCrSupplyConfigTestRoute#0", "", "createCrSupplyConfigTestRoute", () => createCrSupplyConfigTestRoute({ instancesRoot,
  readIdentity: readAdminCharacterIdentity, readConfig: readPlayerConfig, saveConfig: savePlayerConfig,
  readNative: async account => ({ controller: await readCharacterControllerStatus(account, account.characterId),
    ownership: await getOwnershipStatus(account, account.characterId) }),
  readCommand: (account, id) => readOwnershipCommand(account, account.characterId, id), locks: adminAgentOperationLocks,
  resolveAdminContext: adminTestFixtureTransportContext, requestBody, json }));

async function grantNativeTestFixtureCommand(normalized) {
  // One short-lived command grant satisfies Native's existing session check.
  // It is never a Browser credential or a Player Web session.
  await sql(`CREATE TABLE IF NOT EXISTS web_admin_sessions (
    session_hash CHAR(64) NOT NULL PRIMARY KEY,
    session_id CHAR(36) NOT NULL UNIQUE,
    actor_admin_id VARCHAR(128) NOT NULL,
    auth_method VARCHAR(48) NOT NULL,
    created_from VARCHAR(64) NOT NULL,
    created_at BIGINT UNSIGNED NOT NULL,
    expires_at BIGINT UNSIGNED NOT NULL,
    revoked_at BIGINT UNSIGNED NULL,
    INDEX admin_session_actor_idx (actor_admin_id),
    INDEX admin_session_expiry_idx (expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
  const createdAt = Date.now();
  const sessionHash = createHash('sha256').update(normalized.adminSessionId).digest('hex');
  const createdFrom = ['M1_FLY_SUPPLY_V1', 'M1_ECONOMY_SETUP_V1',
    'M1_ECONOMY_CLEANUP_V1', 'M1_TEST_PLAYER_HEALTH_V1', 'M1_REFINE_SETUP_V1',
    'M1_REFINE_CLEANUP_V1'].includes(normalized.createdFrom)
    ? normalized.createdFrom : 'TEST_FIXTURE_COMMAND';
  await sql(`INSERT INTO web_admin_sessions
    (session_hash,session_id,actor_admin_id,auth_method,created_from,created_at,expires_at,revoked_at)
    VALUES ('${sessionHash}','${escapeSql(normalized.adminSessionId)}',
    '${escapeSql(normalized.adminActorId)}','${escapeSql(normalized.adminAuthMethod)}',
    '${createdFrom}',${createdAt},${createdAt + 300000},NULL);`);
}

async function handleAdminTestFixtureCommand(url, request, response) {
  const isSubmit = url.pathname === '/api/admin/test-fixture/command';
  const resultMatch = url.pathname.match(/^\/api\/admin\/test-fixture\/command\/([0-9a-f-]{36})$/i);
  const isM1Submit = url.pathname === '/api/admin/test-fixture/m1-acceptance';
  const m1ResultMatch = url.pathname.match(/^\/api\/admin\/test-fixture\/m1-acceptance\/([0-9a-f-]{36})$/i);
  if (!isSubmit && !resultMatch && !isM1Submit && !m1ResultMatch) return false;
  const adminContext = adminTestFixtureTransportContext(request);
  if (!adminContext || ((isM1Submit || m1ResultMatch) && adminContext.authMethod !== 'LOCAL_ADMIN_TOKEN')) {
    json(response, 403, { error: 'admin_auth_required' });
    return true;
  }
  if (((isSubmit || isM1Submit) && request.method !== 'POST') ||
      ((resultMatch || m1ResultMatch) && request.method !== 'GET')) {
    json(response, 405, { error: 'method_not_allowed' });
    return true;
  }
  if (!fixtureTransportEnabled((isM1Submit || m1ResultMatch) ? 'M1_ACCEPTANCE' : 'GENERIC')) {
    json(response, 503, { error: 'fixture_transport_disabled' });
    return true;
  }
  try {
    const registry = JSON.parse(await readFile(
      new URL('../../docs/project-control/canonical-test-fixtures.json', import.meta.url), 'utf8'));
    const transport = (isM1Submit || m1ResultMatch
      ? createM1AcceptanceFixtureTransport : createTestFixtureCommandTransport)({
      sql, escapeSql, registry,
      audit: (event) => recordRolloutEvent(sql, event),
      nativeGrant: grantNativeTestFixtureCommand,
      wake: notifyPersistentAgentCommand,
    });
    const result = (isSubmit || isM1Submit)
      ? await transport.submit(await requestBody(request),
        { ...adminContext, sessionId: randomUUID() })
      : m1ResultMatch
        ? await transport.result(m1ResultMatch[1], adminContext)
        : await transport.result(resultMatch[1], url.searchParams.get('fixtureRole'), adminContext);
    json(response, result.status, result.body);
  } catch {
    console.error('Admin test fixture command unavailable.');
    json(response, 503, { error: 'fixture_command_unavailable' });
  }
  return true;
}

async function createSupportSession(request, body) {
  const actorAdminId = adminActorFromRequest(request);
  if (!actorAdminId) throw new HttpError(403, 'admin_auth_required');
  const normalized = normalizeSupportSessionInput(body);
  if (!normalized.ok) throw new HttpError(422, normalized.error);
  const charOutput = await sql(`SELECT c.char_id,c.account_id,l.userid,c.name
    FROM \`char\` c JOIN login l ON l.account_id=c.account_id
    WHERE c.char_id=${normalized.effectiveCharId} LIMIT 1;`);
  if (!charOutput) throw new HttpError(404, 'character_not_found');
  const [charId, accountId, username, characterName] = charOutput.split('\t');
  if (body.effectiveAccountId != null && Number(body.effectiveAccountId) !== Number(accountId))
    throw new HttpError(403, 'support_effective_account_mismatch');
  const supportSessionId = randomUUID();
  const token = randomBytes(32).toString('hex');
  const now = normalized.createdAt;
  await sql(`DELETE FROM web_sessions WHERE expires_at<=${now};
    INSERT INTO web_sessions (token_hash,account_id,created_at,expires_at,support_session_id,actor_admin_id,effective_char_id,support_reason,support_mode,created_from,support_revoked_at)
    VALUES ('${tokenHash(token)}',${Number(accountId)},${now},${normalized.expiresAt},'${supportSessionId}','${escapeSql(actorAdminId)}',${Number(charId)},'${escapeSql(normalized.reason)}','${normalized.mode}','${SUPPORT_SESSION_CREATED_FROM}',NULL);`);
  const context = {
    supportSessionId, actorAdminId, accountId: Number(accountId), characterId: Number(charId),
    reason: normalized.reason, mode: normalized.mode, createdFrom: SUPPORT_SESSION_CREATED_FROM,
    createdAt: now, expiresAt: normalized.expiresAt,
  };
  await recordSupportSessionEvent({
    ...context,
    effectiveAccountId: Number(accountId),
    effectiveCharId: Number(charId),
    eventType: 'SUPPORT_SESSION_CREATED',
    traceId: request.headers['x-scenario-trace-id'] ?? null,
    occurredAt: now,
  });
  return {
    supportSession: {
      ...supportContextView(context),
      effectiveAccountId: Number(accountId),
      effectiveCharId: Number(charId),
      effectiveUsername: username,
      effectiveCharacterName: characterName,
    },
    token,
  };
}

async function listSupportSessions(request) {
  if (!adminActorFromRequest(request)) throw new HttpError(403, 'admin_auth_required');
  const now = Date.now();
  await sql(`UPDATE web_sessions SET support_revoked_at=${now}
    WHERE support_session_id IS NOT NULL AND support_revoked_at IS NULL AND expires_at<=${now};`).catch(() => {});
  const output = await sql(`SELECT support_session_id,actor_admin_id,account_id,effective_char_id,support_reason,support_mode,created_from,created_at,expires_at
    FROM web_sessions WHERE support_session_id IS NOT NULL AND support_revoked_at IS NULL AND expires_at>${now}
    ORDER BY created_at DESC LIMIT 100;`);
  return {
    sessions: (output ? output.split(/\r?\n/).filter(Boolean) : []).map((line) => {
      const row = line.split('\t');
      return supportContextView({
        supportSessionId: row[0], actorAdminId: row[1], accountId: Number(row[2]), characterId: Number(row[3]),
        reason: row[4], mode: row[5], createdFrom: row[6], createdAt: Number(row[7]), expiresAt: Number(row[8]),
      });
    }),
  };
}

async function revokeSupportSession(request, supportSessionId) {
  if (!adminActorFromRequest(request)) throw new HttpError(403, 'admin_auth_required');
  if (!/^[0-9a-f-]{36}$/i.test(supportSessionId)) throw new HttpError(422, 'support_session_invalid');
  const now = Date.now();
  const output = await sql(`SELECT support_session_id,actor_admin_id,account_id,effective_char_id,support_reason,support_mode,created_from,created_at,expires_at,support_revoked_at
    FROM web_sessions WHERE support_session_id='${escapeSql(supportSessionId)}' LIMIT 1;`);
  if (!output) throw new HttpError(404, 'support_session_not_found');
  const row = output.split('\t');
  const context = {
    supportSessionId: row[0], actorAdminId: row[1], accountId: Number(row[2]), characterId: Number(row[3]),
    reason: row[4], mode: row[5], createdFrom: row[6], createdAt: Number(row[7]), expiresAt: Number(row[8]),
  };
  if (!row[9] || row[9] === 'NULL') {
    await sql(`UPDATE web_sessions SET support_revoked_at=${now} WHERE support_session_id='${escapeSql(supportSessionId)}' AND support_revoked_at IS NULL;`);
    await recordSupportSessionEvent({
      ...context,
      effectiveAccountId: context.accountId,
      effectiveCharId: context.characterId,
      eventType: 'SUPPORT_SESSION_REVOKED',
      traceId: request.headers['x-scenario-trace-id'] ?? null,
      occurredAt: now,
    });
  }
  for (const [hash, cached] of sessionCache)
    if (cached.account?.supportSessionId === supportSessionId) webAuthSession.invalidate(hash);
  return { revoked: true, supportSessionId, revokedAt: now };
}

async function revokeSupportSessionByHolder(request, context) {
  if (!context?.supportSessionId) throw new HttpError(401, 'support_session_required');
  const now = Date.now();
  await sql(`UPDATE web_sessions SET support_revoked_at=${now}
    WHERE support_session_id='${escapeSql(context.supportSessionId)}' AND support_revoked_at IS NULL;`);
  await recordSupportSessionEvent({
    ...context,
    effectiveAccountId: context.accountId,
    effectiveCharId: context.characterId,
    eventType: 'SUPPORT_SESSION_REVOKED',
    traceId: request.headers['x-scenario-trace-id'] ?? null,
    occurredAt: now,
  }).catch(() => {});
  for (const [hash, cached] of sessionCache)
    if (cached.account?.supportSessionId === context.supportSessionId) webAuthSession.invalidate(hash);
  return { revoked: true, supportSessionId: context.supportSessionId, revokedAt: now };
}

function adminRecoveryTransportContext(request) {
  return adminTestFixtureTransportContext(request);
}

async function grantNativeQuarantineRecovery({ sessionId, actorAdminId, authMethod }) {
  // This short-lived Native command grant is neither a Browser nor a Player session.
  await sql(`CREATE TABLE IF NOT EXISTS web_admin_sessions (
    session_hash CHAR(64) NOT NULL PRIMARY KEY,
    session_id CHAR(36) NOT NULL UNIQUE,
    actor_admin_id VARCHAR(128) NOT NULL,
    auth_method VARCHAR(48) NOT NULL,
    created_from VARCHAR(64) NOT NULL,
    created_at BIGINT UNSIGNED NOT NULL,
    expires_at BIGINT UNSIGNED NOT NULL,
    revoked_at BIGINT UNSIGNED NULL,
    INDEX admin_session_actor_idx (actor_admin_id),
    INDEX admin_session_expiry_idx (expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
  const createdAt = Date.now();
  const sessionHash = createHash('sha256').update(sessionId).digest('hex');
  await sql(`INSERT INTO web_admin_sessions
    (session_hash,session_id,actor_admin_id,auth_method,created_from,created_at,expires_at,revoked_at)
    VALUES ('${sessionHash}','${escapeSql(sessionId)}','${escapeSql(actorAdminId)}',
      '${escapeSql(authMethod)}','QUARANTINE_RECOVERY',${createdAt},${createdAt + 300000},NULL);`);
}

const handleAdminRescueRequest = withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::handleAdminRescueRequest::pass:createAdminRescueRoute#0", "", "createAdminRescueRoute", () => createAdminRescueRoute({
  wake: notifyPersistentAgentCommand,
  resolveContext: adminRecoveryTransportContext, originAllowed: mutationOriginAllowed,
  requestBody, json, sql, escapeSql, instancesRoot,
  outputRoot: join(root, '.local', 'ro-stack', 'admin-rescue'),
  issueGrant: grantNativeQuarantineRecovery, locks: adminAgentOperationLocks,
  maxLiveAgeMs: LIVE_STATUS_MAX_AGE_MS,
  readIdentity: readAdminCharacterIdentity, readState: readAgentStateRow,
  readLive: readPersistentAgentLiveStatusView, readKafra: readKafraSnapshot,
  readConfig: (account) => loadCanonicalConfig({ instancesRoot,
    accountId: account.accountId, characterId: account.characterId, persistMigration: false }),
  saveConfig: (account, body) => saveCanonicalConfig({ instancesRoot,
    accountId: account.accountId, characterId: account.characterId, ...body }),
  queueCommand: queueOwnershipCommand, readCommand: readOwnershipCommand,
  selectMap: queueManualRainbowIntent, supplyEnabled: () => nativeSupplyPolicyCommandEnabled,
  farm: { operations: farmOperations, pending: pendingRelocations, deferred: deferredFarmResume,
    waitCommand: waitForResetCommand,
    writeMarker: (account, value) => writeJsonAtomic(persistedRelocationPath(account.accountId), value) },
}));

// One result read for an explicitly queued action. Connect uses Native full only.
async function loadStateSsePayload(viewer) {
  const chunks = [];
  const capture = Object.assign(new EventEmitter(), {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    setHeader() {},
    getHeader() {},
    removeHeader() {},
    writeHead(status) { capture.statusCode = status; capture.headersSent = true; return capture; },
    write(chunk) { chunks.push(Buffer.from(chunk)); return true; },
    end(chunk) {
      if (chunk) chunks.push(Buffer.from(chunk));
      capture.writableEnded = true;
      capture.emit('finish');
    },
  });
  const request = Object.assign(new EventEmitter(), {
    method: 'GET',
    url: `/api/state?${viewer.query}`,
    headers: { ...viewer.request.headers, accept: 'application/json' },
    socket: viewer.request.socket,
  });
  await handleDashboardRequest(request, capture);
  const text = Buffer.concat(chunks).toString('utf8');
  const body = capture.statusCode === 200 ? JSON.parse(text) : null;
  // Inventory always belongs to Native full/delta, including while its first bag is missing.
  if (body) {
    delete body.inventory;
    delete body.inventoryGeneration;
    if (body.derived) { delete body.derived.inventory; delete body.derived.inventoryGeneration; }
    if (body.domainRevisions) delete body.domainRevisions.inventory;
  }
  return { status: capture.statusCode, body };
}

// Safety net only (G8L-211 (c)): one statement for the budgeted slice of pushed characters, at most every 5 s and only while a
// stream is open. The result is compared with the Native mirror and logged.
// The session is not checked here: it is validated when the stream connects.
async function readStateSseFingerprints(charIds) {
  const ids = charIds.filter((id) => Number.isSafeInteger(id) && id > 0);
  const fingerprints = new Map();
  if (!ids.length) return fingerprints;
  // Match readNativeFarmStats: latest FARM_SESSION_STARTED through its first
  // FARM_SESSION_STOPPED, inclusive. This stays in the one budgeted query;
  // a mismatch never starts a follow-up read. No session is unknown, not zero.
  const output = await sql(
    `WITH farm_start AS (` +
      `SELECT char_id,MAX(event_id) AS event_id FROM persistent_life_event ` +
      `WHERE char_id IN (${ids.join(',')}) AND event_type='FARM_SESSION_STARTED' GROUP BY char_id),` +
      `farm_stop AS (SELECT e.char_id,MIN(e.event_id) AS event_id FROM persistent_life_event e ` +
      `JOIN farm_start s ON s.char_id=e.char_id AND e.event_id>s.event_id ` +
      `WHERE e.event_type='FARM_SESSION_STOPPED' GROUP BY e.char_id),` +
      `farm_kills AS (SELECT e.char_id,COUNT(*) AS kills,MAX(e.event_id) AS event_id FROM persistent_life_event e ` +
      `JOIN farm_start s ON s.char_id=e.char_id AND e.event_id>=s.event_id ` +
      `LEFT JOIN farm_stop t ON t.char_id=e.char_id ` +
      `WHERE e.event_type='MONSTER_KILL' AND (t.event_id IS NULL OR e.event_id<=t.event_id) GROUP BY e.char_id) ` +
      `SELECT l.char_id,CONCAT_WS('|',COALESCE(runtime_phase,''),COALESCE(agent_mode,''),COALESCE(control_owner,''),` +
      `COALESCE(ownership_state,''),COALESCE(map,''),COALESCE(supply_item_id,''),COALESCE(supply_item_amount,''),` +
      `COALESCE(hp,''),COALESCE(sp,''),COALESCE(zeny,''),COALESCE(weight,''),` +
      `IF(s.event_id IS NULL,'',COALESCE(k.kills,0))),l.revision,l.updated_at,` +
      `COALESCE(s.event_id,''),COALESCE(t.event_id,''),COALESCE(k.event_id,'') ` +
      `FROM persistent_agent_live_status l LEFT JOIN farm_start s ON s.char_id=l.char_id ` +
      `LEFT JOIN farm_stop t ON t.char_id=l.char_id LEFT JOIN farm_kills k ON k.char_id=l.char_id ` +
      `WHERE l.char_id IN (${ids.join(',')});`,
  );
  for (const line of String(output ?? '').split(/\r?\n/).filter(Boolean)) {
    const [charId, full, revision, updatedAt, farmStartId, farmStopId, lastKillEventId] = line.split('\t');
    fingerprints.set(Number(charId), { full, version: { revision, updatedAt, farmStartId, farmStopId, lastKillEventId } });
  }
  return fingerprints;
}

async function handleDashboardRequest(request, response) {
  const requestStarted = performance.now();
  let requestMetricUrl = null;
  response.once('finish', () => {
    recordRequestMetric(
      metricDomain(requestMetricUrl),
      response.statusCode,
      performance.now() - requestStarted,
      Number(response.observationPayloadBytes ?? 0),
    );
  });
  try {
    const url = new URL(
      request.url ?? '/',
      `http://${request.headers.host ?? 'localhost'}`,
    );
    requestMetricUrl = url;
    if (petRouteDisabled(url.pathname)) return json(response, 403, petsDisabledBody);
    if (await discordRouteHandler(url, request, response)) return;
    if (await googleRouteHandler(url, request, response)) return;
    if (url.pathname.startsWith('/api/admin/') && !isAdminSurfaceHost(request) &&
        request.headers['x-ro-local-admin-token'] && adminTokenGate.isBlocked(clientAddress(request))) {
      response.setHeader('retry-after', '300');
      return json(response, 429, { error: 'admin_auth_throttled' });
    }
    if (url.pathname.startsWith('/api/admin/') &&
        !isAdminSurfaceHost(request) && !adminActorFromRequest(request)) {
      return json(response, 403, { error: 'admin_auth_required' });
    }
    // W2 fix11: from here on a failed command POST says in one field whether it was refused before anything was stored.
    response.playerCommandRoute = isPlayerCommandRoute(url.pathname, request.method);
    if (!url.pathname.startsWith('/api/')) {
      if (await serveFile(url.pathname, response, request)) return;
      return json(response, 404, { error: 'not_found' });
    }
    if (!mutationOriginAllowed(request))
      return (response.admissionVerdict = 'refused', json(response, 403, { error: '拒絕跨站操作' }));
    if (url.pathname.startsWith('/api/admin/') && !adminRecoveryTransportContext(request)) {
      if (!adminActorFromRequest(request))
        return json(response, 403, { error: 'admin_auth_required' });
    }
    let accountResolved = false;
    let resolvedAccount = null;
    const resolveRequestAccount = async () => {
      if (!accountResolved) {
        const connect = request.method === 'GET' && (
          (url.pathname === '/api/session' && url.searchParams.get('view') === 'entry') ||
          url.pathname === '/api/state-stream' || url.pathname === '/api/combat-stream');
        resolvedAccount = await sessionAccount(request, connect);
        accountResolved = true;
      }
      return resolvedAccount;
    };
    let supportRequestContext = null;
    if (mutationMethods.has(request.method ?? 'GET') || url.pathname.startsWith('/api/admin/'))
      supportRequestContext = supportContextFromAccount(await resolveRequestAccount());
    if (supportRequestContext && url.pathname.startsWith('/api/admin/'))
      return json(response, 403, { error: 'support_admin_boundary' });
    let supportMutationDecision = null;
    if (supportRequestContext && mutationMethods.has(request.method ?? 'GET')) {
      const needsBody = url.pathname === '/api/automation' || url.pathname === '/api/item-action' ||
        (url.pathname === '/api/config' && request.method === 'PUT');
      const body = needsBody ? await requestBody(request,
        url.pathname === '/api/config' ? 262144 : 8192) : {};
      supportMutationDecision = classifySupportMutation(supportRequestContext, {
        method: request.method,
        path: url.pathname,
        body,
      });
      if (!supportMutationDecision.allowed) {
        await recordSupportActionEvent({
          ...supportRequestContext,
          effectiveAccountId: supportRequestContext.accountId,
          effectiveCharId: supportRequestContext.characterId,
          actionKey: supportMutationDecision.actionKey,
          resource: supportMutationDecision.resource,
          result: 'DENIED',
          errorCode: supportMutationDecision.errorCode,
          traceId: request.headers['x-scenario-trace-id'] ?? null,
          occurredAt: Date.now(),
        }).catch(() => {});
        return json(response, 403, { error: supportMutationDecision.errorCode });
      }
    }
    if (url.pathname === '/api/admin/support-sessions' && request.method === 'POST') {
      const result = await createSupportSession(request, await requestBody(request));
      return json(response, 201, { supportSession: result.supportSession }, {
        'set-cookie': sessionCookie(
          result.token,
          request,
          Math.ceil((result.supportSession.expiresAt - Date.now()) / 1000),
        ),
      });
    }
    if (url.pathname === '/api/admin/support-sessions' && request.method === 'GET')
      return json(response, 200, await listSupportSessions(request));
    const supportRevokeMatch = url.pathname.match(/^\/api\/admin\/support-sessions\/([0-9a-f-]{36})\/revoke$/i);
    if (supportRevokeMatch && request.method === 'POST')
      return json(response, 200, await revokeSupportSession(request, supportRevokeMatch[1]));
    if (url.pathname === '/api/support-session/revoke' && request.method === 'POST') {
      const result = await revokeSupportSessionByHolder(request, supportRequestContext);
      return json(response, 200, result, {
        'set-cookie': 'ro_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0',
      });
    }
    if (url.pathname === '/api/login-options' && request.method === 'GET')
      return json(response, 200, { passwordLoginEnabled });
    if (url.pathname === '/api/account' && request.method === 'POST') {
      const body = await requestBody(request),
        username = String(body.username ?? '').trim(),
        outcome = await webAuthSession.attemptLogin(request, username, () => serializedLoginOrRegister(
          username,
          String(body.password ?? ''),
          body.sex,
          clientAddress(request),
          developerRegistrationAllowed(request),
          typeof body.passwordConfirm === 'string' ? body.passwordConfirm : undefined,
        ));
      if (outcome.limited)
        return json(
          response,
          429,
          { error: '登入嘗試過多，請五分鐘後再試' },
          { 'retry-after': '300' },
        );
      const result = outcome.result;
      return json(
        response,
        200,
        { account: result.account, registered: result.registered },
        { 'set-cookie': sessionCookie(result.token, request) },
      );
    }
    if (await handleAdminFixtureNavigationRequest(url, request, response)) return;
    if (await handleAdminTestFixtureCommand(url, request, response)) return;
    if (await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::handleDashboardRequest::call:handleCrSupplyConfigTest", "(url,request,response) @try", "handleCrSupplyConfigTest", () => handleCrSupplyConfigTest(url, request, response))) return;
    if (url.pathname === '/api/account' && request.method === 'DELETE') {
      const token = cookie(request, 'ro_session');
      if (token) {
        const hash = tokenHash(token);
        webAuthSession.invalidate(hash);
        await sql(`DELETE FROM web_sessions WHERE token_hash='${hash}';`);
      }
      return json(
        response,
        200,
        { ok: true },
        {
          'set-cookie':
            'ro_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0',
        },
      );
    }
    if (url.pathname === '/api/probe')
      return json(response, 200, { ok: true });
    if (url.pathname === '/api/health')
      return json(response, 200, { ok: (await publicWorldHealth()).online });
    if (url.pathname === '/api/ro-assets' && request.method === 'GET') {
      const assets = getRoAssetPublicSnapshot();
      if (request.headers['if-none-match'] === `"${assets.version}"`) {
        response.writeHead(304, {
          etag: `"${assets.version}"`,
          'cache-control': 'private, max-age=60, must-revalidate',
          ...securityHeaders,
        });
        return response.end();
      }
      return json(response, 200, assets, {
        etag: `"${assets.version}"`,
        'cache-control': 'private, max-age=60, must-revalidate',
      });
    }
    if (url.pathname === '/api/internal/probe') {
      if (!loopbackRequest(request))
        return json(response, 404, { error: 'not_found' });
      return json(response, 200, { ok: true });
    }
    // G8L-211: the push broker's load picture (loopback only); legacyViewers should normally be 0.
    if (url.pathname === '/api/internal/db-query-counts' && request.method === 'GET') {
      const result = queryCounterResponse(request, databaseQueryCounter, local => adminActorFromRequest({...local, headers: {...local.headers, host: 'localhost'}}));
      return json(response, result.status, result.body);
    }
    if (url.pathname === '/api/internal/state-sse-stats') {
      if (!loopbackRequest(request))
        return json(response, 404, { error: 'not_found' });
      return json(response, 200, stateSseBroker.stats());
    }
    if (url.pathname === '/api/internal/health') {
      if (!loopbackRequest(request))
        return json(response, 404, { error: 'not_found' });
      return json(response, 200, {
        services: await serviceHealth(),
        commandWakeEnabled: notifyPersistentAgentCommand.enabled,
        runtime: {
          pid: process.pid,
          uptimeSeconds: process.uptime(),
          memory: process.memoryUsage(),
          cpuUsage: process.cpuUsage(),
          eventLoopLag: eventLoopLagSummary({ reset: true }),
          gc: {
            count: gcMetrics.count,
            durationMs: gcMetrics.durationMs,
          },
          requests: requestMetricsSummary(),
          database: {
            total: databaseMetrics.total,
            errors: databaseMetrics.errors,
            ...summarizeRate(databaseMetrics.rates),
            p50Ms: percentile(databaseMetrics.latencies, 0.5),
            p95Ms: percentile(databaseMetrics.latencies, 0.95),
            p99Ms: percentile(databaseMetrics.latencies, 0.99),
            pool: databasePool.config,
          },
          metricsStartedAt: productionMetricsStartedAt,
        },
        monitoring: {
          workerRecovery: {
            intervalMs: 30_000,
            signal: 'state.json + pid',
          },
          questCallbacks: {
            intervalMs: 1_000,
            watchedAccounts: questRuntimeDispatchBridge.watchedAccountCount(),
          },
          logProjection: {
            ...logProjectionMetrics,
            cachedWorkers: logProjectionCache.size,
            lineLimit: logProjectionLineLimit,
          },
          webPresence: webPresenceSummary(),
          projectionCache: characterProjectionCache.summary(),
          combatSse: combatSseBroker.summary(),
          observationPolicy: publicObservationPolicy(),

          webExperienceTelemetry: {
            ...webExperienceTelemetry.status(),
            actions: WEB_EXPERIENCE_CANARY_ACTIONS,
          },
          webExperienceRum: webExperienceHealth.status(),
        },
      });
    }

    if (url.pathname === '/api/admin/web-experience/summary') {
      const window = ['1h', '24h'].includes(url.searchParams.get('window'))
        ? url.searchParams.get('window')
        : '1h';
      return json(response, 200, {
        ...(await webExperienceTelemetry.snapshot({ window })),
        telemetryStatus: webExperienceTelemetry.status(),
      });
    }
    if (url.pathname === '/api/admin/web-experience/observatory') {
      if (!isAdminSurfaceHost(request) && !loopbackRequest(request))
        return json(response, 404, { error: 'not_found' });
      const snapshot = playerWebObservatory.snapshot({ windowMs: 15 * 60_000 });
      const activeSessions = webPresenceSummary().viewers;
      const production = process.env.WEB_DEPLOYMENT_GIT_SHA ?? process.env.GIT_SHA ?? 'CURRENT';
      return json(response, 200, {
        ...snapshot,
        activeSessions,
        production,
        report: buildObservatoryReport(snapshot, {
          production,
          activeSessions,
        }),
      }, { 'cache-control': 'private, no-store' });
    }
    const webExperienceActionMatch = url.pathname.match(
      /^\/api\/admin\/web-experience\/action\/([A-Za-z0-9._:-]{1,96})$/,
    );
    if (webExperienceActionMatch) {
      const window = ['1h', '24h'].includes(url.searchParams.get('window'))
        ? url.searchParams.get('window')
        : '1h';
      return json(response, 200, {
        ...(await webExperienceTelemetry.actionDetail(
          webExperienceActionMatch[1],
          { window },
        )),
        telemetryStatus: webExperienceTelemetry.status(),
      });
    }
    // WEB_REAL_USER_EXPERIENCE_V1: player-perceived latency health read model.
    // Same admin boundary as the observatory endpoints above (outer Cloudflare
    // Access owns authorization).
    if (url.pathname === '/api/admin/web-experience/health') {
      const window = ['1m', '5m', '15m'].includes(url.searchParams.get('window'))
        ? url.searchParams.get('window')
        : '5m';
      return json(response, 200, {
        ...webExperienceHealth.snapshot({ window }),
        status: webExperienceHealth.status(),
      });
    }
    const webExperienceHealthMatch = url.pathname.match(
      /^\/api\/admin\/web-experience\/health\/([A-Za-z0-9._:-]{1,96})$/,
    );
    if (webExperienceHealthMatch) {
      const window = ['1m', '5m', '15m'].includes(url.searchParams.get('window'))
        ? url.searchParams.get('window')
        : '5m';
      return json(response, 200, {
        ...webExperienceHealth.actionDetail(webExperienceHealthMatch[1], { window }),
        status: webExperienceHealth.status(),
      });
    }
    // --- Server Ops (C3): ADMIN-only, authorization enforced before mutation ---
    if (url.pathname === '/api/admin/characters' && request.method === 'GET') {
      return json(response, 200, { characters: await listAdminCharacters() });
    }
    if (await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::handleDashboardRequest::call:handleAdminRescueRequest", "(url,request,response) @try", "handleAdminRescueRequest", () => handleAdminRescueRequest(url, request, response))) return;
    const adminCharacterMetaMatch = url.pathname.match(
      /^\/api\/admin\/characters\/(\d{1,10})\/meta$/,
    );
    if (adminCharacterMetaMatch) {
      const metaCharId = Number(adminCharacterMetaMatch[1]);
      if (request.method === 'GET') {
        return json(response, 200, { charId: metaCharId, ...(await readCharacterMeta(metaCharId)) });
      }
      if (request.method === 'POST') {
        const body = await requestBody(request);
        const updated = await setCharacterMeta(metaCharId, body);
        return json(response, 200, updated);
      }
      return json(response, 405, { error: 'method_not_allowed' });
    }
    const adminCharacterAgentMatch = url.pathname.match(
      /^\/api\/admin\/characters\/(\d{1,10})\/agent\/(autonomy|farm)$/,
    );
    if (adminCharacterAgentMatch) {
      if (request.method !== 'POST')
        return json(response, 405, { error: 'method_not_allowed' });
      const agentCharId = Number(adminCharacterAgentMatch[1]);
      const agentAction = adminCharacterAgentMatch[2];
      // In-process guard: a double click or a racing request must never dispatch
      // a second claim/farm command for the same character.
      if (adminAgentOperationLocks.has(agentCharId))
        return json(response, 409, {
          ok: false,
          charId: agentCharId,
          action: agentAction,
          phase: 'failed',
          error: 'operation_in_progress',
          blocker: 'operation_in_progress',
        });
      adminAgentOperationLocks.set(agentCharId, agentAction);
      try {
        const result = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::handleDashboardRequest::call:runAdminAgentAction", "(agentCharId,agentAction) @try>if(adminCharacterAgentMatch)>try", "runAdminAgentAction", () => runAdminAgentAction(agentCharId, agentAction));
        return json(response, result.ok ? 200 : 409, result);
      } catch (error) {
        const blocker =
          error instanceof HttpError ? error.message : 'admin_agent_action_failed';
        console.error(
          `Admin agent action failed char=${agentCharId} action=${agentAction}:`,
          error,
        );
        return json(response, error instanceof HttpError ? error.statusCode : 500, {
          ok: false,
          charId: agentCharId,
          action: agentAction,
          phase: 'failed',
          error: blocker,
          blocker,
        });
      } finally {
        adminAgentOperationLocks.delete(agentCharId);
      }
    }
    const adminServerMatch = url.pathname.match(
      /^\/api\/admin\/server\/(status|start|stop|restart)$/,
    );
    if (adminServerMatch) {
      const stackAction = adminServerMatch[1];
      const isStatus = stackAction === 'status';
      const methodOk = isStatus ? request.method === 'GET' : request.method === 'POST';
      if (!methodOk) return json(response, 405, { error: 'method_not_allowed' });
      if (isStatus) {
        const snapshot = await opsControlPlane.buildStatus();
        const lifecycleState = snapshot.connectivity.every((c) => c.processHealth === 'HEALTHY')
          ? 'RUNNING'
          : snapshot.connectivity.some((c) => c.processHealth === 'HEALTHY')
            ? 'PARTIAL'
            : 'STOPPED';
        return json(response, 200, { ...snapshot, lifecycleState, services: snapshot.connectivity });
      }
      const run = await runStackLifecycle(stackAction);
      const state = parseStackLifecycleState(run.output) ?? (run.ok ? 'SUCCESS' : 'FAILED');
      return json(response, run.ok ? 200 : 409, {
        action: stackAction,
        state,
        healthy: run.ok,
        output: run.output,
        stderr: run.stderr,
      });
    }
    const account = await resolveRequestAccount();
    // Check takeover before every player write, including cached command replies. Web presence is keyed by
    // viewerId, not game state: a new tab reports it before its stream takes over, and the stream only renews it.
    if (account?.characterId && mutationMethods.has(request.method ?? 'GET') && url.pathname !== '/api/web-presence' &&
        !stateSseBroker.canWrite(Number(account.characterId), request.headers['x-state-token']))
      return (response.admissionVerdict = request.headers['x-command-resend'] === '1' ? undefined : 'refused', json(response, 409, { error: 'state_session_taken', code: 'state_session_taken' }));
    const dispatch = async () => {
      let reply;
      const json = (_response, status, data, headers = {}) => (reply = { status, data, headers });
      const route = async () => {
    if (url.pathname === '/api/kafra' && request.method === 'GET') {
      if (!account) throw new HttpError(401, 'login_required');
      return json(response, 200, await readKafraSnapshot(account));
    }
    if (url.pathname === '/api/refine' && request.method === 'GET') {
      if (!account) throw new HttpError(401, 'login_required');
      return json(response, 200, await readRefineSnapshot(account));
    }
    if (url.pathname === '/api/card_synthesis' && request.method === 'GET') {
      if (!account) throw new HttpError(401, 'login_required');
      return json(response, 200, await readCardSynthesisSnapshot(account));
    }
    if (url.pathname === '/api/job_change' && request.method === 'GET') {
      if (!account) throw new HttpError(401, 'login_required');
      return json(response, 200, await readJobChangeSnapshot(account));
    }
    if (url.pathname === '/api/job_change/readback' && request.method === 'GET') {
      if (!account) throw new HttpError(401, 'login_required');
      return json(response, 200, await readJobChangeReadback(account, jobChangeReaders));
    }
    if (await handleGachaRequest(request, response, account, url, { HttpError, json, requestBody, queueOwnershipCommand, getOwnershipCommand: getOwnershipCommandView, readLive: gachaLive, readNative: a => readGachaNativeModel(a, jobChangeReaders) })) return;
    const worldTreeService = request.method === 'GET' ? worldTree.serviceForRoute(url.pathname) : null;
    if (worldTreeService) {
      if (!account) throw new HttpError(401, 'login_required');
      return json(response, 200, await worldTree.snapshotFor(account, worldTreeService));
    }
    if (url.pathname === '/api/merchant' && request.method === 'GET') {
      if (!account) throw new HttpError(401, 'login_required');
      try {
        return json(response, 200, projectMerchantCategory(await readMerchantSnapshot(account), {
          accountId: Number(account.accountId), sessionScope: merchantSessionScope(cookie(request, 'ro_session')),
          params: url.searchParams, resolveMetadata: resolveItemAsset,
        }));
      } catch (error) {
        if (error.status) throw new HttpError(error.status, error.message);
        throw error;
      }
    }
    supportRequestContext ??= supportContextFromAccount(account);
    if (url.pathname === '/api/session') {
      const discord = await discordAccountAuth.view(account);
      const google = await googleAccountAuth.view(account);
      const sessionView = String(url.searchParams.get('view') ?? 'full');
      const entryView = sessionView === 'entry';
      const character = entryView && account?.characterId
        ? await queryCharacter(account.accountId)
        : null;
      const equipment = !entryView && account?.characterId
        ? await queryEquipment(account.characterId)
        : [];
      return json(response, 200, {
        account: account
          ? {
              accountId: account.accountId,
              username: account.username,
              sex: account.sex,
              characterId: account.characterId,
              characterName: account.characterName,
              classId: account.classId,
              hair: account.hair,
              hairColor: account.hairColor,
              baseLevel: account.baseLevel,
              jobLevel: account.jobLevel,
              adminSurface: isAdminSurfaceHost(request),
            }
          : null,
        supportSession: supportRequestContext
          ? supportContextView(supportRequestContext)
          : null,
        ...(entryView ? { character } : {}),
        ...(entryView && account
          ? {
              characterRelease: { used: await accountCharacterReleaseUsed(account.accountId) },
              credentials: {
                password: !account.supportSessionId && await accountHasPassword(account.accountId),
                google: Boolean(google.linked),
                discord: Boolean(discord.linked),
              },
              characterAutonomy: characterAutonomyEligibility({ google, discord }),
            }
          : {}),
        ...(entryView ? {} : { equipment }),
        observationPolicy: publicObservationPolicy(),
        combatSse: entryView ? null : await combatSseStateForAccount(account, null),

        webExperienceTelemetry: webExperienceTelemetry.publicConfig(account ?? {}),
        discord,
        google,
      });
    }
    if (!account) return json(response, 401, { error: '請先登入' });
    const discord = discordAccountAuth.requiresAccessCheck
      ? discordAccountAuth.connectionView(account)
      : { accessGate: null };
    if (
      discord.accessGate &&
      !['/api/session', '/api/account/discord', '/api/account/discord/link'].includes(url.pathname)
    )
      return json(response, 403, {
        error: discord.accessGate,
        code: discord.accessGate,
      });
    if (supportMutationDecision && supportMutationDecision.actionKey !== 'support_session_revoke') {
      await assertSupportSessionDispatchActive(request, supportRequestContext);
      supportActionAuditForResponse(response, request, supportRequestContext, supportMutationDecision);
    }
    if (url.pathname === '/api/farm-map-availability' && request.method === 'GET') {
      return json(response, 200, await playerWorldMapAvailability(account), {
        'cache-control': 'private, no-store',
      });
    }
    if (url.pathname === '/api/auction' && request.method === 'GET') {
      try { return json(response, 200, await readAuctionEntry(sql, account), { 'cache-control': 'private, no-store' }); }
      catch (error) { throw new HttpError(error.status || error.statusCode || 503, error.status || error.statusCode ? error.message : 'AUCTION_UNAVAILABLE'); }
    }
    if (url.pathname.startsWith('/api/auction/')) {
      try {
        if (url.pathname === '/api/auction/mail/summary' && request.method === 'GET')
          return json(response, 200, await auctionService.summary(account));
        if (url.pathname.startsWith('/api/auction/assets/') && ['GET', 'HEAD'].includes(request.method))
          return await serveAuctionMedia(request, response, decodeURIComponent(url.pathname.slice('/api/auction/assets/'.length)));
        if (url.pathname === '/api/auction/snapshot' && request.method === 'GET') {
          let filter;
          try { filter = JSON.parse(url.searchParams.get('filter') || '{}'); }
          catch { throw new HttpError(422, 'AUCTION_FILTER_INVALID'); }
          if (!filter || typeof filter !== 'object' || Array.isArray(filter)) throw new HttpError(422, 'AUCTION_FILTER_INVALID');
          return json(response, 200, await auctionService.snapshot(account, filter));
        }
        const method = { '/api/auction/watch': 'watch', '/api/auction/mail/meta': 'mailMeta', '/api/auction/mail/text': 'sendText' }[url.pathname];
        if (method && request.method === 'POST') return json(response, 200, await auctionService[method](account, await requestBody(request)));
        throw new HttpError(404, 'auction_route_not_found');
      } catch (error) {
        throw new HttpError(error.status || error.statusCode || 503, error.status || error.statusCode ? error.message : 'AUCTION_UNAVAILABLE');
      }
    }
    if (url.pathname === '/api/config' && request.method === 'GET')
      return json(response, 200, await readPlayerConfig(account));
    if (url.pathname === '/api/config' && request.method === 'PUT') {
      try {
        return json(response, 200, await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::handleDashboardRequest>dispatch>route[/api/config]::call:savePlayerConfig", "(account,awaitrequestBody(request,262144)) @if(url.pathname==='/api/con)>try", "savePlayerConfig", async () => savePlayerConfig(account, await requestBody(request, 262144))));
      } catch (error) {
        if (error?.code === 'CONFIG_REVISION_CONFLICT')
          return json(response, 409, { error: error.code, config: error.current });
        if (error?.details)
          return json(response, 422, { error: error.message, details: error.details });
        throw error;
      }
    }
    const persistentLifeLatestMatch = url.pathname.match(
      /^\/api\/ro\/agents\/(\d+)\/persistent-life\/latest$/,
    );
    if (persistentLifeLatestMatch && request.method === 'GET') {
      const charId = Number(persistentLifeLatestMatch[1]);
      if (Number(account.characterId) !== charId)
        throw new HttpError(403, 'ownership_conflict');
      return json(response, 200, await readPersistentLifeDiary(account, charId));
    }
    const persistentLifeSeenMatch = url.pathname.match(
      /^\/api\/ro\/agents\/(\d+)\/persistent-life\/latest\/seen$/,
    );
    if (persistentLifeSeenMatch && request.method === 'POST') {
      const charId = Number(persistentLifeSeenMatch[1]);
      if (Number(account.characterId) !== charId)
        throw new HttpError(403, 'ownership_conflict');
      const diary = await readPersistentLifeDiary(account, charId);
      if (diary.session) {
        await sql(
          `UPDATE persistent_life_session SET seen_at=CURRENT_TIMESTAMP(3) ` +
            `WHERE session_id='${escapeSql(diary.session.sessionId)}' ` +
            `AND char_id=${charId} AND account_id=${Number(account.accountId)};`,
        );
      }
      return json(response, 200, await readPersistentLifeDiary(account, charId));
    }
    if (
      url.pathname === '/api/combat-snapshot' &&
      request.method === 'GET'
    ) {
      const id = instanceId(account.accountId),
        [logSession, rawLive] = await Promise.all([
          refreshLogProjection(id),
          currentCharacterLiveSnapshot(
            account,
            id,
            OBSERVATION_POLICY.interests.NO_WEB.statusExportMs + 5_000,
          ),
        ]),
        combatStream = await combatStreamState(account, logSession, rawLive);
      return json(response, 200, {
        characterId: Number(account.characterId),
        cursor: combatStream.cursor,
        combatRevision: combatStream.combatRevision,
        combatStream,
        live: withLiveFreshness(
          projectLiveSnapshot(rawLive, ObservationInterest.COMBAT_PAGE),
          rawLive,
        ),
      });
    }
    if (url.pathname === '/api/state-stream' && request.method === 'GET') {
      const stateSseSettings = await stateSseRollout.settings();
      if (!account.characterId || !stateSseSettings.enabled || !stateSseSettings.delta || !stateSseBroker.relay || url.searchParams.get('delta') !== '1')
        throw new HttpError(409, 'state_sse_unavailable');
      stateSseBroker.applySettings(stateSseSettings);
      const query = new URLSearchParams();
      query.set('view', url.searchParams.get('view') === 'full' ? 'full' : 'lean');
      if (url.searchParams.has('interest'))
        query.set('interest', String(url.searchParams.get('interest')));
      connectionChatCache.claim(account);
      connectionObservationCache.claim(account);
      stateSseBroker.subscribe({
        request,
        response,
        accountId: account.accountId,
        characterId: account.characterId,
        query: query.toString(),
        headers: securityHeaders,
        lastEventId: request.headers['last-event-id'] ?? url.searchParams.get('lastEventId'),
        lastCid: url.searchParams.get('lastCid'),
        // New clients send delta=1 + a per-connection token: one active connection per character.
        optIn: url.searchParams.get('delta') === '1',
        token: url.searchParams.get('token'),
        resume: url.searchParams.get('resume') === '1',
        forceFull: url.searchParams.get('full') === '1',
        sessionHash: cookie(request, 'ro_session') ? tokenHash(cookie(request, 'ro_session')) : null,
        presenceId: validWebViewerId(url.searchParams.get('viewer')) ? String(url.searchParams.get('viewer')) : null,
      });
      return;
    }
    if (
      url.pathname === '/api/combat-stream' &&
      request.method === 'GET'
    ) {
      const viewerId = String(url.searchParams.get('viewer') ?? ''),
        interest = String(url.searchParams.get('interest') ?? '');
      if (!validWebViewerId(viewerId))
        throw new HttpError(400, 'Web viewer 識別格式錯誤');
      if (interest !== ObservationInterest.COMBAT_PAGE)
        throw new HttpError(409, 'combat_sse_interest_inactive');
      const rollout = await combatSseStateForAccount(account, null);
      if (!rollout.eligible)
        throw new HttpError(409, 'combat_sse_unavailable');
      await updateWebPresence(
        account,
        viewerId,
        ObservationInterest.COMBAT_PAGE,
      );
      await combatSseBroker.subscribe({
        request,
        response,
        accountId: account.accountId,
        characterId: account.characterId,
        instanceId: instanceId(account.accountId),
        viewerId,
        cursor: Number(url.searchParams.get('cursor')),
        combatRevision: Number(url.searchParams.get('revision')),
        lastEventId:
          url.searchParams.get('lastEventId') ??
          request.headers['last-event-id'] ??
          '',
        headers: securityHeaders,
      });
      return;
    }

    if (
      url.pathname === '/api/web-experience/telemetry' &&
      request.method === 'POST'
    ) {
      const body = await requestBody(request);
      const identity = {
        accountId: account.accountId,
        characterId: account.characterId,
        username: account.username,
      };
      // Batch ingest: the browser buffers and posts { events: [...] }. A single
      // legacy event object is still accepted. The batch is bounded so a hostile
      // or buggy client cannot amplify one request into unbounded work.
      const events = Array.isArray(body?.events) ? body.events.slice(0, 64) : [body];
      const observatoryEvents = events.filter((event) => event?.kind === 'WEB_OBSERVABILITY');
      const legacyEvents = events.filter((event) => event?.kind !== 'WEB_OBSERVABILITY');
      const observatoryAccepted = webExperienceTelemetry.isEligible(identity)
        ? playerWebObservatory.ingestBatch(observatoryEvents).filter((result) => result.ok).length
        : 0;
      let accepted = 0;
      let rejected = 0;
      let lastResult = { accepted: false, reason: 'NO_EVENTS' };
      const eligible = webExperienceTelemetry.isEligible(identity);
      for (const event of legacyEvents) {
        // G8L-211: a pushed frame the browser could not render is a missed push for the safety-net report
        // (one line per character per second); it is never a stream drop.
        if (event?.actionId === 'state_push_apply_failed') recordPushApplyMiss(account.characterId, event);
        try {
          lastResult = webExperienceTelemetry.record(event, identity);
        } catch {
          lastResult = { accepted: false, reason: 'TELEMETRY_FAILED' };
        }
        if (lastResult.accepted) accepted += 1;
        else rejected += 1;
        // Fail-soft: the RUM read model must never affect gameplay. Ingestion is
        // skipped for non-canary identities, matching production telemetry.
        if (eligible && webExperienceHealth.actions.includes(event?.actionId)) {
          try {
            webExperienceHealth.ingest(event);
          } catch {}
        }
      }
      return json(response, 202, {
        ok: accepted > 0,
        accepted,
        rejected,
        observatoryAccepted,
        telemetry: lastResult,
      });
    }
    if (
      url.pathname === '/api/web-presence' &&
      request.method === 'POST'
    ) {
      const body = await requestBody(request);
      const interest = observationInterestFromInput(
        String(body.interest ?? ''),
        String(body.mode ?? ''),
      );
      if (!interest) throw new HttpError(400, 'Web viewer interest 格式錯誤');
      return json(
        response,
        200,
        await updateWebPresence(
          account,
          String(body.viewerId ?? ''),
          interest,
        ),
      );
    }
    if (
      url.pathname === '/api/ro/agents/rollout/telemetry' &&
      request.method === 'GET'
    ) {
      if (!loopbackRequest(request))
        throw new HttpError(403, 'ownership_conflict');
      return json(response, 200, {
        telemetry: await readRolloutTelemetry(sql),
      });
    }
    const controllerStatusMatch = url.pathname.match(
      /^\/api\/ro\/agents\/(\d+)\/controller$/,
    );
    if (controllerStatusMatch && request.method === 'GET') {
      const charId = Number(controllerStatusMatch[1]);
      if (Number(account.characterId) !== charId)
        throw new HttpError(403, 'ownership_conflict');
      return json(
        response,
        200,
        await readCharacterControllerStatus(account, charId, {
          includeFarmTarget: true,
        }),
      );
    }
    const ownershipStatusMatch = url.pathname.match(
      /^\/api\/ro\/agents\/(\d+)\/ownership$/,
    );
    if (ownershipStatusMatch && request.method === 'GET') {
      const charId = Number(ownershipStatusMatch[1]);
      return json(response, 200, {
        ownership: await getOwnershipStatus(account, charId),
      });
    }
    const ownershipCommandsMatch = url.pathname.match(
      /^\/api\/ro\/agents\/(\d+)\/ownership\/commands$/,
    );
    if (ownershipCommandsMatch && request.method === 'POST') {
      const charId = Number(ownershipCommandsMatch[1]);
      const body = await requestBody(request);
      // External callers name a destination; internal callers keep server-resolved routes.
      if (hasClientPath(body)) throw new HttpError(422, 'client_path_forbidden');
      let resolved = null;
      if (body.action === 'start_navigation') {
        if (Object.keys(body).some(key => key.startsWith('_'))) throw new HttpError(422, 'client_path_forbidden');
        const targetMap = String(body.targetMap ?? ''), x = Number(body.x), y = Number(body.y);
        if (!/^[a-z0-9_]{1,31}$/.test(targetMap) || !Number.isSafeInteger(x) ||
            !Number.isSafeInteger(y) || x < 0 || y < 0 || x > 32767 || y > 32767)
          throw new HttpError(422, 'invalid_destination');
        const controller = await readCharacterControllerStatus(account, charId, { includeFarmTarget: false });
        if (!controller.liveStatus?.fresh || !controller.liveStatus.map)
          throw new HttpError(409, 'agent_position_unavailable');
        const route = buildTerminalRoute(await serverAgentWarpGraph(), controller.liveStatus.map, targetMap, x, y);
        if (!route) throw new HttpError(409, 'route_unavailable');
        resolved = { route };
      }
      return json(response, 202, {
        command: await queueOwnershipCommand(account, charId, body, resolved),
      });
    }
    const ownershipCommandMatch = url.pathname.match(
      /^\/api\/ro\/agents\/(\d+)\/ownership\/commands\/([0-9a-f-]+)$/i,
    );
    if (ownershipCommandMatch && request.method === 'GET') {
      const charId = Number(ownershipCommandMatch[1]);
      return json(response, 200, {
        command: await getOwnershipCommandView(
          account,
          charId,
          ownershipCommandMatch[2].toLowerCase(),
        ),
      });
    }
    if (url.pathname === '/api/preferences' && request.method === 'GET')
      return json(response, 200, {
        preferences: await queryPreferences(account.accountId),
      });
    if (url.pathname === '/api/preferences' && request.method === 'POST') {
      const {disabled, input: body} = petPreferenceRequest(await requestBody(request));
      if (disabled) return json(response, 403, petsDisabledBody);
      return json(response, 200, {
        preferences: await savePreferences(account.accountId, body),
      });
    }
    if (url.pathname === '/api/characters/release' && request.method === 'POST') {
      const body = await requestBody(request);
      const released = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::handleDashboardRequest>dispatch>route[/api/characters/release]::call:releaseCharacter", "(account,body.password) @if(url.pathname==='/api/cha)", "releaseCharacter", () => releaseCharacter(account, body.password));
      const token = cookie(request, 'ro_session');
      if (token) webAuthSession.invalidate(tokenHash(token));
      return json(response, 200, { released: true, ...released });
    }
    if (url.pathname === '/api/characters' && request.method === 'POST') {
      const body = await requestBody(request);
      await createCharacter(
        account,
        String(body.name ?? '').trim(),
        body.hair,
        body.hairColor,
        body.sex,
      );
      // Refresh character identity after creation, preserving the connection's validated session.
      const character = await queryCharacter(account.accountId);
      const refreshed = Object.assign(account, {characterId: character?.charId ?? null,
        characterName: character?.name ?? null, characterSlot: 0, hair: character?.hair ?? 0,
        hairColor: character?.hairColor ?? 0, targetJob: character?.targetJob ?? null,
        classId: character?.classId ?? 0, baseLevel: character?.baseLevel ?? 1, jobLevel: character?.jobLevel ?? 1});
      // SERVER_AGENT product path: creation must not depend on an OpenKore
      // worker. Bootstrap the canonical SERVER_AGENT ownership (claim_agent
      // command) instead; a character is created authoritatively either way.
      let serverAgentBootstrap = 'SKIPPED';
      // G8L-108: no novice onboarding. Direct Auto Farm starts server-side once claim_agent lands.
      const serverAgentOnboarding = 'RETIRED';
      let directAutoFarm = 'SKIPPED';
      if (refreshed?.characterId) {
        try {
          await bootstrapServerAgentOwnership(refreshed, refreshed.characterId);
          serverAgentBootstrap = 'QUEUED';
          directAutoFarm = 'PENDING_SERVER_AGENT';
        } catch (error) {
          serverAgentBootstrap = 'UNAVAILABLE';
          console.error(
            `Server Agent bootstrap failed for character ${refreshed.characterId}: ${error?.message ?? error}`,
          );
        }
      }
      return json(response, 200, {
        characterName: refreshed?.characterName,
        serverAgentBootstrap,
        serverAgentOnboarding,
        directAutoFarm,
      });
    }
    if (url.pathname === '/api/job-target' && request.method === 'POST') {
      // G8L-108: first-job intent retired; nothing is persisted.
      return json(response, 409, { error: 'first_job_intent_retired' });
    }
    if (
      url.pathname === '/api/quest-runtime/career-target' &&
      request.method === 'POST'
    ) {
      if (!account.characterId) throw new HttpError(409, '尚未建立角色');
      const body = await requestBody(request);
      if (!(await isSecondJobClosedTestAuthorized(account)))
        return json(response, 403, {
          error: 'CLOSED_TEST_ONLY',
          code: 'CLOSED_TEST_ONLY',
        });
      const jobQuestService = registeredJobQuestService(body.adapterId);
      try {
        const questRuntime = await jobQuestService.setCareerTarget(
          {
            charId: Number(account.characterId),
            accountId: Number(account.accountId),
          },
          {
            careerTarget: body.careerTarget,
            expectedRevision: body.expectedRevision,
          },
        );
        return json(response, 200, {
          questRuntime: await withAvailableCareerTargets(
            {
              charId: Number(account.characterId),
              accountId: Number(account.accountId),
            },
            questRuntime,
            jobQuestService.adapter.id,
          ),
        });
      } catch (error) {
        if (error?.message === 'STALE_REVISION')
          throw new HttpError(409, '任務狀態已更新，請重新整理');
        if (/careerTarget/.test(error?.message ?? ''))
          throw new HttpError(422, '職業志願格式錯誤');
        throw error;
      }
    }
    if (
      ['/api/quest-runtime/job-action', '/api/assassin-quest/action'].includes(url.pathname) &&
      request.method === 'POST'
    ) {
      if (!account.characterId) throw new HttpError(409, '尚未建立角色');
      const body = await requestBody(request);
      if (!(await isSecondJobClosedTestAuthorized(account)))
        return json(response, 403, {
          error: 'CLOSED_TEST_ONLY',
          code: 'CLOSED_TEST_ONLY',
        });
      const requestedAdapterId =
        body.adapterId ??
        (url.pathname === '/api/assassin-quest/action' ? 'ASSASSIN' : null);
      const jobQuestService = registeredJobQuestService(requestedAdapterId);
      try {
        const result = await jobQuestService.act(
            { charId: Number(account.characterId), accountId: Number(account.accountId) },
            {
              action: String(body.action ?? ''),
              payload: body.payload ?? {},
              expectedRevision: body.expectedRevision,
            },
          );
        result.questRuntime = await withAvailableCareerTargets(
          { charId: Number(account.characterId), accountId: Number(account.accountId) },
          result.questRuntime,
          jobQuestService.adapter.id,
        );
        return json(response, 202, result);
      } catch (error) {
        if (error?.message === 'STALE_REVISION') throw new HttpError(409, '任務狀態已更新，請重新整理');
        throw new HttpError(409, error?.message ?? '二轉任務操作失敗');
      }
    }
    if (
      ['/api/quest-runtime/job-commit', '/api/assassin-quest/commit'].includes(url.pathname) &&
      request.method === 'POST'
    ) {
      if (!account.characterId) throw new HttpError(409, '尚未建立角色');
      const body = await requestBody(request);
      if (!(await isSecondJobClosedTestAuthorized(account)))
        return json(response, 403, {
          error: 'CLOSED_TEST_ONLY',
          code: 'CLOSED_TEST_ONLY',
        });
      const jobQuestService = registeredJobQuestService(body.adapterId);
      try {
        const result = await jobQuestService.commit(
            { charId: Number(account.characterId), accountId: Number(account.accountId) },
            {
              expectedRevision: body.expectedRevision,
              idempotencyKey: String(body.idempotencyKey ?? ''),
            },
          );
        result.questRuntime = await withAvailableCareerTargets(
          { charId: Number(account.characterId), accountId: Number(account.accountId) },
          result.questRuntime,
          jobQuestService.adapter.id,
        );
        return json(response, 200, result);
      } catch (error) {
        if (error?.message === 'STALE_REVISION') throw new HttpError(409, '任務狀態已更新，請重新整理');
        throw new HttpError(409, error?.message ?? '二轉職業變更未完成');
      }
    }
    if (
      url.pathname === '/api/quest-runtime/dispatch' &&
      request.method === 'POST'
    ) {
      if (!account.characterId) throw new HttpError(409, '尚未建立角色');
      const body = await requestBody(request);
      if (!(await isSecondJobClosedTestAuthorized(account)))
        return json(response, 403, {
          error: 'CLOSED_TEST_ONLY',
          code: 'CLOSED_TEST_ONLY',
        });
      const current = await questRuntimeService.readPublicState({
        charId: Number(account.characterId),
        accountId: Number(account.accountId),
      });
      if (Number(body.expectedRevision) !== Number(current.revision))
        throw new HttpError(409, '任務狀態已更新，請重新整理');
      const dispatched = await questRuntimeService.dispatchCurrentObjective(
        {
          charId: Number(account.characterId),
          accountId: Number(account.accountId),
        },
        questRuntimeDispatchBridge,
      );
      return json(response, 202, dispatched);
    }
    if (url.pathname === '/api/state') {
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
        const [session, rawSnapshot, world, supplyCycle, grindTarget] =
          await Promise.all([
            refreshLogProjection(id),
            currentCharacterLiveSnapshot(
              account,
              id,
              OBSERVATION_POLICY.interests.NO_WEB.statusExportMs + 5_000,
            ),
            observation.world,
            readSupplyCycle(account),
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
              targetJob: account.targetJob,
              baseLevel: Number(derived.baseLevel ?? session.projection.liveBase),
              jobLevel: Number(derived.jobLevel ?? session.projection.liveJob),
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
            startedAt: nativeFarmStartedAt(nativeFarm, session.startedAt),
            endedAt: nativeFarmEndedAt(nativeFarm),
            character,
            ...(Array.isArray(rawDerived.inventory) ? {
              equipment: liveEquipment(mergedInventory), inventory: mergedInventory,
            } : {inventoryLoading: true}),
            derived,
            supplyCycle,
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
      const [session, derived, world, supplyCycle, grindTarget] =
          await Promise.all([
            refreshLogProjection(id),
            currentCharacterLiveSnapshot(
              account,
              id,
              OBSERVATION_POLICY.interests.NO_WEB.statusExportMs + 5_000,
            ),
            observation.world,
            readSupplyCycle(account),
            readGrindTarget(account),
          ]);
      if (!derived) return json(response, 200, {partial: true, pushPending: true, inventoryLoading: true});
      // G8L-211 Q1: only the explicit quest page advances, and before this response is
      // built. Awaiting here (not after the response) keeps the first quest button off
      // STALE_REVISION. See advanceQuestPageRuntime for the als.exit note (B).
      if (hasExplicitInterest && interest === ObservationInterest.QUEST_PAGE)
        await advanceQuestPageRuntime(account, observation.questRuntime);
      const questRevision = String(
          derived?.domainRevisions?.quest ?? derived?.updatedAt ?? 0,
        ),
        questBundle = {...observation, authoritativeSavePoint: pushReadModel.savePoint(account.characterId),
          ownershipStatus: pushedControllerStatus(account)},
        {
          onboarding,
          edenProgress,
          questRuntime,
          authoritativeSavePoint,
          ownershipStatus,
        } = questBundle,
        domainRevisions = domainRevisionTracker.observe(account.characterId, {
          quest: questRevision,
          ownership: String(ownershipStatus?.revision ?? 'none'),
          journal: `${questRevision}:${questRuntime?.revision ?? 0}`,
        }),
        statState = statDomainState(account.characterId, derived),
        parsed = logProjectionSummary(session.projection),
        liveBase = session.projection.liveBase,
        liveJob = session.projection.liveJob,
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
              targetJob: account.targetJob,
              baseLevel: Number(derived.baseLevel ?? liveBase),
              jobLevel: Number(derived.jobLevel ?? liveJob),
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
      const eden = {
        ...edenProgress,
        journey: derived?.edenJourney ?? null,
        milestones: edenProgress.milestones.map((milestone) => ({
          ...milestone,
          status:
            milestone.status === 'complete'
              ? 'complete'
              : derived?.edenJourney?.active &&
                  derived.edenJourney.taskId === milestone.id
                ? 'active'
                : (milestone.id === 'equipment12' &&
                      Number(edenProgress.trainingStage) === 0 &&
                      Number(character?.baseLevel ?? 0) >= 12) ||
                    (milestone.id === 'equipment26' &&
                      [0, 12].includes(Number(edenProgress.trainingStage)) &&
                      Number(character?.baseLevel ?? 0) >= 26) ||
                    (milestone.id === 'equipment40' &&
                      Number(edenProgress.trainingStage) === 23 &&
                      Number(character?.baseLevel ?? 0) >= 40)
                  ? 'available'
                  : milestone.status,
          progress: ['equipment12', 'equipment26', 'equipment40'].includes(milestone.id)
            ? ((derived?.questMissions ?? []).find((mission) =>
                (milestone.id === 'equipment40'
                  ? [7148, 7149, 7150]
                  : milestone.id === 'equipment26'
                    ? [7139, 7140]
                    : [7129, 7130, 7131]
                ).includes(Number(mission.questId)),
              ) ?? milestone.progress)
            : milestone.progress,
        })),
      };
      const equipment12 = eden.milestones.find(
        (milestone) => milestone.id === 'equipment12',
      );
      if (
        equipment12?.progress &&
        Number(equipment12.progress.count) >= Number(equipment12.progress.goal)
      ) {
        equipment12.canReport = true;
        equipment12.nextAction = '返回 Talking Dog 回報';
      }
      const equipment26 = eden.milestones.find(
        (milestone) => milestone.id === 'equipment26',
      );
      if (
        equipment26?.progress &&
        Number(equipment26.progress.count) >= Number(equipment26.progress.goal)
      ) {
        equipment26.canReport = true;
        equipment26.nextAction = '返回 Eden Member Karl 回報';
      }
      const equipment40 = eden.milestones.find(
        (milestone) => milestone.id === 'equipment40',
      );
      if (
        equipment40?.progress &&
        Number(equipment40.progress.count) >= Number(equipment40.progress.goal)
      ) {
        equipment40.canReport = true;
        equipment40.nextAction = '返回 Eden Member Hooksha 回報';
      }
      const equipment12Reward = eden.milestones.find(
        (milestone) => milestone.id === 'equipment12',
      )?.reward ?? [];
      const questJournal = buildEdenCourseAQuestJournal({
        ownership: ownershipStatus,
        questStates: edenProgress.questStates,
        rewards: equipment12Reward,
        member: edenProgress.member,
        firstJobEligible: allowedFirstJobIds.has(Number(character?.classId)),
        baseLevel: Number(character?.baseLevel ?? 0),
        openKoreJourney: derived?.edenJourney ?? null,
        localizedItemName,
      });
      const persistentAgentRollout = observation.persistentAgentRollout;
      eden.questJournal = questJournal;
      return json(response, 200, {
        account: { username: account.username },
        running: nativeFarmRunning(nativeFarm, session.running),
        startedAt: nativeFarmStartedAt(nativeFarm, session.startedAt),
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
        onboarding,
        eden,
        questJournal,
        persistentAgentRollout,
        supplyCycle,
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
        questRuntime,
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
    if (url.pathname === '/api/rankings' && request.method === 'GET') {
      const classId = Number(url.searchParams.get('classId'));
      return json(response, 200, {
        ranking: await queryClassRanking(classId),
      });
    }
    // Observation reads only the accepted Native relay mirror.
    if (url.pathname === '/api/live-position' && request.method === 'GET') {
      return json(response, 200, projectLivePosition(pushedControllerStatus(account).liveStatus,
        {characterId: Number(account.characterId)}));
    }
    if (url.pathname === '/api/events') {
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
        const serverAgentControlled =
          rawLive?.serverAgentReadModel === true ||
          (!rawLines.length &&
            (await characterIsServerAgentControlled(account)));
        if (serverAgentControlled) {
          const [combat, commands] = await Promise.all([
            readNativeCombatLog(
              account,
              url.searchParams.get('cursor'),
            ),
            readPlayerGameplayCommands(
              sql, account, url.searchParams.get('gameplayCursor'),
            ),
          ]);
          nativeLog = combat;
          const controller = pushedControllerStatus(account);
          gameplayLog = {
            ...commands,
            status: playerGameplayLiveStatus({...controller.liveStatus,
              charId: account.characterId, accountId: account.accountId,
              controlOwner: controller.controller,
              ownershipState: stateSseBroker.relay?.mirror(Number(account.characterId))?.f?.own,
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
        combatEvents: nativeLog ? nativeLog.events : undefined,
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
    if (url.pathname === '/api/social' && request.method === 'GET') {
      // G8L-71: text chat comes only from Native-confirmed public chat
      // receipts addressed to this viewer. The legacy social.jsonl file is no
      // longer a text-chat source. Both directions must be ready for chat.
      if (!account.characterId)
        return json(response, 409, { error: '請先建立角色' });
      const [feed, capability] = await Promise.all([
        readSocialFeed(url.searchParams.get('cursor'), withEmotionFeed(account, (chat) => readPublicChatFeed(account, chat)), { sql, decodeHexText }, enabledChatActions().includes(GLOBAL_CHAT_ACTION)), // G8L-245: + system feed; G8L-239: global mirror dedupe + emotion feed
        readPublicChatCapability(account),
      ]);
      const socialRevision = domainRevisionTracker.observe(account.characterId, {
        social: feed.cursor,
      }).social;
      return json(response, 200, {
        cursor: feed.cursor,
        reset: feed.reset,
        events: feed.events,
        socialRevision,
        capabilities: {
          publicText: { outbound: capability.outbound, inbound: true, reason: capability.reason },
          systemText: feed.systemText,
          partyText: capability.party,
          privateText: capability.whisper, globalText: capability.global, guildText: capability.guild,
          emotion: emotionCapability(capability), // G8L-239
          voice: voiceMessages.outbound(capability),
          voiceMaxDurationMs: voiceMessages.config.maxDurationMs, // G8L-244: from config/voice-limits.json
          voiceRecorder: { audioBitsPerSecond: voiceMessages.config.audioBitsPerSecond, stopLeadMs: voiceMessages.config.stopLeadMs, maxBytes: voiceMessages.config.maxBytes },
        },
      });
    }
    if (url.pathname === '/api/social' && request.method === 'POST') {
      if (!account.characterId)
        return json(response, 409, { error: '請先建立角色' });
      const body = await requestBody(request);
      return json(response, 202, await (body?.action === 'emotion' ? submitEmotion : submitPublicChat)(account, body));
    }
    if (url.pathname === '/api/social/voice' && request.method === 'POST') {
      if (!account.characterId)
        return json(response, 409, { error: '請先建立角色' });
      return voiceMessages.handleUpload(account, request, response);
    }
    if (url.pathname.startsWith('/api/social/') && account.characterId &&
        (await voiceMessages.handle(url, request, response, account))) return;
    if (url.pathname === '/api/status-point' && request.method === 'POST') {
      const body = await requestBody(request);
      // W2 fix12 m2: an unknown stat is a function of the body alone. Decide it before the world read, so a marked
      // resend of it costs 0 SQL and carries the proof that nothing was stored.
      if (!baseStats.has(String(body.stat ?? '').toLowerCase()))
        throw new HttpError(400, '無效的能力值', 0, '', 'invalid');
      const statPointCharId = Number(account.characterId);
      if (Number.isSafeInteger(statPointCharId) && statPointCharId > 0) {
        // Controller-specific routing: a SERVER_AGENT character MUST use the
        // rAthena-native Persistent Agent path. Never silently fall back to
        // OpenKore when the agent state cannot be read. G8L-211 P-ASYNC-Q: routed from the Native mirror (0 SQL).
        const controllerStatus = await commandControllerStatus(account);
        if (
          controllerStatus.available &&
          controllerStatus.controller === SERVER_AGENT_OWNER
        )
          return json(
            response,
            202,
            await queueServerAgentStatPoint(account, body.stat, body),
          );
        if (
          !controllerStatus.available &&
          controllerStatus.unavailableReason === 'agent_status_unavailable'
        )
          return json(response, 503, {
            error: '系統狀態暫時無法讀取，已停止操作以保護角色', admission: 'refused',
          });
      }
      // P2-OPENKORE-EXIT-MAINLINE: normal production no longer writes OpenKore
      // .cmd for stat allocation. Legacy OPENKORE gets a migration-required refusal.
      if (runtimeMode !== 'isolated-test')
        return json(response, 409, {
          error: 'LEGACY_OPENKORE_MIGRATION_REQUIRED',
          code: 'LEGACY_OPENKORE_MIGRATION_REQUIRED',
        });
      const result = await allocateStatusPoint(
          account,
          String(body.stat ?? ''),
          body,
        ),
        errorMessages = {
          character_mismatch: '角色識別已更新，請重試操作',
          revision_mismatch: '能力值狀態已更新',
          stat_cap_reached: '能力值已達目前上限',
          insufficient_points: '能力點數不足',
          command_rejected: '能力配點指令遭拒絕',
          bridge_timeout: '能力配點指令傳送逾時',
          confirmation_timeout: '伺服器尚未確認能力配點',
        };
      return json(response, result.accepted ? 200 : 409, {
        ...result,
        ...(result.accepted
          ? {}
          : { error: errorMessages[result.reason] ?? '能力配點失敗' }),
      });
    }
    if (url.pathname === '/api/skill-point' && request.method === 'POST') {
      const body = await requestBody(request);
      // W2 fix12 m2: same for the skill id (queueServerAgentSkillPoint keeps its own check).
      {
        const numericSkillId = Number(body.skillId);
        if (!Number.isSafeInteger(numericSkillId) || numericSkillId <= 0 || numericSkillId > 65535)
          throw new HttpError(400, '無效的技能', 0, '', 'invalid');
      }
      const skillPointCharId = Number(account.characterId);
      if (Number.isSafeInteger(skillPointCharId) && skillPointCharId > 0) {
        // G8L-211 P-ASYNC-Q: routed from the Native mirror (0 SQL).
        const controllerStatus = await commandControllerStatus(account);
        if (
          controllerStatus.available &&
          controllerStatus.controller === SERVER_AGENT_OWNER
        )
          // The P2F `upgradable` flag is a presentation hint only: it carries no
          // prerequisite metadata. The command is sent and rAthena's native
          // skill-tree validation is the sole authority.
          return json(
            response,
            202,
            await queueServerAgentSkillPoint(account, body.skillId, body),
          );
        if (
          !controllerStatus.available &&
          controllerStatus.unavailableReason === 'agent_status_unavailable'
        )
          return json(response, 503, {
            error: '系統狀態暫時無法讀取，已停止操作以保護角色', admission: 'refused',
          });
      }
      // P2-OPENKORE-EXIT-MAINLINE: normal production no longer writes OpenKore
      // .cmd for skill allocation. Legacy OPENKORE gets a migration-required refusal.
      if (runtimeMode !== 'isolated-test')
        return json(response, 409, {
          error: 'LEGACY_OPENKORE_MIGRATION_REQUIRED',
          code: 'LEGACY_OPENKORE_MIGRATION_REQUIRED',
        });
      const skillId = Number(body.skillId),
        snapshot = await currentStatusSnapshot(instanceId(account.accountId)),
        commandOptions = validateCharacterCommandRevision(
          body,
          snapshot,
          'inventory',
          account.characterId,
        );
      if (!snapshot || Number(snapshot.skillPoint) < 1)
        throw new Error('技能點數不足');
      const skill = snapshot.skills?.find(
        (entry) => Number(entry.id) === skillId,
      );
      if (!skill || Number(skill.upgradable) !== 1)
        throw new Error('此技能目前無法提升');
      return json(
        response,
        202,
        await queueCharacterCommand(
          account,
          'skill',
          String(skillId),
          commandOptions,
        ),
      );
    }
    if (url.pathname === '/api/skill-automation' && request.method === 'POST') {
      const body = await requestBody(request);
      // P2-OPENKORE-EXIT-MAINLINE row 8: the Persistent Agent command contract has
      // no skill-automation configuration command (start_farm carries only
      // skillEnabled/skillId for one attack skill). There is therefore no native
      // parity for attack/selfRecovery/selfBuff config, so production fails closed
      // instead of writing OpenKore .cmd. SERVER_AGENT => capability gap;
      // legacy OPENKORE => migration required.
      if (runtimeMode !== 'isolated-test') {
        const skCharId = Number(account.characterId);
        const skController =
          Number.isSafeInteger(skCharId) && skCharId > 0
            ? await readCharacterControllerStatus(account, skCharId, {
                includeFarmTarget: false,
              })
            : null;
        if (
          skController?.available &&
          skController.controller === SERVER_AGENT_OWNER
        )
          return json(response, 501, {
            error: 'CAPABILITY_NOT_NATIVE',
            code: 'CAPABILITY_NOT_NATIVE',
          });
        return json(response, 409, {
          error: 'LEGACY_OPENKORE_MIGRATION_REQUIRED',
          code: 'LEGACY_OPENKORE_MIGRATION_REQUIRED',
        });
      }
      return json(response, 202, await queueSkillAutomation(account, body));
    }
    if (url.pathname === '/api/supply-cycle' && request.method === 'POST') {
      if (!account.characterId)
        return json(response, 409, { error: '請先建立角色' });
      const body = await requestBody(request);
      // The old supply form now updates the same character-scoped policy as
      // /api/config. The native command remains gated until its deployment is
      // accepted; the legacy OpenKore control files are never written here.
      if (runtimeMode !== 'isolated-test') {
        const scCharId = Number(account.characterId);
        const scController = await readCharacterControllerStatus(account, scCharId, {
          includeFarmTarget: false,
        });
        if (scController?.available && scController.controller === SERVER_AGENT_OWNER) {
          if (!nativeSupplyPolicyCommandEnabled)
            return json(response, 501, {
              error: 'CAPABILITY_NOT_NATIVE', code: 'CAPABILITY_NOT_NATIVE',
            });
          const settings = normalizeSupplyCycle(body);
          const current = await loadCanonicalConfig({ instancesRoot,
            accountId: account.accountId, characterId: scCharId,
            persistMigration: true });
          const config = applySupplyCycleSettings(current.config, settings);
          try {
            const saved = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::handleDashboardRequest>dispatch>route[/api/supply-cycle]::call:savePlayerConfig", "(account,{config,expectedRevision:current.config.revision}) @if(url.pathname==='/api/sup)>if(runtimeMode!=='isolated-)>if(scController.available&&)>try", "savePlayerConfig", () => savePlayerConfig(account, { config,
              expectedRevision: current.config.revision }));
            return json(response, saved.execution.applied ? 200 : 202, {
              supplyCycle: settings, config: saved.config,
              execution: saved.execution });
          } catch (error) {
            if (error?.code === 'CONFIG_REVISION_CONFLICT')
              return json(response, 409, { error: error.code, config: error.current });
            throw error;
          }
        }
        return json(response, 409, {
          error: 'LEGACY_OPENKORE_MIGRATION_REQUIRED',
          code: 'LEGACY_OPENKORE_MIGRATION_REQUIRED',
        });
      }
      return json(response, 200, {
        supplyCycle: await saveSupplyCycle(account, body),
      });
    }
    if (url.pathname === '/api/grind-target' && request.method === 'POST') {
      if (!account.characterId)
        return json(response, 409, { error: '請先建立角色' });
      const body = await requestBody(request);
      if (body.commandId && body.requestId && String(body.commandId).toLowerCase() !== String(body.requestId).toLowerCase())
        throw new HttpError(409, 'idempotency_conflict');
      const charId = Number(account.characterId);
      const controllerStatus = await readCharacterControllerStatus(
        account,
        charId,
        { includeFarmTarget: false },
      );
      if (
        controllerStatus.available &&
        controllerStatus.controller === SERVER_AGENT_OWNER
      )
        return json(
          response,
          202,
          await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::handleDashboardRequest>dispatch>route[/api/grind-target]::call:queueManualRainbowIntent", "(account,body.mapId,'farm',body.commandId??body.requestId) @if(url.pathname==='/api/gri)>if(controllerStatus.availab)", "queueManualRainbowIntent", () => queueManualRainbowIntent(account, body.mapId, 'farm', body.commandId ?? body.requestId)),
        );
      if (
        !controllerStatus.available &&
        controllerStatus.unavailableReason === 'agent_status_unavailable'
      )
        return json(response, 503, {
          error: '系統狀態暫時無法讀取，已停止操作以保護角色', admission: 'refused',
        });
      // P2-OPENKORE-EXIT-MAINLINE row 37: SERVER_AGENT grind-target uses the
      // native W4 relocation coordinator above. The legacy OPENKORE branch writes
      // grind-hub/supply `.cmd` via saveGrindTarget; production fails closed
      // instead (no `.cmd`, no `.result`, no worker, no status.json).
      if (runtimeMode !== 'isolated-test')
        return json(response, 409, {
          error: 'LEGACY_OPENKORE_MIGRATION_REQUIRED',
          code: 'LEGACY_OPENKORE_MIGRATION_REQUIRED',
        });
      return json(response, 202, {
        grindTarget: await saveGrindTarget(account, body.mapId),
      });
    }
    if (url.pathname === '/api/world-map-teleport' && request.method === 'POST') {
      if (!account.characterId)
        return json(response, 409, { error: '請先建立角色' });
      const body = await requestBody(request);
      // P-ASYNC-1: before the controller read below, so a refusal costs 0 SQL.
      refuseWhileSupplying(account, body.mapId);
      if (body.commandId && body.requestId && String(body.commandId).toLowerCase() !== String(body.requestId).toLowerCase())
        throw new HttpError(409, 'idempotency_conflict');
      const controller = await readCharacterControllerStatus(account,
        Number(account.characterId), { includeFarmTarget: false });
      if (!controller.available || controller.controller !== SERVER_AGENT_OWNER)
        return json(response, 409, { error: 'SERVER_AGENT_REQUIRED', admission: 'refused' });
      return json(response, 202,
        await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::handleDashboardRequest>dispatch>route[/api/world-map-teleport]::call:queueManualRainbowIntent", "(account,body.mapId,'town',{requestId:body.commandId??body.re) @if(url.pathname==='/api/wor)", "queueManualRainbowIntent", () => queueManualRainbowIntent(account, body.mapId, 'town', {
          requestId: body.commandId ?? body.requestId, preservePendingTeleport: body.preservePendingTeleport === true,
        })));
    }
    if (url.pathname === '/api/saved-town' && request.method === 'POST') {
      if (!account.characterId)
        return json(response, 409, { error: '請先建立角色' });
      const body = await requestBody(request);
      const mapId = String(body.mapId ?? '');
      if (mapId !== 'g8l_hub') throw new HttpError(409, 'HUB_SAVE_REQUIRED', 0, '', 'refused');
      const controller = await readCharacterControllerStatus(account,
        Number(account.characterId), { includeFarmTarget: false });
      if (!controller.available || controller.controller !== SERVER_AGENT_OWNER ||
          controller.agentMode !== 'PERSISTENT_IDLE' || !controller.liveStatus?.fresh)
        throw new HttpError(409, 'SERVER_AGENT_IDLE_REQUIRED', 0, '', 'refused');
      if (controller.liveStatus.map !== mapId)
        throw new HttpError(409, 'SAVED_TOWN_REQUIRES_PRESENCE', 0, '', 'refused');
      const command = await queueOwnershipCommand(account, Number(account.characterId),
        { action: 'set_saved_town', commandId: body.commandId, expectedRevision: Number(controller.revision) },
        { targetMap: mapId, saveX: 19, saveY: 16 });
      return json(response, 202, { command, targetMap: mapId });
    }
    if (url.pathname === '/api/job-change' && request.method === 'POST') {
      if (!account.characterId)
        return json(response, 409, { error: '請先建立角色' });
      const body = await requestBody(request);
      return json(response, 202, await queueJobChangeAction(account, body));
    }
    if (url.pathname === '/api/npc-dialog' && request.method === 'GET') {
      if (!account.characterId) return json(response, 409, {error: 'character_required'});
      const snapshot = pushReadModel.snapshot(account);
      return json(response, 200, snapshot?.npcDialog ?? {active: false, source: 'persistent_agent', unavailable: true});
    }
    if (url.pathname === '/api/npc-dialog' && request.method === 'POST') {
      if (!account.characterId)
        return json(response, 409, { error: '請先建立角色' });
      const body = await requestBody(request);
      // G8L-211 P-ASYNC-Q: routed from the Native mirror (0 SQL), like the stat and skill routes.
      const controllerStatus = commandControllerStatus(account);
      if (
        controllerStatus.available &&
        controllerStatus.controller === SERVER_AGENT_OWNER
      )
        return json(
          response,
          202,
          await queueServerAgentNpcDialog(account, body),
        );
      if (
        !controllerStatus.available &&
        controllerStatus.unavailableReason === 'agent_status_unavailable'
      )
        return json(response, 503, {
          error: '系統狀態暫時無法讀取，已停止操作以保護角色', admission: 'refused',
        });
      // P2-OPENKORE-EXIT-MAINLINE: normal production no longer writes OpenKore
      // .cmd for NPC dialog. Legacy OPENKORE controllers get a migration-required
      // refusal; only authorized isolated/closed-test diagnostics may use .cmd.
      if (runtimeMode !== 'isolated-test')
        return json(response, 409, {
          error: 'LEGACY_OPENKORE_MIGRATION_REQUIRED',
          code: 'LEGACY_OPENKORE_MIGRATION_REQUIRED',
        });
      // Remaining legacy OPENKORE-controlled characters keep the existing .cmd
      // dialog path during the transition. Generic "talk" has no legacy
      // equivalent, so it fails explicitly instead of being silently dropped.
      const legacyAction = String(body.action ?? '');
      if (legacyAction === 'next')
        return json(
          response,
          202,
          await queueCharacterCommand(account, 'npc_next', '1'),
        );
      if (legacyAction === 'select') {
        const choice = Number(body.index);
        if (!Number.isInteger(choice) || choice < 1 || choice > 20)
          return json(response, 422, { error: 'invalid_transition' });
        return json(
          response,
          202,
          await queueCharacterCommand(account, 'npc_select', String(choice)),
        );
      }
      if (legacyAction === 'close')
        return json(
          response,
          202,
          await queueCharacterCommand(account, 'npc_close', '1'),
        );
      return json(response, 409, {
        error: 'npc_talk_requires_server_agent',
        code: 'npc_talk_requires_server_agent',
      });
    }
    if (
      url.pathname === '/api/onboarding/resume' &&
      request.method === 'POST'
    ) {
      // G8L-108: novice onboarding retired for every character.
      if (await noviceOnboardingRetired(Number(account.characterId))) throw new HttpError(409, 'onboarding_retired');
      const body = await requestBody(request);
      return json(
        response,
        202,
        await queueOnboardingResume(account, body.questId),
      );
    }
    if (url.pathname === '/api/quest-sequence' && request.method === 'GET') {
      const sequenceCharId = Number(account.characterId);
      if (!Number.isSafeInteger(sequenceCharId) || sequenceCharId <= 0)
        return json(response, 409, { error: 'character_required' });
      return json(response, 200, await readQuestSequenceProjection(sequenceCharId));
    }
    if (url.pathname === '/api/onboarding/advance' && request.method === 'POST')
      return json(response, 202, await queueOnboardingAdvance(account));
    if (url.pathname === '/api/onboarding/graduate' && request.method === 'POST')
      return json(response, 202, await queueOnboardingGraduate(account));
    if (url.pathname === '/api/eden/enroll' && request.method === 'POST')
      return json(response, 202, await queueEdenEnrollment(account));
    if (url.pathname === '/api/eden/task' && request.method === 'POST') {
      const body = await requestBody(request);
      return json(
        response,
        202,
        await queueEdenTask(account, String(body.taskId ?? '')),
      );
    }
    if (url.pathname === '/api/status-reset-info' && request.method === 'GET') {
      const infoCharId = Number(account.characterId);
      if (!Number.isSafeInteger(infoCharId) || infoCharId <= 0)
        return json(response, 409, { error: 'character_required' });
      const info = (await connectionObservationCache.read(account))?.reset;
      return json(response, 200, info ?? {loading: true});
    }
    if (url.pathname === '/api/character-reset' && request.method === 'POST') {
      const body = await requestBody(request);
      const type = String(body.type ?? '');
      const commandId = String(body.commandId ?? '').toLowerCase();
      const result = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::handleDashboardRequest>dispatch>route[/api/character-reset]::call:queueCharacterReset", "(account,type,commandId) @if(url.pathname==='/api/cha)", "queueCharacterReset", () => queueCharacterReset(account, type, commandId));
      return json(response, result.command.status === 'CONFIRMED' ? 200 : 202, result);
    }
    if (url.pathname === '/api/character-reset-command' && request.method === 'GET') {
      const charId = Number(account.characterId);
      if (!Number.isSafeInteger(charId) || charId <= 0)
        return json(response, 409, { error: 'character_required' });
      const commandId = String(url.searchParams.get('commandId') ?? '').toLowerCase();
      if (!commandIdPattern.test(commandId))
        return json(response, 422, { error: 'invalid_command_id' });
      const command = await getOwnershipCommandView(account, charId, commandId);
      if (command.action !== 'reset_character_stat' && command.action !== 'reset_character_skill')
        return json(response, 403, { error: 'ownership_conflict' });
      return json(response, 200, { command,
        cooldowns: pushReadModel.reset(charId) });
    }
    if (url.pathname === '/api/item-action' && request.method === 'POST') {
      if (!account.characterId)
        return json(response, 409, { error: '請先建立角色' });
      const body = await requestBody(request);
      return json(response, 202, await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::handleDashboardRequest>dispatch>route[/api/item-action]::call:queueItemAction", "(account,body) @if(url.pathname==='/api/ite)", "queueItemAction", () => queueItemAction(account, body)));
    }
    if (url.pathname === '/api/automation' && request.method === 'POST') {
      if (!account.characterId)
        return json(response, 409, { error: '請先建立角色' });
      const body = await requestBody(request);
      if (body.action !== 'start' && body.action !== 'stop')
        return json(response, 400, { error: '無效操作' });
      const charId = Number(account.characterId);
      const controllerStatus = await readCharacterControllerStatus(
        account,
        charId,
        { includeFarmTarget: true },
      );
      if (
        controllerStatus.available &&
        controllerStatus.controller === SERVER_AGENT_OWNER
      )
        return json(
          response,
          202,
          await withLegacyHandlerNativeWaitPermit("ops/ro-stack/dashboard.mjs::handleDashboardRequest>dispatch>route[/api/automation]::call:queueCanaryAutomation", "(account,controllerStatus,body) @if(url.pathname==='/api/aut)>if(controllerStatus.availab)", "queueCanaryAutomation", () => queueCanaryAutomation(account, controllerStatus, body)),
        );
      if (
        !controllerStatus.available &&
        controllerStatus.unavailableReason === 'agent_status_unavailable'
      )
        return json(response, 503, {
          error: '系統狀態暫時無法讀取，已停止操作以保護角色', admission: 'refused',
        });
      // Authoritative controller is OPENKORE, or the Persistent Agent schema is
      // not deployed: existing behaviour is preserved unchanged.
      // P2-OPENKORE-EXIT-MAINLINE: only an explicitly legacy OPENKORE-controlled
      // character may use the worker path. A SERVER_AGENT character, or any
      // unreadable controller state, fails closed above and never spawns OpenKore.
      if (controllerStatus.controller !== OPENKORE_OWNER)
        return json(response, 409, {
          error: 'CAPABILITY_NOT_NATIVE',
          code: 'CONTROLLER_UNSUPPORTED',
        });
      // P2-OPENKORE-EXIT-MAINLINE: normal production no longer launches an
      // OpenKore worker from automation. Explicit legacy OPENKORE controllers get
      // a migration-required refusal; only authorized isolated diagnostics may
      // still start a worker (stop is always allowed).
      if (body.action === 'start' && runtimeMode !== 'isolated-test')
        return json(response, 409, {
          error: 'LEGACY_OPENKORE_MIGRATION_REQUIRED',
          code: 'LEGACY_OPENKORE_MIGRATION_REQUIRED',
        });
      if (body.action === 'start') {
        // Isolated-test mode: reject before writing intent so a copied
        // desired_running row is never treated as permission. Production is a
        // no-op here.
        const isolatedRejection = isolatedWorkerLaunchRejection(account);
        if (isolatedRejection)
          return json(response, 403, {
            error: isolatedRejection.code,
            reason: isolatedRejection.reason,
          });
        await setAutomationIntent(account.accountId, true);
        await startWorker(account);
      } else {
        await setAutomationIntent(account.accountId, false);
        await stopWorker(account);
      }
      return json(response, 200, { ok: true, action: body.action });
    }
    return json(response, 404, { error: 'not_found' });
      };
      await route();
      return reply;
    };
    const reply = account && isPlayerCommandRoute(url.pathname, request.method)
      ? await submitPlayerCommand(account, await requestBody(request), () => {
          playerCommandCap(account, url.pathname);
          return dispatch();
        }, url.pathname, { resend: request.headers?.['x-command-resend'] === '1' })
      : await dispatch();
    if (reply) {
      response.admissionVerdict = admissionVerdict(reply);
      return json(response, reply.status, reply.data, reply.headers);
    }
  } catch (error) {
    response.admissionVerdict = admissionVerdict(error);
    // A full DB pool on a command route is a coded, retryable 503 (the verdict says whether a write had been issued).
    const queueFull = queueFullResponse(error, requestMetricUrl, request.method) ??
      (response.playerCommandRoute && databaseQueueFull(error)
        ? { status: 503, body: { error: 'DB_QUEUE_FULL', code: 'DB_QUEUE_FULL' }, headers: { 'retry-after': '1' } } : null);
    if (queueFull) return json(response, queueFull.status, queueFull.body, queueFull.headers);
    console.error('Dashboard request failed:', error);
    const status = httpErrorStatus(error);
    const headers = Number(error?.retryAfter)
      ? { 'retry-after': String(error.retryAfter) }
      : {};
    return json(
      response,
      status,
      {
        ...playerRefusalCode(error, status),
        ...codedErrorBody(error, status, HttpError, publicErrorMessage),
        ...(error.automationController ? {
          code: 'task_already_active', blocker: 'task_already_active',
          controller: error.automationController,
        } : {}),
        // W2 fix21 (M2-3): a manual travel press that ended without a teleport and cannot be called refused; the page closes its wait.
        ...(error?.pressEnded === true ? { settled: error.pressStoppedOnly === true ? 'stopped_only' : error.pressStopped === true ? 'closed' : 'ended' } : {}),
      },
      headers,
    );
  }
}

const dashboardServer = createServer((request, response) =>
  runWithHandlerNativeWaitContext({ mode: 'production' }, () => runWithWebLatencyTrace(request, response, () =>
    handleDashboardRequest(request, response),
  )),
);
let dashboardShuttingDown = false;
async function shutdownDashboard() {
  if (dashboardShuttingDown) return;
  dashboardShuttingDown = true;
  dashboardServer.closeAllConnections?.();
  await new Promise((resolve) => dashboardServer.close(() => resolve()));
  await databasePool.close();
  process.exit(0);
}
const shutdownSafely = nonOverlappingTask(shutdownDashboard, 'DASHBOARD_SHUTDOWN_FAILED');
process.once('SIGTERM', shutdownSafely);
process.once('SIGINT', shutdownSafely);
dashboardServer.listen(port, host, () => {
  console.log(`RO multiplayer dashboard listening on http://${host}:${port}`);
  // G8L-211: no background DB/state reconciliation. Native #55 owns relocation,
  // direct farm, deferred restore and automation recovery pushes.

});
