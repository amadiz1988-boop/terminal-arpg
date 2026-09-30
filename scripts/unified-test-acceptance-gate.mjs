#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyAcceptanceReceipt } from './lib/unified-test/receipt.mjs';
const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const args={};
for(let i=2;i<process.argv.length;i+=2){const key=process.argv[i];if(!['--receipt','--requirements'].includes(key)||!process.argv[i+1]||args[key])throw new Error('ACCEPTANCE_ARGUMENT_INVALID');args[key]=process.argv[i+1];}
try {
  if(!args['--receipt']||!args['--requirements'])throw new Error('RECEIPT_AND_INDEPENDENT_REQUIREMENTS_REQUIRED');
  const requirements=JSON.parse(await readFile(resolve(args['--requirements']),'utf8'));
  const result=await verifyAcceptanceReceipt(resolve(args['--receipt']),{root,requirements});
  console.log(JSON.stringify(result,null,2));
}catch(error){console.log(JSON.stringify({RESULT:'BLOCKED',reason:error.message,DEPLOYMENT_AUTHORITY:false}));process.exitCode=1;}
