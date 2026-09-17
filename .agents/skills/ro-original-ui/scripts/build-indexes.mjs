import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, extname, join, relative } from 'node:path';

const root = process.cwd();
const clientDir =
  process.env.RO_CLIENT_DIR ??
  'C:\\Program Files (x86)\\Gravity\\RagnarokOnline';
const skinDir = join(clientDir, 'skin', 'default');
const skinOutputDir = join(root, 'public', 'ro', 'client', 'skin', 'default');
const tabOutputDir = join(
  root,
  'public',
  'ro',
  'client',
  'ui',
  'original',
  'tab',
);
const statusOutputDir = join(
  root,
  'public',
  'ro',
  'client',
  'ui',
  'original',
  'status',
);
const equipmentOutputDir = join(
  root,
  'public',
  'ro',
  'client',
  'ui',
  'original',
  'equipment',
);
const loginOutputDir = join(
  root,
  'public',
  'ro',
  'client',
  'ui',
  'original',
  'login',
);
const characterSelectOutputDir = join(
  root,
  'public',
  'ro',
  'client',
  'ui',
  'original',
  'character-select',
);
const readJson = async (path) =>
  JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
const clientManifest = await readJson(
  join(root, 'public', 'ro', 'client', 'manifest.json'),
);
const soundManifest = await readJson(
  join(root, 'public', 'ro', 'client', 'sfx', 'official', 'combat-manifest.json'),
);
const generatedAt = new Date().toISOString();
const executable = {
  path: 'RagnarokOnline/Ragnarok.exe',
  fileVersion: '2.0.0.1',
  sha256: clientManifest.clientExecutable.sha256,
};

const sha256 = (bytes) =>
  createHash('sha256').update(bytes).digest('hex');
const webPath = (path) => relative(root, path).replaceAll('\\', '/');
const bmpSize = (bytes) => {
  if (bytes.length < 26 || bytes.toString('ascii', 0, 2) !== 'BM')
    throw new Error('BMP header invalid');
  return {
    width: Math.abs(bytes.readInt32LE(18)),
    height: Math.abs(bytes.readInt32LE(22)),
  };
};
const jpegSize = (bytes) => {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8)
    throw new Error('JPEG header invalid');
  let offset = 2;
  while (offset + 9 < bytes.length) {
    while (offset < bytes.length && bytes[offset] !== 0xff) offset += 1;
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset++];
    if (marker === 0xd8 || marker === 0xd9) continue;
    const length = bytes.readUInt16BE(offset);
    if (
      [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)
    ) {
      return {
        width: bytes.readUInt16BE(offset + 5),
        height: bytes.readUInt16BE(offset + 3),
      };
    }
    offset += length;
  }
  throw new Error('JPEG dimensions not found');
};
const categoryOf = (name) => {
  const key = name.toLowerCase();
  if (key.startsWith('scroll')) return 'scrollbar';
  if (key.startsWith('checkbox') || key.startsWith('radiobtn'))
    return 'choice-control';
  if (key.startsWith('sysbox') || key === 'win_msgbox.bmp')
    return 'window-chrome';
  if (key.startsWith('chat_')) return 'chat-control';
  if (key === 'colorchip.bmp') return 'color-control';
  if (key === 'shop.bmp') return 'window-icon';
  return 'button';
};
const stateOf = (name) => {
  const key = basename(name, extname(name)).toLowerCase();
  if (key === 'checkbox_0') return ['unchecked'];
  if (key === 'checkbox_1') return ['checked'];
  if (key === 'radiobtn_off') return ['unchecked'];
  if (key === 'radiobtn_on') return ['checked'];
  if (/_a$/.test(key)) return ['normal'];
  if (/_b$/.test(key)) return ['pressed'];
  if (/_c$/.test(key)) return ['disabled-or-third-state-unverified'];
  return ['state-semantics-unverified'];
};
const implementedSkinFiles = new Set([
  'BTN_OK_A.bmp',
  'BTN_OK_B.bmp',
  'btn_cancel_a.bmp',
  'btn_cancel_b.bmp',
  'btn_send_a.bmp',
  'btn_send_b.bmp',
  'btn_next_a.bmp',
  'btn_next_b.bmp',
  'btn_close_a.bmp',
  'btn_close_b.bmp',
  'btn_back_a.bmp',
  'btn_back_b.bmp',
  'checkbox_0.bmp',
  'checkbox_1.bmp',
  'radiobtn_off.bmp',
  'radiobtn_on.bmp',
]);

const skinEntries = [];
for (const name of (await readdir(skinDir)).filter(
  (value) => extname(value).toLowerCase() === '.bmp',
)) {
  const sourceFile = join(skinDir, name);
  const sourceBytes = await readFile(sourceFile);
  const pngName = `${basename(name, extname(name))}.png`;
  const outputFile = join(skinOutputDir, pngName);
  const outputBytes = await readFile(outputFile);
  skinEntries.push({
    id: `skin-default-${basename(name, extname(name)).toLowerCase()}`,
    category: categoryOf(name),
    sourceType: 'official-client-file',
    sourceArchive: null,
    archiveSha256: null,
    sourcePath: `RagnarokOnline/skin/default/${name}`,
    sourceSha256: sha256(sourceBytes),
    sourceBytes: sourceBytes.length,
    format: 'bmp',
    ...bmpSize(sourceBytes),
    states: stateOf(name),
    intendedUse: categoryOf(name),
    clientExecutableVersion: executable.fileVersion,
    clientExecutableSha256: executable.sha256,
    modified: false,
    conversion: 'BMP to PNG; magenta color key becomes transparent alpha',
    webOutput: webPath(outputFile),
    webOutputSha256: sha256(outputBytes),
    sourceVerified: true,
    clientBehaviorVerified:
      name.startsWith('checkbox_') || name.startsWith('radiobtn_'),
    implementationStatus: implementedSkinFiles.has(name)
      ? 'IMPLEMENTED'
      : 'SOURCE_VERIFIED',
    evidence: [
      'docs/RO_OFFICIAL_UI_ASSET_POLICY.md',
      'scripts/import-ro-default-skin.mjs',
    ],
  });
}

const archive = clientManifest.archives.find((entry) => entry.name === 'data.grf');
const tabSources = {
  'tab_a_l.bmp': 'data\\texture\\유저인터페이스\\basic_interface\\tab_a_l.bmp',
  'tab_a_m.bmp': 'data\\texture\\유저인터페이스\\basic_interface\\tab_a_m.bmp',
  'tab_a_r.bmp': 'data\\texture\\유저인터페이스\\basic_interface\\tab_a_r.bmp',
  'tab_l.bmp': 'data\\texture\\유저인터페이스\\basic_interface\\tab_l.bmp',
  'tab_m.bmp': 'data\\texture\\유저인터페이스\\basic_interface\\tab_m.bmp',
  'tab_r.bmp': 'data\\texture\\유저인터페이스\\basic_interface\\tab_r.bmp',
  'tab_que_01.bmp':
    'data\\texture\\유저인터페이스\\basic_interface\\tab_que_01.bmp',
  'tab_que_02.bmp':
    'data\\texture\\유저인터페이스\\basic_interface\\tab_que_02.bmp',
  'tab_que_03.bmp':
    'data\\texture\\유저인터페이스\\basic_interface\\tab_que_03.bmp',
};
const tabEntries = [];
for (const [name, sourcePath] of Object.entries(tabSources)) {
  const sourceFile = join(tabOutputDir, name);
  const sourceBytes = await readFile(sourceFile);
  const pngFile = join(tabOutputDir, `${basename(name, '.bmp')}.png`);
  const pngBytes = await readFile(pngFile);
  const state = name.startsWith('tab_a_')
    ? ['active']
    : /^tab_[lmr]\.bmp$/.test(name)
      ? ['inactive']
      : ['quest-tab-state-semantics-unverified'];
  tabEntries.push({
    id: `grf-${basename(name, '.bmp').replaceAll('_', '-')}`,
    category: 'tab',
    sourceType: 'official-grf-entry',
    sourceArchive: archive.name,
    archiveSha256: archive.sha256,
    sourcePath,
    sourceSha256: sha256(sourceBytes),
    sourceBytes: sourceBytes.length,
    format: 'bmp',
    ...bmpSize(sourceBytes),
    states: state,
    intendedUse: 'Dashboard tab pilot',
    clientExecutableVersion: executable.fileVersion,
    clientExecutableSha256: executable.sha256,
    modified: false,
    conversion: 'Read-only GRF extraction; BMP to PNG; magenta color key becomes transparent alpha',
    webOutput: webPath(pngFile),
    webOutputSha256: sha256(pngBytes),
    sourceVerified: true,
    clientBehaviorVerified: false,
    implementationStatus: name.startsWith('tab_que_')
      ? 'SOURCE_VERIFIED'
      : 'IMPLEMENTED',
    evidence: [
      '.agents/skills/ro-original-ui/references/pilot-assets.json',
      '.agents/skills/ro-original-ui/scripts/extract-ro-ui-assets.ps1',
      'ops/ro-stack/dashboard/styles.css',
    ],
  });
}

const statusRequests = await readJson(
  join(
    root,
    '.agents',
    'skills',
    'ro-original-ui',
    'references',
    'status-pilot-assets.json',
  ),
);
const implementedStatusAssets = new Set([
  'status-window-background',
  'status-window-sample',
  'status-arrow-up',
  'status-reset-normal',
  'status-reset-pressed',
  'status-reset-disabled',
]);
const statusEntries = [];
for (const request of statusRequests) {
  const sourceFile = join(statusOutputDir, request.outputName);
  const sourceBytes = await readFile(sourceFile);
  const pngFile = join(
    statusOutputDir,
    `${basename(request.outputName, '.bmp')}.png`,
  );
  const pngBytes = await readFile(pngFile);
  const states = request.id.endsWith('-normal')
    ? ['normal']
    : request.id.endsWith('-pressed')
      ? ['pressed']
      : request.id.endsWith('-disabled')
        ? ['disabled']
        : request.id.endsWith('-off')
          ? ['inactive']
          : request.id.endsWith('-on')
            ? ['active']
            : ['reference'];
  statusEntries.push({
    id: `grf-${request.id}`,
    category: request.id.includes('window')
      ? 'status-window'
      : request.id.includes('reset')
        ? 'status-reset'
        : 'status-control',
    sourceType: 'official-grf-entry',
    sourceArchive: archive.name,
    archiveSha256: archive.sha256,
    sourcePath: `data\\texture\\유저인터페이스\\${request.pathSuffix}`,
    sourceSha256: sha256(sourceBytes),
    sourceBytes: sourceBytes.length,
    format: 'bmp',
    ...bmpSize(sourceBytes),
    states,
    intendedUse: 'Dashboard status window pilot',
    clientExecutableVersion: executable.fileVersion,
    clientExecutableSha256: executable.sha256,
    modified: false,
    conversion:
      'Read-only GRF extraction; BMP to PNG; magenta color key becomes transparent alpha',
    webOutput: webPath(pngFile),
    webOutputSha256: sha256(pngBytes),
    sourceVerified: true,
    clientBehaviorVerified: false,
    implementationStatus: implementedStatusAssets.has(request.id)
      ? 'IMPLEMENTED'
      : 'SOURCE_VERIFIED',
    evidence: [
      '.agents/skills/ro-original-ui/references/status-pilot-assets.json',
      '.agents/skills/ro-original-ui/scripts/extract-ro-ui-assets.ps1',
      'ops/ro-stack/dashboard/ro-ui-kit.css',
    ],
  });
}

const equipmentRequests = await readJson(
  join(
    root,
    '.agents',
    'skills',
    'ro-original-ui',
    'references',
    'equipment-pilot-assets.json',
  ),
);
const implementedEquipmentAssets = new Set([
  'equipment-window-background-2',
  'equipment-rotate-left-normal',
  'equipment-rotate-left-hover',
  'equipment-rotate-left-pressed',
  'equipment-rotate-right-normal',
  'equipment-rotate-right-hover',
  'equipment-rotate-right-pressed',
]);
const equipmentEntries = [];
for (const request of equipmentRequests) {
  const sourceFile = join(equipmentOutputDir, request.outputName);
  const sourceBytes = await readFile(sourceFile);
  const pngFile = join(
    equipmentOutputDir,
    `${basename(request.outputName, '.bmp')}.png`,
  );
  const pngBytes = await readFile(pngFile);
  const states = request.id.endsWith('-normal')
    ? ['normal']
    : request.id.endsWith('-hover')
      ? ['hover']
      : request.id.endsWith('-pressed')
        ? ['pressed']
        : ['reference'];
  equipmentEntries.push({
    id: `grf-${request.id}`,
    category: request.id.includes('rotate')
      ? 'equipment-control'
      : 'equipment-window',
    sourceType: 'official-grf-entry',
    sourceArchive: archive.name,
    archiveSha256: archive.sha256,
    sourcePath: `data\\texture\\유저인터페이스\\${request.pathSuffix}`,
    sourceSha256: sha256(sourceBytes),
    sourceBytes: sourceBytes.length,
    format: 'bmp',
    ...bmpSize(sourceBytes),
    states,
    intendedUse: 'Dashboard equipment window pilot',
    clientExecutableVersion: executable.fileVersion,
    clientExecutableSha256: executable.sha256,
    modified: false,
    conversion:
      'Read-only GRF extraction; BMP to PNG; magenta color key becomes transparent alpha',
    webOutput: webPath(pngFile),
    webOutputSha256: sha256(pngBytes),
    sourceVerified: true,
    clientBehaviorVerified: false,
    implementationStatus: implementedEquipmentAssets.has(request.id)
      ? 'IMPLEMENTED'
      : 'SOURCE_VERIFIED',
    evidence: [
      '.agents/skills/ro-original-ui/references/equipment-pilot-assets.json',
      '.agents/skills/ro-original-ui/scripts/extract-ro-ui-assets.ps1',
      'ops/ro-stack/dashboard/ro-ui-kit.css',
    ],
  });
}

const loginPilotReference = join(
  root,
  '.agents',
  'skills',
  'ro-original-ui',
  'references',
  'login-pilot-assets.json',
);
const loginBackgroundReference = join(
  root,
  '.agents',
  'skills',
  'ro-original-ui',
  'references',
  'login-background-assets.json',
);
const loginRequests = [
  ...(await readJson(loginPilotReference)),
  ...(await readJson(loginBackgroundReference)),
];
const loginEntries = [];
for (const request of loginRequests) {
  const sourceFile = join(loginOutputDir, request.outputName);
  const sourceBytes = await readFile(sourceFile);
  const sourceExtension = extname(request.outputName).toLowerCase();
  const isJpeg = sourceExtension === '.jpg' || sourceExtension === '.jpeg';
  const webFile = isJpeg
    ? sourceFile
    : join(loginOutputDir, `${basename(request.outputName, '.bmp')}.png`);
  const webBytes = await readFile(webFile);
  const states = request.id.endsWith('-normal')
    ? ['normal']
    : request.id.endsWith('-pressed')
      ? ['pressed']
      : request.id.endsWith('-off')
        ? ['unchecked']
        : request.id.endsWith('-on')
          ? ['checked']
          : ['window'];
  loginEntries.push({
    id: request.id,
    category: request.id.includes('background')
      ? 'login-background'
      : request.id.includes('window')
      ? 'login-window'
      : request.id.includes('connect')
        ? 'login-button'
        : 'login-choice-control',
    sourceType: 'official-grf-entry',
    sourceArchive: archive.name,
    archiveSha256: archive.sha256,
    sourcePath: `data\\texture\\유저인터페이스\\${request.pathSuffix}`,
    sourceSha256: sha256(sourceBytes),
    sourceBytes: sourceBytes.length,
    format: isJpeg ? 'jpg' : 'bmp',
    ...(isJpeg ? jpegSize(sourceBytes) : bmpSize(sourceBytes)),
    states,
    intendedUse: 'Dashboard login window pilot',
    clientExecutableVersion: executable.fileVersion,
    clientExecutableSha256: executable.sha256,
    modified: false,
    conversion: isJpeg
      ? 'Read-only GRF extraction; original JPEG bytes preserved'
      : 'Read-only GRF extraction; BMP to PNG; magenta color key becomes transparent alpha',
    webOutput: webPath(webFile),
    webOutputSha256: sha256(webBytes),
    sourceVerified: true,
    clientBehaviorVerified: false,
    implementationStatus: 'IMPLEMENTED',
    evidence: [
      isJpeg
        ? '.agents/skills/ro-original-ui/references/login-background-assets.json'
        : '.agents/skills/ro-original-ui/references/login-pilot-assets.json',
      '.agents/skills/ro-original-ui/scripts/extract-ro-ui-assets.ps1',
      'ops/ro-stack/dashboard/ro-ui-kit.css',
    ],
  });
}

const characterSelectRequests = await readJson(
  join(
    root,
    '.agents',
    'skills',
    'ro-original-ui',
    'references',
    'character-select-pilot-assets.json',
  ),
);
const characterSelectEntries = [];
for (const request of characterSelectRequests) {
  const sourceFile = join(characterSelectOutputDir, request.outputName);
  const sourceBytes = await readFile(sourceFile);
  const pngFile = join(
    characterSelectOutputDir,
    `${basename(request.outputName, '.bmp')}.png`,
  );
  const pngBytes = await readFile(pngFile);
  characterSelectEntries.push({
    id: request.id,
    category: 'character-select',
    sourceType: 'official-grf-entry',
    sourceArchive: archive.name,
    archiveSha256: archive.sha256,
    sourcePath: `data\\texture\\유저인터페이스\\${request.pathSuffix}`,
    sourceSha256: sha256(sourceBytes),
    sourceBytes: sourceBytes.length,
    format: 'bmp',
    ...bmpSize(sourceBytes),
    states: request.id.endsWith('-box') ? ['selected'] : ['window'],
    intendedUse: 'Dashboard single-character selection pilot',
    clientExecutableVersion: executable.fileVersion,
    clientExecutableSha256: executable.sha256,
    modified: false,
    conversion:
      'Read-only GRF extraction; BMP to PNG; magenta color key becomes transparent alpha',
    webOutput: webPath(pngFile),
    webOutputSha256: sha256(pngBytes),
    sourceVerified: true,
    clientBehaviorVerified: false,
    implementationStatus: 'IMPLEMENTED',
    evidence: [
      '.agents/skills/ro-original-ui/references/character-select-pilot-assets.json',
      '.agents/skills/ro-original-ui/scripts/extract-ro-ui-assets.ps1',
      'ops/ro-stack/dashboard/ro-ui-kit.css',
    ],
  });
}

const assetIndex = {
  schemaVersion: 1,
  generatedAt,
  policy:
    '原廠還原任務中，未經來源驗證的視覺資產，視同不存在。',
  client: executable,
  sourceRoots: [
    'RagnarokOnline/skin/default',
    'data.grf:data/texture/유저인터페이스',
  ],
  counts: {
    defaultSkin: skinEntries.length,
    grfTabPilot: tabEntries.length,
    grfStatusPilot: statusEntries.length,
    grfEquipmentPilot: equipmentEntries.length,
    grfLoginPilot: loginEntries.length,
    grfCharacterSelectPilot: characterSelectEntries.length,
    total:
      skinEntries.length +
      tabEntries.length +
      statusEntries.length +
      equipmentEntries.length +
      loginEntries.length +
      characterSelectEntries.length,
  },
  assets: [
    ...skinEntries,
    ...tabEntries,
    ...statusEntries,
    ...equipmentEntries,
    ...loginEntries,
    ...characterSelectEntries,
  ].sort((a, b) => a.id.localeCompare(b.id)),
};
await writeFile(
  join(root, 'docs', 'ro-ui-asset-index.json'),
  `${JSON.stringify(assetIndex, null, 2)}\n`,
);

const soundByOutput = new Map(
  soundManifest.files.map((entry) => [basename(entry.output), entry]),
);
const soundDefinitions = [
  ['ui.button.confirm', 'ui_confirm.wav', 'IMPLEMENTED'],
  ['ui.button.cancel', 'ui_cancel.wav', 'IMPLEMENTED'],
  ['ui.tab.change', 'ui_tab.wav', 'IMPLEMENTED'],
  ['ui.window.open', 'ui_open.wav', 'IMPLEMENTED'],
  ['ui.window.close', 'ui_close.wav', 'IMPLEMENTED'],
  ['ui.item.pickup', 'item_pickup.wav', 'IMPLEMENTED'],
  ['ui.item.drop', 'item_drop.wav', 'IMPLEMENTED'],
  ['ui.item.use.potion', 'item_drink_potion.wav', 'IMPLEMENTED'],
  ['ui.feedback.success', 'success.wav', 'SOURCE_VERIFIED'],
  ['ui.feedback.failure', 'failure.wav', 'SOURCE_VERIFIED'],
  ['ui.notification.coin', 'get_coin.wav', 'IMPLEMENTED'],
  ['ui.travel.fly-wing', 'fly_wing.wav', 'IMPLEMENTED'],
  ['ui.travel.warp', 'warp.wav', 'IMPLEMENTED'],
  ['ui.travel.portal', 'portal.wav', 'IMPLEMENTED'],
  ['ui.recovery.heal', 'heal.wav', 'IMPLEMENTED'],
  ...Array.from({ length: 7 }, (_, index) => [
    `ui.equipment.variant-${String(index + 1).padStart(2, '0')}`,
    `equip_item_${String(index + 1).padStart(2, '0')}.wav`,
    'IMPLEMENTED',
  ]),
];
const sounds = soundDefinitions.map(([id, fileName, implementationStatus]) => {
  const source = soundByOutput.get(fileName);
  if (!source) throw new Error(`Sound manifest entry missing: ${fileName}`);
  return {
    id,
    category: id.split('.').slice(0, 2).join('.'),
    sourceType: 'official-grf-entry',
    sourceArchive: soundManifest.sourceArchive,
    archiveSha256: soundManifest.archiveSha256,
    sourcePath: source.source.split(':').slice(1).join(':'),
    sourceSha256: source.sha256,
    format: 'wav',
    bytes: source.bytes,
    intendedUse: id,
    clientExecutableVersion: executable.fileVersion,
    clientExecutableSha256: executable.sha256,
    modified: false,
    conversion: 'Read-only GRF extraction; WAV bytes unchanged',
    webOutput: source.output,
    webOutputSha256: source.sha256,
    assetVerified: true,
    clientBehaviorVerified: false,
    semanticMappingStatus: 'PROJECT_MAPPING_REQUIRES_CLIENT_BEHAVIOR_CHECK',
    implementationStatus,
    evidence: [
      'public/ro/client/sfx/official/combat-manifest.json',
      'docs/RO_OFFICIAL_COMBAT_AUDIO_MAP.md',
      'ops/ro-stack/dashboard/app.js',
    ],
  };
});
const soundIndex = {
  schemaVersion: 1,
  generatedAt,
  client: executable,
  warning:
    'WAV 來源已驗證；原廠 Client 的事件觸發時機尚未逐項實機驗證。',
  sounds,
  unresolvedSemanticEvents: [
    'ui.skill.point',
    'ui.status.point',
    'ui.inventory.open',
    'ui.whisper.notification',
    'ui.notification.generic',
    'ui.item.use.generic',
    'ui.equipment.unequip',
  ].map((id) => ({
    id,
    status: 'UNRESOLVED',
    requiredAction: '定向查核原廠 Client 行為後才可建立 semantic mapping',
  })),
};
await writeFile(
  join(root, 'docs', 'ro-ui-sound-index.json'),
  `${JSON.stringify(soundIndex, null, 2)}\n`,
);

console.log(
  JSON.stringify({
    result: 'RO_UI_INDEX_BUILD_PASS',
    assetCount: assetIndex.counts.total,
    soundCount: soundIndex.sounds.length,
    unresolvedSoundEventCount: soundIndex.unresolvedSemanticEvents.length,
  }),
);
