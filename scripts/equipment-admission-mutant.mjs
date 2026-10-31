// In-memory mutations for test-g211-equipment-admission.mjs; nothing is written to the product tree.
// Modules are mutated at load (registerHooks); dashboard.mjs is only read as text by the suite (it boots on import),
// so its text is mutated at the readFileSync boundary.
import fs from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';

const SAT = 'if (databasePool.saturated())\n            return json(response, DB_QUEUE_FULL_REPLY.status, DB_QUEUE_FULL_REPLY.body, DB_QUEUE_FULL_REPLY.headers);\n          equipment = await queryEquipment(account.characterId);';
const NON_ENTRY_REPLY = 'return json(response, 200, { account: accountView, supportSession, equipment });';
export const mutations = {
  // spec-required three
  'admission-after-cold-read': ['dashboard.mjs', SAT,
    'equipment = await queryEquipment(account.characterId);\n          if (databasePool.saturated())\n            return json(response, DB_QUEUE_FULL_REPLY.status, DB_QUEUE_FULL_REPLY.body, DB_QUEUE_FULL_REPLY.headers);'],
  'non-essential-fields-back': ['dashboard.mjs', NON_ENTRY_REPLY,
    'return json(response, 200, { account: accountView, supportSession, equipment, discord: await discordAccountAuth.view(account), google: await googleAccountAuth.view(account), combatSse: await combatSseStateForAccount(account, null) });'],
  'entry-field-missing': ['dashboard.mjs', '        discord,\n        google,\n      });', '        discord,\n      });'],
  // same-rule neighbours
  'entry-gets-equipment': ['dashboard.mjs', '        combatSse: null,\n', '        combatSse: null,\n        equipment: [],\n'],
  'session-without-character-reads': ['dashboard.mjs', 'if (account?.characterId) {\n          if (databasePool', 'if (account) {\n          if (databasePool'],
  'request-names-the-character': ['dashboard.mjs', 'equipment = await queryEquipment(account.characterId);', "equipment = await queryEquipment(url.searchParams.get('char_id') ?? account.characterId);"],
  'refusal-wrong-shape': ['dashboard.mjs', 'return json(response, DB_QUEUE_FULL_REPLY.status, DB_QUEUE_FULL_REPLY.body, DB_QUEUE_FULL_REPLY.headers);', "return json(response, 500, { error: 'busy' });"],
  'equipment-not-a-connection-attempt': ['dashboard-query-monitor.mjs', "['entry', 'equipment'].includes", "['entry'].includes"],
  'saturation-off-by-one': ['dashboard-db.mjs', 'inFlight >= capacity', 'inFlight > capacity'],
  'saturation-ignores-queue': ['dashboard-db.mjs', 'connectionLimit + boundedQueueLimit', 'connectionLimit'],
  'in-flight-never-released': ['dashboard-db.mjs', '.finally(() => { inFlight -= 1; })', ''],
};

const name = process.env.EQUIPMENT_ADMISSION_MUTANT;
if (name) {
  const mutation = mutations[name];
  if (!mutation) throw new Error('unknown equipment-admission mutation');
  const [file, from, to] = mutation;
  const apply = (text) => {
    const source = String(text).replace(/\r\n/g, '\n');
    if (source.split(from).length !== 2) throw new Error('mutation anchor drift');
    return source.replace(from, to);
  };
  const suffix = '/ops/ro-stack/' + file;
  const read = fs.readFileSync;
  fs.readFileSync = function (path, ...rest) {
    const value = read.call(this, path, ...rest);
    return String(path?.href ?? path).replaceAll('\\', '/').endsWith(suffix) && typeof value === 'string' ? apply(value) : value;
  };
  syncBuiltinESMExports();
  registerHooks({
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context);
      return url.endsWith(suffix) && file !== 'dashboard.mjs' ? { ...loaded, source: apply(loaded.source) } : loaded;
    },
  });
}
