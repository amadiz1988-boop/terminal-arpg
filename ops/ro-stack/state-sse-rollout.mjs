// G8L-211: rollout switches for the state SSE stream (moved out of state-sse.mjs unchanged; state-sse.mjs re-exports it).
import { readFile } from 'node:fs/promises';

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
      const delta = file.delta !== false;
      value = {
        enabled: file.enabled !== false, delta, ...(file.commandSource !== undefined ? { commandSource: file.commandSource } : {}),
        safetyNetMs: Math.min(10_000, Math.max(5_000, Number(file.safetyNetMs) || 5_000)),
        ...(file.wakeReread === false ? { wakeReread: false } : {}), // J-D3 S5: {"wakeReread": false} stops the Web live loader (default true = today)
        ...(file.odinEyeMaintenance === true ? { odinEyeMaintenance: true } : {}), // 12/15: server-wide 奧丁之眼維護 switch ({"odinEyeMaintenance": true}); heartbeats carry it to every page
      };
    } catch (error) {
      if (error.code !== 'ENOENT') value = { enabled: false, delta: false, safetyNetMs: 5_000 };
    }
    this.cached = { value };
    return value;
  }
}
