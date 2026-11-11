// G8L-211 P1 mutation hook: ODIN_P1_MUTANT=[file, from, to] replaces the one occurrence of `from` in the ES module whose path ends in /file
// as it loads (product files on disk are never touched). An anchor that is missing or not unique is a tool error, never a kill.
import { registerHooks } from 'node:module';

const spec = process.env.ODIN_P1_MUTANT ? JSON.parse(process.env.ODIN_P1_MUTANT) : null;
if (spec) {
  const [file, from, to] = spec;
  registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (!String(url).replaceAll('\\', '/').endsWith(`/${file}`) || !result.source) return result;
      const source = String(result.source);
      if (source.split(from).length !== 2) { process.stderr.write(`MUTATION_TOOL_ERROR anchor not unique in ${file}: ${from}\n`); process.exit(3); }
      process.stderr.write('MUTATION_APPLIED\n');
      return { ...result, source: source.replace(from, () => to) };
    },
  });
}
