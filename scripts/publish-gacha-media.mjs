#!/usr/bin/env node
// Puts new private gacha files (never in Git) into a gacha-private-assets tree before the Web release that asks for them.
//   node scripts/publish-gacha-media.mjs --src <staged tree> --dest <gacha-private-assets tree>        dry run: says what it would add
//   ... --go                                                                                          adds the files
// It only adds: a file already there is left alone, and one there with other bytes than the record stops the whole run before anything is written.
// Every file must be in the committed record (docs/project-control/world-tree-gacha-v1-private-assets.json) with the same size and sha256.
import {createHash} from 'node:crypto';
import {copyFileSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync} from 'node:fs';
import {dirname, join, relative} from 'node:path';
import {parseArgs} from 'node:util';

const {values} = parseArgs({options: {src: {type: 'string'}, dest: {type: 'string'}, go: {type: 'boolean'}}});
try {
  if (!values.src || !values.dest) throw Error('usage: --src <staged tree> --dest <gacha-private-assets tree> [--go]');
  if (!statSync(values.dest, {throwIfNoEntry: false})?.isDirectory()) throw Error('DEST_NOT_A_FOLDER ' + values.dest);
  const record = new Map(JSON.parse(readFileSync(new URL('../docs/project-control/world-tree-gacha-v1-private-assets.json', import.meta.url), 'utf8')).files.map(row => [row.path, row]));
  const matches = (file, row) => { const bytes = readFileSync(file); return bytes.length === row.bytes && createHash('sha256').update(bytes).digest('hex') === row.sha256; };
  const staged = readdirSync(values.src, {recursive: true, withFileTypes: true}).filter(entry => entry.isFile()).map(entry => relative(values.src, join(entry.parentPath, entry.name)).replaceAll('\\', '/')).sort();
  if (!staged.length) throw Error('NOTHING_STAGED ' + values.src);
  const add = [], present = [];
  for (const path of staged) {
    const row = record.get(path);
    if (!row) throw Error('NOT_IN_RECORD ' + path);
    if (!matches(join(values.src, path), row)) throw Error('STAGED_BYTES_DIFFER ' + path);
    if (!existsSync(join(values.dest, path))) add.push(path);
    else if (matches(join(values.dest, path), row)) present.push(path);
    else throw Error('DEST_BYTES_DIFFER ' + path);
  }
  if (values.go) for (const path of add) {
    const target = join(values.dest, path), part = `${target}.${process.pid}.part`;
    mkdirSync(dirname(target), {recursive: true});
    try {
      copyFileSync(join(values.src, path), part, constants.COPYFILE_EXCL); // a cut copy never stands under the real name
      if (!matches(part, record.get(path))) throw Error('COPY_DIFFERS ' + path);
      if (existsSync(target)) throw Error('DEST_APPEARED ' + path);
      renameSync(part, target);
    } finally { rmSync(part, {force: true}); }
  }
  console.log(JSON.stringify({mode: values.go ? 'ADDED' : 'DRY_RUN', add, present}));
} catch (error) { console.error(error.message); process.exitCode = 1; }
