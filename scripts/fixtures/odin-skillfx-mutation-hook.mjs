// In-memory mutation for test-g211-odin-skillfx-wiring.mjs. The tree is never touched.
import { registerHooks } from 'node:module';

const [file, anchor, replacement] = JSON.parse(process.env.ODIN_SKILLFX_MUTANT);
registerHooks({ load(url, context, nextLoad) {
  const result = nextLoad(url, context);
  if (!String(url).replaceAll('\\', '/').endsWith('/' + file) || !result.source) return result;
  const source = String(result.source);
  if (source.split(anchor).length !== 2) throw new Error(`MUTATION_TOOL_ERROR anchor not unique or absent: ${anchor}`);
  console.error('MUTATION_APPLIED');
  return { ...result, source: source.replace(anchor, () => replacement) };
} });
