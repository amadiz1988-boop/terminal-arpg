// In-memory only. The broker module is served with the pre-fix lastSuccessAt vouch restored.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';

const target = fileURLToPath(new URL('../ops/ro-stack/state-sse.mjs', import.meta.url));
const from = 'const vouched = this.relay?.healthy !== false && (pushed || now - viewer.lastSuccessAt < 3 * Math.max(this.refreshMs, this.settings.safetyNetMs));';
const to = 'const vouched = pushed || now - viewer.lastSuccessAt < 3 * Math.max(this.refreshMs, this.settings.safetyNetMs);';
const source = String(fs.readFileSync(target)).replace(from, to);
if (source.includes(from) || !source.includes(to)) throw new Error('mutation anchor drift');
const key = fileURLToPath(new URL(import.meta.url)).replaceAll('\\', '/').toLowerCase();
registerHooks({
  load(url, context, next) {
    if (url.replaceAll('\\', '/').toLowerCase() === key) return next(url, context);
    if (url.startsWith('file:') && fileURLToPath(url).replaceAll('\\', '/').toLowerCase() === target.replaceAll('\\', '/').toLowerCase()) {
      return { format: 'module', source, shortCircuit: true };
    }
    return next(url, context);
  },
});
