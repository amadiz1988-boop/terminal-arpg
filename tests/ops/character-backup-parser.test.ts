import { it, expect } from 'vitest';
import { checkSchemaSources } from '../../scripts/check-character-backup-catalog.mjs';

// MySQL/MariaDB without ANSI_QUOTES allow apostrophes inside double-quoted
// COMMENT strings. The second CREATE must not disappear behind quote masking.
it('source guard does not lose a table between apostrophes in SQL COMMENT strings', () => {
  for (const source of [
    { file: 'quotes.sql', text: `CREATE TABLE char (char_id INT) COMMENT "it's";
CREATE TABLE future_masked (id INT) COMMENT "don't";` },
    { file: 'quotes.mjs', text: 'const ddl = `CREATE TABLE char (char_id INT) COMMENT "it\'s"; CREATE TABLE future_masked (id INT) COMMENT "don\'t";`;' },
  ]) {
    const report = checkSchemaSources([source]);
    expect(report.issues.length, source.file).toBeGreaterThan(0);
    expect(report.unknownScope, source.file).toContain('future_masked');
  }
});
