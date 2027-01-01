// G8L-211 dashboard.mjs 第三輪 S4：只讀不寫的路由本體（內部健康、素材清單、管理端體驗觀測、聊天進場讀取），逐字搬自 dashboard.mjs；
// 路由條件與權限檢查順序留在 dashboard.mjs，外部相依從參數傳入。serveSocialFeed 的 json 由 dispatch() 傳入（回應先收集、後送出）。
import { percentile, requestMetricsSummary, summarizeRate } from './dashboard-query-monitor.mjs';
import { emotionCapability } from './dashboard/emotion-contract.mjs';
import { GLOBAL_CHAT_ACTION, enabledChatActions } from './dashboard/public-chat-contract.mjs';
import { readSocialFeed } from './persistent-agent/system-message-read-model.mjs';
import { getRoAssetPublicSnapshot } from './ro-asset-resolver.mjs';
import { readPublicChatFeed } from './social-chat.mjs';
import { buildObservatoryReport } from './web-experience/player-web-observatory.mjs';
import { CANARY_ACTIONS as WEB_EXPERIENCE_CANARY_ACTIONS } from './web-experience/production-telemetry.mjs';
import { publicObservationPolicy } from './web-observation.mjs';

export function createDashboardReadRoutes({
  characterProjectionCache, combatSseBroker, databaseMetrics, databasePool, databaseWriteAdmission, decodeHexText,
  domainRevisionTracker, eventLoopLagSummary, gcMetrics, isAdminSurfaceHost, json, logProjectionLineLimit,
  loopbackRequest, moveDirect, notifyPersistentAgentCommand, npcChat, npcStory, playerWebObservatory,
  productionMetricsStartedAt, readPublicChatCapability, securityHeaders, serviceHealth, serviceSnapshots, sql,
  voiceMessages, weatherCapability, webActivityWriter, webExperienceHealth, webExperienceTelemetry, webPresenceSummary,
}) {
async function serveInternalHealth(request, response) {
      if (!loopbackRequest(request))
        return json(response, 404, { error: 'not_found' });
      return json(response, 200, {
        services: await serviceHealth(),
        commandWakeEnabled: notifyPersistentAgentCommand.enabled,
        serviceSnapshots: serviceSnapshots.summary(), // PK-N5 2b: windows that still read the export tables, by kind and reason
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
            writeAdmission: databaseWriteAdmission.stats(),
            moveDirect: moveDirect.stats(),
            ...summarizeRate(databaseMetrics.rates),
            p50Ms: percentile(databaseMetrics.latencies, 0.5),
            p95Ms: percentile(databaseMetrics.latencies, 0.95),
            p99Ms: percentile(databaseMetrics.latencies, 0.99),
            pool: databasePool.config,
            webActivityWrites: webActivityWriter.stats(),
          },
          metricsStartedAt: productionMetricsStartedAt,
        },
        monitoring: {
          workerRecovery: {
            intervalMs: 30_000,
            signal: 'state.json + pid',
          },
          logProjection: {
            bytesRead: 0,
            fullScans: 0,
            incrementalReads: 0,
            cachedWorkers: 0,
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

async function serveRoAssets(request, response) {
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

async function serveWebExperienceSummary(url, response) {
      const window = ['1h', '24h'].includes(url.searchParams.get('window'))
        ? url.searchParams.get('window')
        : '1h';
      return json(response, 200, {
        ...(await webExperienceTelemetry.snapshot({ window })),
        telemetryStatus: webExperienceTelemetry.status(),
      });
}

async function serveWebExperienceObservatory(request, response) {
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

async function serveWebExperienceAction(url, webExperienceActionMatch, response) {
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

async function serveWebExperienceHealth(url, response) {
      const window = ['1m', '5m', '15m'].includes(url.searchParams.get('window'))
        ? url.searchParams.get('window')
        : '5m';
      return json(response, 200, {
        ...webExperienceHealth.snapshot({ window }),
        status: webExperienceHealth.status(),
      });
}

async function serveWebExperienceHealthDetail(url, webExperienceHealthMatch, response) {
      const window = ['1m', '5m', '15m'].includes(url.searchParams.get('window'))
        ? url.searchParams.get('window')
        : '5m';
      return json(response, 200, {
        ...webExperienceHealth.actionDetail(webExperienceHealthMatch[1], { window }),
        status: webExperienceHealth.status(),
      });
}

async function serveSocialFeed(url, account, response, json) {
      // G8L-71: text chat comes only from Native-confirmed public chat
      // receipts addressed to this viewer. The legacy social.jsonl file is no
      // longer a text-chat source. Both directions must be ready for chat.
      if (!account.characterId)
        return json(response, 409, { error: '請先建立角色' });
      if (url.searchParams.get('scope') === 'global') {
        const feed = enabledChatActions().includes(GLOBAL_CHAT_ACTION)
          ? await readPublicChatFeed(account, null, true)
          : { events: [] };
        return json(response, 200, { events: feed.events });
      }
      const [feed, capability] = await Promise.all([
        readSocialFeed(url.searchParams.get('cursor'), (chat) => readPublicChatFeed(account, chat), { sql, decodeHexText }, enabledChatActions().includes(GLOBAL_CHAT_ACTION)), // G8L-245: + system feed; G8L-239: global mirror dedupe; G8L-211 chat p2: emotes are never chat lines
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
          voiceRecorder: { audioBitsPerSecond: voiceMessages.config.audioBitsPerSecond, stopLeadMs: voiceMessages.config.stopLeadMs, maxBytes: voiceMessages.config.maxBytes }, npcChat: npcChat.capability(account), ...npcStory.capability(account), ...weatherCapability(account), // 這條讀取路不知道 is_test：測試專用的點播單只經推送給測試帳號，這裡只給公開的
        },
      });
}

return {
  serveInternalHealth,
  serveRoAssets,
  serveWebExperienceSummary,
  serveWebExperienceObservatory,
  serveWebExperienceAction,
  serveWebExperienceHealth,
  serveWebExperienceHealthDetail,
  serveSocialFeed,
};
}
