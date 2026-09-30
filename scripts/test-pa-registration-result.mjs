// Load the production pure formatter without installing/connecting mysql2.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
const source=await readFile(new URL('../ops/ro-stack/dashboard-db.mjs',import.meta.url),'utf8');
const prefix=source.slice(0,source.indexOf('export function isRetryableDatabaseError'))
  .replace("import mysql from 'mysql2/promise';",'').replace('export function formatMysqlResult','function formatMysqlResult');
const format=runInNewContext(prefix+';formatMysqlResult',{Buffer});
const header=()=>({fieldCount:0,affectedRows:1,insertId:0});
test('registration gate headers before SELECT retain tab-separated acceptance',()=>{
  const output=format([header(),header(),header(),[['1','3','2']],header()]);
  assert.equal(output,'1\t3\t2');assert.equal(Number(output.split('\t')[0]),1);
});
test('empty leading result does not hide a later SELECT',()=>assert.equal(format([[],[['1','3','2']],header()]),'1\t3\t2'));
test('single SELECT, null, buffer and multiple SELECT results remain unchanged',()=>{
  assert.equal(format([[1,'two',null,Buffer.from('three')]]),'1\ttwo\tNULL\tthree');
  assert.equal(format([[[1]],[['two']]]),'1\ntwo');
});
test('write-only and empty query results have no data rows',()=>{
  for(const value of [header(),[],[header(),header()],[[],header()]])assert.equal(format(value),'');
});
