import {afterEach, describe, expect, it, vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';

// Native loading keeps the real public flow on Node's registerHooks mutation path.
const {createHubReturn, hubReturnPendingKey} = createRequire(import.meta.url)('../../ops/ro-stack/dashboard/world-tree-return.mjs');
const stateSource = readFileSync(new URL('../../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8');
const charId = 7, commandId = '323e4567-e89b-42d3-a456-426614174000';
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const stop of cleanup.splice(0).reverse()) stop();
  vi.unstubAllGlobals();
});

// Literal wording is sourced from reason-text.json (base:40–117, serviceEntry:759–830,
// hubReturn:851–865), not computed from the production lookup under test. G6 review:31 lists the 12 affected codes.
const reasons = [
  ['MANUAL_TRAVEL_STOP_UNCONFIRMED', '掛機尚未確認停止，請稍後再試'],
  ['invalid_payload', '操作內容有誤，請重新整理頁面後再試'],
  ['stale_revision', '角色狀態剛更新，請再按一次'],
  ['ownership_conflict', '角色目前由其他控制來源持有'],
  ['already_owned', '角色目前由其他控制來源持有'],
  ['active_client', '角色目前由其他控制來源持有'],
  ['active_openkore', '角色目前由其他控制來源持有'],
  ['agent_not_owner', '角色目前由其他控制來源持有'],
  ['SERVICE_ENTRY_ADMISSION_UNAVAILABLE', '服務入口暫時無法使用，請稍後再試'],
  ['idempotency_conflict', '這次操作已送出，請稍候'],
  ['ownership_not_found', '找不到角色的自動代理狀態，請重新整理頁面'],
  ['WORLD_MAP_DESTINATION_UNAVAILABLE', '這個地點目前無法前往'],
  ['INSUFFICIENT_ZENY', 'Zeny 不足，無法支付傳送費'],
  ['MANUAL_TRAVEL_STOPPED_ONLY', '已停止目前的行動，傳送尚未送出，請再按一次回世界樹。'],
  ['invalid_transition', '角色目前的行動無法中斷，請稍候再重試。'],
  ['SERVICE_ENTRY_DUEL_RESTRICTED', '角色正在決鬥中，無法前往服務。請先結束或離開決鬥後再重試。'],
  ['UNRECOGNIZED_TRAVEL_REASON', '服務尚未就緒，請重試核對。'],
] as const;

for (const channel of [true, false]) {
  for (const settled of ['ended', undefined]) {
    describe(`G6 reason notification: ${channel ? 'push join' : 'no push channel'}, ${settled ?? 'admission refusal'}`, () => {
      it.each(reasons)('%s uses the existing Chinese table through run → notify', async (code, text) => {
        const context = vm.createContext({setTimeout, clearTimeout});
        vm.runInContext(stateSource, context);
        const state = context.StateDelta;
        const bus = channel ? state.createCommandBus() : null;
        vi.stubGlobal('StateDelta', {...state, commands: bus});
        const saved = new Map([[hubReturnPendingKey(charId), JSON.stringify({charId, requestId: commandId})]]);
        const storage = {getItem: (key: string) => saved.get(key) ?? null,
          setItem: (key: string, value: string) => saved.set(key, String(value)), removeItem: (key: string) => saved.delete(key)};
        const calls: {path: string; method: string; body: unknown}[] = [], notes: unknown[][] = [];
        const hub = createHubReturn({storage, results: bus,
          request: async (path: string, options: {method: string; body: string}) => {
            calls.push({path, method: options?.method, body: JSON.parse(options?.body ?? 'null')});
            if (path !== '/api/world-map-teleport' || options?.method !== 'POST') throw Error(`unexpected request: ${path}`);
            throw Object.assign(Error(code), {status: 409, payload: {code, admission: 'refused', ...(settled ? {settled} : {})}});
          },
          notify: (...args: unknown[]) => notes.push(args),
        });
        cleanup.push(() => hub.detach());

        expect(await hub.run(charId)).toEqual({status: 'FAILED', reason: code});
        expect(notes, 'player notification must use the prescribed Chinese text, never the raw reason code').toEqual([[text, 'error']]);
        expect(calls).toEqual([{path: '/api/world-map-teleport', method: 'POST',
          body: {mapId: 'g8l_hub', requestId: commandId, commandId}}]);
        expect(hub.pending(charId)).toBeNull();
        expect(hub.busy).toBe(false);
      });
    });
  }
}
