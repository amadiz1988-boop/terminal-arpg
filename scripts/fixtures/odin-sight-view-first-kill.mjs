// Test reporter for test-odin-sight-view-mutations.mjs: a mutant is caught at its first failing test, so the run ends there (first kill; the table ran 697 s whole, over the 600 s budget).
// The verdict is unchanged: exit 1 is caught; the failure's own text is printed first, so a tool error (MUTATION_TOOL_ERROR, SyntaxError) still reads as one.
const text = error => [error, error?.cause].filter(Boolean).map(e => String(e?.stack ?? e)).join('\n');
export default async function* firstKill(source) {
  for await (const event of source) {
    if (event.type !== 'test:fail' || event.data.todo || event.data.skip) continue;
    const line = `FIRST_KILL ${event.data.name}\n${text(event.data.details?.error)}\n`;
    process.stderr.write(line, () => process.exit(1));
    yield '';
    return;
  }
}
