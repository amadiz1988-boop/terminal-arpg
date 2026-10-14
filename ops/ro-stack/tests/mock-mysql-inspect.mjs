// Test client only. No database library or socket; answers the inspect statements from the SQL text.
import fs from 'node:fs';

const args = process.argv.slice(2);
const optionFile = args.find((arg) => arg.startsWith('--defaults-file=')).slice('--defaults-file='.length);
const options = fs.readFileSync(optionFile, 'utf8');
const quoted = options.match(/^password="((?:\\.|[^"\\])*)"$/m)?.[1];
const password = quoted?.replace(/\\([\\"rnt])/g, (_, char) => ({r:'\r',n:'\n',t:'\t'}[char] ?? char));
const sql = fs.readFileSync(0, 'utf8');
fs.appendFileSync(process.env.RO_BACKUP_MOCK_LOG, JSON.stringify({args, sql,
  credentialsAbsent:!['MYSQL_PWD','RO_DB_PASSWORD','RO_BACKUP_MOCK_PASSWORD'].some((key)=>process.env[key]),
  optionFileExists:fs.existsSync(optionFile)})+'\n');

const mode = process.env.RO_BACKUP_MOCK_MODE;
if (mode === 'hang') setInterval(() => {}, 1000);
else if (mode === 'fail') { process.stderr.write(`ERROR 1045 access denied\n`); process.exit(1); }
else if (mode === 'leak') process.stdout.write(`T\tchar\tMyISAM\tBASE TABLE\nC\tchar\t1\tx${password}\tint\tNO\tNULL\t\n`);
else if (mode === 'leak-stderr') { process.stderr.write(`ERROR using password ${password}
`); process.exit(1); }
else if (mode === 'garbage') process.stdout.write('hello\n');
else {
  // Names starting with "missing" do not exist; everything else is a two-column MyISAM table.
  const list = sql.match(/table_name IN \(([^)]*)\)/)?.[1];
  const names = list ? [...list.matchAll(/'([A-Za-z0-9_]+)'/g)].map((m) => m[1]).filter((n) => !n.startsWith('missing')) : [];
  const out = [];
  if (list) {
    for (const n of names) out.push(`T\t${n}\tMyISAM\tBASE TABLE`);
    for (const n of names) {
      out.push(`C\t${n}\t1\tid\tint(11)\tNO\tNULL\tPRI`);
      out.push(`C\t${n}\t2\tname\tvarchar(40)\tYES\tNULL\t`);
    }
  }
  for (const m of sql.matchAll(/SELECT 'N', '([A-Za-z0-9_]+)', COUNT\(\*\)/g)) out.push(`N\t${m[1]}\t${m[1].length * 7}`);
  process.stdout.write(out.join('\n') + (out.length ? '\n' : ''));
}
