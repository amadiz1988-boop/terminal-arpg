// Test-only in-memory source transform shared by the VM harness and Vite mutation host.
export function mutateOdinSource(source, file) {
  const mutant = JSON.parse(process.env.ODIN_EYE_FIX_MUTANT ?? 'null');
  if (!mutant || !String(file).replaceAll('\\', '/').endsWith(mutant.file)) return source;
  for (const [from, to] of mutant.edits) {
    const at = source.indexOf(from);
    if (at < 0 || source.indexOf(from, at + 1) >= 0) throw new Error(`MUTANT_ANCHOR ${mutant.name}: ${from}`);
    source = source.slice(0, at) + to + source.slice(at + from.length);
  }
  return source;
}
