// Load the production pure formatter without installing/connecting mysql2.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
// This acceptance contract deliberately pins the authorized immutable product fix.
const source=execFileSync('git',['cat-file','--filters','3b51746a1201ceb56673d7e452c56527fc7815a1:ops/ro-stack/dashboard-db.mjs'],{encoding:'utf8',windowsHide:true});
console.log('FORMATTER_EXACT_SOURCE_SHA256='+createHash('sha256').update(source).digest('hex'));
const prefix=source.slice(0,source.indexOf('export function isRetryableDatabaseError'))
  .replace("import mysql from 'mysql2/promise';",'').replace('export function formatMysqlResult','function formatMysqlResult');
const format=runInNewContext(prefix+';formatMysqlResult',{Buffer});
const header=()=>({fieldCount:0,affectedRows:1,insertId:0});
const canonicalCases={accepted_1:[[header(),[[1,3,2]],header()],'1\t3\t2'],rejected:[[header(),[[0,3,2]],header()],'0\t3\t2'],normal_result:[[[1,'two',null]],'1\ttwo\tNULL'],header_first_result:[[header(),[[1]],header()],'1'],empty_result:[[header(),[],header()],''],malformed_result:[null,''],unexpected_shape:[{unexpected:true},'']};
for(const [name,[input,expected]] of Object.entries(canonicalCases))test('canonical formatter case '+name,()=>assert.equal(format(input),expected));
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
