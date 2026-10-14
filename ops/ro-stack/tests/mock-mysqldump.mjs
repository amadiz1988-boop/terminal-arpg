// Test client only. No database library, socket, or real credential source.
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';

const args = process.argv.slice(2);
const value = (prefix) => args.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
const optionFile = value('--defaults-file=');
const resultFile = value('--result-file=');
const options = fs.readFileSync(optionFile, 'utf8');
const quoted = options.match(/^password="((?:\\.|[^"\\])*)"$/m)?.[1];
const password = quoted?.replace(/\\([\\"rnt])/g, (_, char) => ({r:'\r',n:'\n',t:'\t'}[char] ?? char));
if (!password || !resultFile) process.exit(4);

// Inspect the actual ACL before the wrapper removes the temporary file.
const command = `$a=Get-Acl -LiteralPath '${optionFile.replaceAll("'", "''")}'; ` +
  `$s=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value; ` +
  `@{sid=$s;rules=@($a.Access|ForEach-Object{@{sid=$_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value;type=[string]$_.AccessControlType}})}|ConvertTo-Json -Depth 4 -Compress`;
const acl = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {encoding:'utf8',windowsHide:true});
if (acl.status !== 0) process.exit(5);
fs.appendFileSync(process.env.RO_BACKUP_MOCK_LOG, JSON.stringify({args,optionFile,
  acl:JSON.parse(acl.stdout),
  credentialsAbsent:!['MYSQL_PWD','RO_DB_PASSWORD','RO_BACKUP_MOCK_PASSWORD'].some((key)=>process.env[key]),
  quotedRoundTrip:options.includes(`password="${password.replaceAll('\\','\\\\').replaceAll('"','\\"').replaceAll('\r','\\r').replaceAll('\n','\\n').replaceAll('\t','\\t')}"`),
})+'\n');

const table = args.at(-1);
const mode = process.env.RO_BACKUP_MOCK_MODE;
// Deliberate secret-bearing diagnostics must never leave the wrapper.
process.stdout.write(`mock stdout ${password}\n`);
process.stderr.write(`mock stderr ${password}\n`);
if (mode === 'fail' || (mode === 'fail-second' && table === 'inventory')) {
  fs.writeFileSync(resultFile, `incomplete ${password}`);
  process.exit(7);
}
if (mode !== 'missing') {
  const sql = mode === 'leak' ? password : mode === 'leak-boundary' ? 'x'.repeat(65530)+password :
    mode === 'empty' ? '' : `CREATE TABLE \`${table}\` (id int) ENGINE=MyISAM;\nINSERT INTO \`${table}\` VALUES (1);\n`;
  fs.writeFileSync(resultFile, sql);
}
