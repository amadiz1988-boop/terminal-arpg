import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { defaultCanonicalConfig } from '../../ops/ro-stack/dashboard/config-schema.mjs';
import { loadCanonicalConfig, saveCanonicalConfig } from '../../ops/ro-stack/dashboard/config-storage.mjs';

it('狩獵設定顯示全服拾取政策，不提供拾取開關', async () => {
  class Element extends EventTarget {
    dataset = {};
    innerHTML = '';
    querySelectorAll() { return []; }
    remove() {}
  }
  const window = new EventTarget() as EventTarget & {
    GhostIslandHuntSettings: { mount: (root: Element, options: unknown) => Promise<void> };
  };
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', { createElement: () => new Element(), body: { append() {} } });
  vi.stubGlobal('CommandTracking', { readClassicAsset: async () => ({ jobs: {} }) });
  const scope = new AbortController();
  try {
    await import('../../ops/ro-stack/dashboard/hunt-settings.js');
    const root = new Element();
    await window.GhostIslandHuntSettings.mount(root, { scope: { signal: scope.signal }, getContext: () => ({ characterId: 7 }),
      adapter: { getConfig: async () => ({ config: defaultCanonicalConfig(), execution: {
        editable: true, capabilities: { 'supply.weightTriggerPercent': 'SUPPORTED', 'combat.huntSafety': 'SUPPORTED' },
      } }) } });
    expect(root.innerHTML).toContain('戰利品由全伺服器自動拾取，不需設定。');
    expect(root.innerHTML).not.toMatch(/lootEnabled|撿東西|<(?:input|button|select)\b[^>]*\bloot/i);
  } finally {
    scope.abort();
    vi.unstubAllGlobals();
  }
});

it.each([true, false])('舊存檔 lootEnabled=%s 可讀寫，且不再傳遞舊欄位', async lootEnabled => {
  const instancesRoot = await mkdtemp(join(tmpdir(), 'ghost-island-config-loot-'));
  try {
    const options = { instancesRoot, accountId: 7, characterId: 70 };
    const initial = await saveCanonicalConfig({ ...options, config: defaultCanonicalConfig(), expectedRevision: 0 });
    const oldConfig = { ...initial.config, lootEnabled };
    const oldText = JSON.stringify(oldConfig);
    await writeFile(initial.path, oldText);
    const loaded = await loadCanonicalConfig(options);
    expect(loaded.config).toEqual(initial.config);
    expect(await readFile(initial.path, 'utf8')).toBe(oldText);
    const saved = await saveCanonicalConfig({ ...options, config: oldConfig, expectedRevision: 1 });
    expect(saved.config).toEqual({ ...initial.config, revision: 2 });
    expect(JSON.parse(await readFile(initial.path, 'utf8'))).toEqual(saved.config);
  } finally {
    await rm(instancesRoot, { recursive: true, force: true });
  }
});
