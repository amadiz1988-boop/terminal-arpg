import { readFile } from 'node:fs/promises';
import yaml from 'js-yaml';

const [itemImportText, npc, instance, dashboard, app, stack] =
  await Promise.all([
    readFile('ops/ro-stack/templates/terminal_item_db.yml', 'utf8'),
    readFile(
      'ops/ro-stack/templates/terminal_academy_job_change.txt',
      'utf8',
    ),
    readFile('ops/ro-stack/openkore-instance.ps1', 'utf8'),
    readFile('ops/ro-stack/dashboard.mjs', 'utf8'),
    readFile('ops/ro-stack/dashboard/app.js', 'utf8'),
    readFile('ops/ro-stack/ro-stack.ps1', 'utf8'),
  ]);

const itemImport = yaml.load(itemImportText);
if (itemImport?.Header?.Type !== 'ITEM_DB' || itemImport.Header.Version !== 3)
  throw new Error('invalid rAthena item import header');

for (const itemId of [601, 602]) {
  const item = itemImport.Body?.find((entry) => entry.Id === itemId);
  if (!item) throw new Error(`missing permanent item ${itemId}`);
  if (item.Weight !== 0 || item.Flags?.NoConsume !== true)
    throw new Error(`item ${itemId} must be weightless and reusable`);
  for (const restriction of [
    'NoDrop',
    'NoTrade',
    'NoSell',
    'NoCart',
    'NoStorage',
    'NoGuildStorage',
    'NoMail',
    'NoAuction',
  ]) {
    if (item.Trade?.[restriction] !== true)
      throw new Error(`item ${itemId} missing ${restriction}`);
  }
  if (item.Trade?.TradePartner === true)
    throw new Error(`item ${itemId} must not enable the partner-trade exemption`);
  if (!npc.includes(`countitem(${itemId}) < 1`) ||
      !npc.includes(`getitem ${itemId},1;`))
    throw new Error(`item ${itemId} login guarantee missing`);
  if (!instance.includes(`${itemId} '${itemId} 30000 0 0 # Permanent`))
    throw new Error(`item ${itemId} OpenKore keep rule missing`);
}

for (const required of [
  'OnPCLoginEvent:',
  'S_EnsureTravelWings:',
  "Remove-ConfigBlock $configPath 'buyAuto 601'",
  "Remove-ConfigBlock $configPath 'buyAuto 602'",
  "Set-ConfigValue $configPath 'route_teleport' '1'",
  "Set-ConfigValue $configPath 'route_teleport_minDistance' '75'",
  "Set-ConfigValue $configPath 'route_teleport_maxTries' '8'",
  '!permanentInventoryItemIds.has(rule.itemId)',
  "'601 1 # Permanent Fly Wing'",
  "'602 1 # Permanent Butterfly Wing'",
  '.filter((item) => ![601, 602].includes(Number(item.itemId)))',
  "templates\\terminal_item_db.yml",
  'nonConsumableTravelItemIds = new Set([601, 602])',
  'authoritativePositionChanged(beforePosition, afterPosition)',
]) {
  const sources = [npc, instance, dashboard, app, stack];
  if (!sources.some((source) => source.includes(required)))
    throw new Error(`missing permanent-wing integration: ${required}`);
}

if (/Ensure-ConfigBlock[^\n]*'buyAuto 60[12]'/.test(instance))
  throw new Error('permanent wings must not create buyAuto blocks');

console.log(
  JSON.stringify(
    {
      result: 'PERMANENT_TRAVEL_WINGS_PASS',
      items: [601, 602],
      weight: 0,
      consumed: false,
      resupplyTracked: false,
      playerRemovable: false,
      loginGuaranteed: true,
    },
    null,
    2,
  ),
);
