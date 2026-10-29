// In-memory mutations only; the behavioral suite observes the real transport input path.
import { registerHooks } from 'node:module';

const target = new URL('../ops/ro-stack/pa-notify-relay.mjs', import.meta.url).href;
export const mutations = {
  'parse-before-cap': [
    '        if (this.bufferBytes - Number(trailingCr) > MAX_LINE_BYTES) {',
    '        if (index >= 0) { try { JSON.parse(this.buffer + part); } catch {} }\n        if (this.bufferBytes - Number(trailingCr) > MAX_LINE_BYTES) {',
  ],
  'string-length': ['this.bufferBytes += Buffer.byteLength(part);', 'this.bufferBytes += part.length;'],
  'forget-discard': ['if (!this.droppingLine) {', 'if (true) {'],
  'reject-exact-cap': ['Number(trailingCr) > MAX_LINE_BYTES', 'Number(trailingCr) >= MAX_LINE_BYTES'],
  'keep-discard-on-reconnect': [
    "      this.bufferBytes = 0;\n      this.droppingLine = false;\n      this.buffer = '';",
    "      this.buffer = '';",
  ],
};

if (process.env.PA_NOTIFY_LINE_MUTANT) {
  const mutation = mutations[process.env.PA_NOTIFY_LINE_MUTANT];
  if (!mutation) throw new Error('unknown line-cap mutation');
  registerHooks({
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context);
      if (url !== target) return loaded;
      const source = String(loaded.source);
      const [from, to] = mutation;
      if (source.split(from).length !== 2) throw new Error('line-cap mutation anchor drift');
      return { ...loaded, source: source.replace(from, to) };
    },
  });
}
