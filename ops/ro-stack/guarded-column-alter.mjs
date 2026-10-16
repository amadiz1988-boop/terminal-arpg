// G8L-230: startup column MODIFY/ALTER only when information_schema says the
// live definition differs from the target, so a boot never rewrites an
// already-correct table. Pure helpers; dashboard.mjs supplies the sql() runner.

const norm = (value) => String(value ?? '').trim().replace(/\s+/g, ' ');

// MariaDB reports COLUMN_DEFAULT as NULL, 500, or '500' (quoted) by version.
export function normalizeColumnDefault(value) {
  const text = String(value ?? '').trim();
  if (text === '' || text.toUpperCase() === 'NULL') return null;
  const quoted = /^'(.*)'$/s.exec(text);
  return quoted ? quoted[1].replace(/''/g, "'") : text;
}

// ENUM('LOGIN', 'LINK') and ENUM('LOGIN','LINK') compare equal; type case is ignored.
// MariaDB 10.x reports smallint(5) unsigned, 11.x reports smallint unsigned.
export function normalizeColumnType(value) {
  return norm(value).replace(/\b(tinyint|smallint|mediumint|int|bigint)\((?!1\))\d+\)/gi, '$1').replace(/\s*,\s*/g, ',').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').toLowerCase();
}

export function columnMatches(live, target) {
  if (!live) return false;
  return normalizeColumnType(live.columnType) === normalizeColumnType(target.columnType)
    && norm(live.isNullable).toUpperCase() === (target.nullable ? 'YES' : 'NO')
    && normalizeColumnDefault(live.columnDefault) === normalizeColumnDefault(target.columnDefault);
}

// One row from `SELECT COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT ...` (tab separated).
export function parseColumnRow(text) {
  const out = String(text ?? '').trim();
  if (!out) return null;
  const [columnType, isNullable, columnDefault] = out.split('\t');
  return { columnType, isNullable, columnDefault: columnDefault ?? 'NULL' };
}

export function columnLookupSql(table, column) {
  return `SELECT COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='${table}' AND COLUMN_NAME='${column}' LIMIT 1;`;
}

export function guardedModifySql(table, column, definition) {
  return `ALTER TABLE ${table} WAIT 5 MODIFY COLUMN ${column} ${definition};`;
}

export async function columnIsCurrent(sql, table, column, target) {
  return columnMatches(parseColumnRow(await sql(columnLookupSql(table, column))), target);
}

// target: {columnType, nullable, columnDefault, definition}. Returns true when ALTER ran.
export async function ensureColumnDefinition(sql, table, column, target) {
  if (await columnIsCurrent(sql, table, column, target)) return false;
  await sql(guardedModifySql(table, column, target.definition));
  return true;
}

export const GUARDED_COLUMNS = {
  oauthIntent: {
    table: 'web_oauth_state', column: 'intent',
    columnType: "enum('LOGIN','LINK','REAUTH')", nullable: false, columnDefault: null,
    definition: "ENUM('LOGIN','LINK','REAUTH') NOT NULL",
  },
  damageFloatScale: {
    table: 'web_preferences', column: 'damage_float_scale',
    columnType: 'smallint(5) unsigned', nullable: false, columnDefault: '500',
    definition: 'SMALLINT UNSIGNED NOT NULL DEFAULT 500',
  },
  petCompanionSize: {
    table: 'web_preferences', column: 'pet_companion_size',
    columnType: 'smallint(5) unsigned', nullable: false, columnDefault: '72',
    definition: 'SMALLINT UNSIGNED NOT NULL DEFAULT 72',
  },
  musicVolume: {
    table: 'web_preferences', column: 'music_volume',
    columnType: 'tinyint(3) unsigned', nullable: false, columnDefault: '40',
    definition: 'TINYINT UNSIGNED NOT NULL DEFAULT 40',
  },
  soundVolume: {
    table: 'web_preferences', column: 'sound_volume',
    columnType: 'tinyint(3) unsigned', nullable: false, columnDefault: '70',
    definition: 'TINYINT UNSIGNED NOT NULL DEFAULT 70',
  },
};

export const ensureGuardedColumn = (sql, key) => {
  const spec = GUARDED_COLUMNS[key];
  return ensureColumnDefinition(sql, spec.table, spec.column, spec);
};

export const columnIsCurrentByKey = (sql, key) => {
  const spec = GUARDED_COLUMNS[key];
  return columnIsCurrent(sql, spec.table, spec.column, spec);
};
