import assert from 'node:assert/strict';
import {reproduceEolLayout} from '../ops/ro-stack/post-debt-eol-proof.mjs';

let count=0;
const test=(name,source,baseline,expected)=>{
  const actual=reproduceEolLayout(Buffer.from(source),Buffer.from(baseline));
  assert.equal(actual.output.toString(),expected);
  assert.equal(actual.normalizedEqual,true);
  assert.match(actual.layoutDigest,/^[A-F0-9]{64}$/);
  console.log(`PASS ${++count} ${name}`);
};
test('LF Git source follows CRLF baseline layout','a\nb\n','a\r\nb\r\n','a\r\nb\r\n');
test('mixed EOL layout preserves each exact terminator','a\nb\nc\n','a\r\nb\nc\r','a\r\nb\nc\r');
test('BOM and final newline preserved','\ufeffa\nb','\ufeffa\r\nb','\ufeffa\r\nb');
for(const [name,source,baseline] of [
  ['content change','a\nb\n','a\nc\n'],
  ['whitespace change','a b\n','a  b\n'],
  ['BOM change','a\n','\ufeffa\n'],
  ['final newline change','a\n','a'],
  ['line count change','a\nb\n','a\n']
]){
  assert.throws(()=>reproduceEolLayout(Buffer.from(source),Buffer.from(baseline)),/SEMANTIC_CONTENT_MISMATCH/);
  console.log(`PASS ${++count} ${name} rejected`);
}
console.log(`POST_DEBT_EOL_TEST_COUNT=${count}`);
