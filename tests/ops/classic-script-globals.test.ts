import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadRegistry, renderBlock, spliceConfig } from '../../scripts/sync-classic-script-globals.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const config = fs.readFileSync(path.join(root, '.oxlintrc.json'), 'utf8');
const entries = loadRegistry();
const dashboard = 'ops/ro-stack/dashboard/';

// Main 08a20418d's 38 pairs, with read-only consumers tightened by the F1 audit.
const consumers = [
  {
    file: 'app.js',
    readonly: ['StateDelta', 'RainbowWorldMap', 'RainbowWorldMapConfig', 'chatChannelDefs',
      'chatChannelBadges', 'defaultVisibleChatChannels', 'applyChatFilter', 'selectChatChannel',
      'chatPrerequisitesMet', 'chatCapabilityReady', 'chatChannelUnwired', 'chatErrorText',
      'applyChatReadiness', 'selectChatSendChannel', 'renderChatChannelSettings',
      'combatAudioCursor', 'officialCombatSoundRoot', 'gfxSetting', 'setMusicImmersive',
      'combatAudio', 'GFX_LABEL', 'combatAudioBufferLoads', 'jobNames', 'travelCueSessions',
      'MUSIC_REAL_END_S', 'firstJobs', 'travelCueKeys', 'damageFloatFontFamilies', 'musicImmersive',
      'glassSetting', 'MUSIC_RETRY_MS', 'combatAudioAssetLoads', 'combatAudioBuffers',
      'mapMusicSource', 'createWebViewerId', 'mapNames', 'userMapPlaylists', 'combatSounds',
      'localizedItemDisplayName', 'bindItemName', 'names', 'userMapPlaylist', 'defaultAudio',
      'officialDamageSources', 'musicAudible',
      'observeVisibleChange', 'sendWebExperienceTelemetry', 'applyWebExperienceTelemetry',
      'completeLatencyInteraction', 'noteMinimapDeliveryGap', 'settleExperienceTrace',
      'flushWebExperienceTelemetry', 'parseServerTiming', 'webLatencyTrace', 'reportHuntDiary',
      'markExperienceAuthoritative', 'beginLatencyInteraction', 'minimapMotionRumSnapshot',
      'webExperienceTelemetry', 'markExperienceRequest', 'markExperienceResponse',
      'beginExperienceTrace', 'reportPushApplyFailure',
      'hasInventoryIdentity', 'openCardMergeDialog', 'attachCardArtPreviewData',
      'setupCardArtPreview', 'equippedItemEntries', 'setupCardMergeDialog', 'inventoryIdentityOf',
      'attachItemDetailData', 'taskInProgress', 'inventoryMatchesIdentity', 'renderInventory',
      'setInventory', 'createItemIcon', 'selectedCardIdentity', 'cardPickerCurrent',
      'syncAdminSurfaceLink', 'nodeInventoryIdentity', 'inventoryIdentityKey',
      'setInventoryLoading', 'equipmentSlotBits', 'closeCardMergeDialog', 'currentShowcaseLayers',
      'showcaseLayersFor', 'closeCardArtPreview',
      'setAuthLoading', 'rankingState', 'preloadCharacterShowcase', 'showcaseAsset',
      'showcaseDirectionLabels', 'showcaseCycleDuration', 'rankingJobIds',
      'renderCharacterShowcase', 'showcasePreloads', 'prepareCharacterSelectionCore',
      'setupCharacterShowcase', 'renderCharacterSelectionSummary', 'layerAnchorOffset',
      'renderRanking', 'loadRanking', 'setupRankings',
      'layoutDamageFloatPreview', 'musicMapContext', 'updateDamagePreviewGesture', 'BGMDBG_ROWS',
      'clampDamagePreviewValue', 'pct', 'setMusicContext', 'stopDamagePreviewGesture', 'statCost',
      'duration', 'syncGfxControls', 'reportCombatSound', 'syncAudioControls', 'BGMDBG_KEY',
      'playCombatSound',
      'prefetchMapInfo', 'presentCombatEvent', 'mapDisplayName', 'playInterfaceEventSound',
      'renderEventDelta', 'eventClass', 'hasHan', 'localize', 'damageEvent',
      'renderSocialDelta', 'loadSocialOnce', 'parseFld2',
      'ensureMap', 'paintMinimap', 'syncMinimapCanvas', 'ensureOriginalMinimapManager',
      'updateMinimapTargets', 'sampleMinimapTrack',
      'mountRainbowBridge', 'rainbowMapDetail', 'prepareRainbowBridge', 'aimRainbowYou',
      'renderGearBag', 'gearMarks', 'canRequestSkillPoint', 'expProgressDetail', 'unmetSkills',
      'setCharacter', 'fillSkillDetail', 'expProgressText', 'setLoot', 'skillResourceState',
      'jobChangeAction', 'skillFull', 'skillLayoutSections', 'closeSkillDetail', 'setServices',
      'setEquipment', 'skillsComplete',
      'loadSkillTrees',
      'loadMapInfo', 'currentMapInfoId', 'farmMapAvailabilityFor', 'farmMapSelectionAvailable',
      'syncGrindTargetSummary', 'renderMapInfo', 'loadFarmMapAvailability',
      'setCharacterSelectState', 'closeCharacterResetDialog', 'releaseReauthPendingKey',
      'oauthReturnNotice', 'saveCharacterCreateDraft', 'characterNameLetters',
      'characterNameMaxBytes', 'refreshCharacterResetInfo', 'SHOW_CHARACTER_AUTONOMY_BUTTON',
      'renderCreateAppearance', 'showEmptyCharacterSelect', 'closeCharacterRelease', 'syncGoogleUi',
      'characterCreateError', 'beginDiscordLink', 'guardedOAuthBegin', 'beginOAuthAccountAction',
      'submitCharacterReset', 'renderCharacterResetState', 'showCharacterCreate',
      'openCharacterRelease', 'clearCharacterCreateDraft'],
    writable: ['musicResting', 'musicPlaylistKey', 'musicFailures', 'gfxShown', 'gfxStepped',
      'combatAudioContext', 'musicRetryTimer', 'musicPlaylistIndex', 'musicContext',
      'minimapTelemetryLastAt', 'minimapFreshnessTelemetryLastAt', 'minimapTelemetryLastPosition',
      'damagePreviewGesture',
      'gearKind', 'bagSorted',
      'characterAutonomyEligible', 'releaseReauthVerified', 'characterResetCharId',
      'accountCredentials', 'characterResetPendingCommandId', 'characterCreatePending',
      'characterResetInfo', 'characterResetPending', 'characterReleasePending',
      'disconnectedReturn'],
  },
  {
    file: 'chat-channels.js',
    readonly: ['$', 'authenticated', 'currentCharacterName', 'show', 'visibleChatChannels',
      'currentWebInterest', 'api', 'isInternalChatEvent', 'pendingChatRows', 'stateStreamSession', 'ObservationInterest', 'socialNode', 'captureClassicAccountScope'],
    writable: ['currentChatChannel', 'currentChatSendChannel', 'chatReady',
      'chatTransportReady', 'chatCapabilities',
      'socialEvents', 'socialCursor', 'socialLoadActive'],
  },
  {
    file: 'chat-emotes.mjs',
    readonly: ['$', 'api', 'show', 'pendingChatRows', 'trackChatCommand', 'socialNode', 'lastState',
      'appCommandScope', 'chatCapabilities', 'chatTransportReady', 'chatPrerequisitesMet',
      'chatErrorText', 'currentCharacterName'],
    writable: [],
  },
];

function modesFor(file: string) {
  const overrides = JSON.parse(`[${renderBlock(entries)}]`);
  return overrides.find((override: { files: string[] }) => override.files.includes(dashboard + file)).globals;
}

describe('classic-script globals consumer contract', () => {
  it.each(consumers)('$file keeps its independently audited binding permissions', (consumer) => {
    const expected = Object.fromEntries([
      ...consumer.readonly.map((name) => [name, 'readonly']),
      ...consumer.writable.map((name) => [name, 'writable']),
    ]);
    expect(modesFor(consumer.file)).toEqual(expected);
  });
});

describe('classic-script globals config splicing', () => {
  it.each(['LF', 'CRLF'])('accepts unchanged content after a normal %s checkout', (kind) => {
    const lf = spliceConfig(config, entries).replaceAll('\r\n', '\n');
    const checkout = kind === 'CRLF' ? lf.replaceAll('\n', '\r\n') : lf;
    expect(spliceConfig(checkout, entries)).toBe(checkout);
    expect(JSON.parse(checkout)).toEqual(JSON.parse(lf));
  });

  it.each(['LF', 'CRLF'])('still repairs real content drift with %s line endings', (kind) => {
    const lf = spliceConfig(config, entries).replaceAll('\r\n', '\n');
    const clean = kind === 'CRLF' ? lf.replaceAll('\n', '\r\n') : lf;
    const drift = clean.replace('"StateDelta": "readonly"', '"StateDelta": "writable"');
    expect(drift).not.toBe(clean);
    expect(spliceConfig(drift, entries)).toBe(clean);
  });

  it.each([
    '{\n  "overrides": [\n    {"files":["keep.js"],"rules":{"no-undef":"error"}}\n  ]\n}\n',
    '{\n  "overrides": [\n  ]\n}\n',
  ])('rejects marker-free JSON rather than returning a damaged config', (unmarked) => {
    expect(() => JSON.parse(unmarked)).not.toThrow();
    expect(() => spliceConfig(unmarked, entries)).toThrow(/markers.*missing/);
  });
});
