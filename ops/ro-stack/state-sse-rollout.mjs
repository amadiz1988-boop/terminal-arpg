// G8L-211: rollout switches for the state SSE stream (moved out of state-sse.mjs unchanged; state-sse.mjs re-exports it).
import { readFile } from 'node:fs/promises';
import { shipsSetting } from './dashboard/odin-ship-on.mjs';
import { normalizeOrders } from './dashboard/odin-weather-orders.mjs';

// G8L-211 PK-W5: read once (rAthena battle_config_read at boot); a change takes effect on reload() — POST /api/internal/config-reload
// (loopback) — like rAthena @reloadbattleconf. No TTL reread, no timer.
export class StateSseRollout {
  constructor({ configPath } = {}) {
    this.configPath = configPath;
    this.cached = null;
  }

  reload() {
    this.cached = null;
    return this.settings();
  }

  async enabled() {
    return (await this.settings()).enabled;
  }

  // Either switch disables the stream. There is no fingerprint transport.
  async settings() {
    if (this.cached) return this.cached.value;
    let value = { enabled: true, delta: true, safetyNetMs: 5_000 };
    try {
      const file = JSON.parse(await readFile(this.configPath, 'utf8'));
      const delta = file.delta !== false, weatherOrders = normalizeOrders(file.weatherOrders, { now: Date.now() }); // 點播單（scripts/weather-order.mjs 寫的）；過期的在這裡就清掉
      value = {
        enabled: file.enabled !== false, delta, ...(file.commandSource !== undefined ? { commandSource: file.commandSource } : {}),
        safetyNetMs: Math.min(10_000, Math.max(5_000, Number(file.safetyNetMs) || 5_000)),
        ...(file.odinEyeMaintenance === true ? { odinEyeMaintenance: true } : {}), // 12/15: server-wide 奧丁之眼維護 switch ({"odinEyeMaintenance": true}); heartbeats carry it to every page
        ...(file.weatherArt === true ? { weatherArt: true } : {}), // 12/29: 全服氣象事件總開關（{"weatherArt": true}，改完打一次 config-reload）；開哪幾種看 dashboard/odin-weather-spots.mjs KINDS
        ...(file.weatherForce === true ? { weatherForce: true } : {}), // 12/29: 天氣會推人（要和 weatherArt 一起開）；關掉＋config-reload＝正在推的立刻收掉
        ...(weatherOrders.length ? { weatherOrders } : {}),
        ...shipsSetting(file.ships), // 12/29: 飛空艇營運（{"ships": true}＋config-reload；"try"＝只給網址帶 ?ships=1 的試搭）；關掉＝停止登船，甲板上的人下次停妥時下船
      };
    } catch (error) {
      if (error.code !== 'ENOENT') value = { enabled: false, delta: false, safetyNetMs: 5_000 };
    }
    this.cached = { value };
    return value;
  }
}
