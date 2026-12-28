import { describe, it, expect } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { discoverPlayerActions } from './lib/action-discovery.mjs';

async function discover(html: string) {
  const root = await mkdtemp(path.join(tmpdir(), 'g211-script-types-'));
  try {
    await writeFile(path.join(root, 'index.html'), html);
    return await discoverPlayerActions(root, 'index.html');
  } finally { await rm(root, { recursive: true, force: true }); }
}

const action = "fetch('/api/script-type-fixture');";

describe('G8L-211 HTML script types', () => {
  it('skips the generated import map JSON before discovering executable inline actions', async () => {
    const inventory = await discover(`<script type="importmap" data-dashboard-asset-versions>
      {"imports":{"/leaf.mjs":"/leaf.mjs?v=0123456789abcdef"}}
      </script><script>${action}</script>`);
    expect(inventory.missing).toEqual([]);
    expect(inventory.actions.map(a => a.endpoint)).toEqual(['/api/script-type-fixture']);
    expect(inventory.actions[0].file).toBe('index.html#inline1');
  });

  it.each(['type="application/json"', "type='application/ld+json'", 'TYPE=IMPORTMAP', 'type="text/template"'])
    ('never discovers executable-looking content in a data block: %s', async attributes => {
      const inventory = await discover(`<script ${attributes}>${action}</script>`);
      expect(inventory.actions).toEqual([]);
      expect(inventory.missing).toEqual([]);
    });

  it.each(['', 'type=""', 'type="text/javascript"', "type='application/javascript'", 'TYPE=MODULE', 'data-type="application/json"'])
    ('keeps executable inline JavaScript: %s', async attributes => {
      const inventory = await discover(`<script ${attributes}>${action}</script>`);
      expect(inventory.actions.map(a => a.endpoint)).toEqual(['/api/script-type-fixture']);
    });

  it('discovers event handlers with mixed quotes and HTML entities', async () => {
    const inventory = await discover(`<img onerror="fetch(&quot;/api/handler&quot;); this.src = '/fallback.png'">`);
    expect(inventory.actions.some(action => action.endpoint === '/api/handler')).toBe(true);
  });

  it('still fails closed for invalid event handlers', async () => {
    await expect(discover('<button onclick="const = ;">Go</button>'))
      .rejects.toThrow('CLIENT_PARSE_FAILED:index.html#handler0');
  });

  it('still fails closed for invalid executable JavaScript', async () => {
    await expect(discover('<script type="module">const = ;</script>'))
      .rejects.toThrow('CLIENT_PARSE_FAILED:index.html#inline0');
  });
});
