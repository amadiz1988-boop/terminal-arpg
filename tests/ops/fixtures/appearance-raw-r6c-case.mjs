import assert from 'node:assert/strict';
import { actorAssertions } from './appearance-raw-actor-case.mjs';

// R7 deletes the old action-prefetch task lifecycle entirely. Assert its public
// replacement rather than preserving the seven obsolete postTask/port mutants.
export async function r7NoTaskAssertions(){
  const scheduler=Object.getOwnPropertyDescriptor(globalThis,'scheduler'),channel=Object.getOwnPropertyDescriptor(globalThis,'MessageChannel');
  let tasks=0,channels=0;
  try{
    Object.defineProperty(globalThis,'scheduler',{configurable:true,value:{postTask(){tasks++;assert.fail('prepared actors never schedule action work');}}});
    Object.defineProperty(globalThis,'MessageChannel',{configurable:true,value:class{constructor(){channels++;assert.fail('prepared actors never allocate task ports');}}});
    await actorAssertions();assert.equal(tasks,0);assert.equal(channels,0);
  }finally{
    if(scheduler)Object.defineProperty(globalThis,'scheduler',scheduler);else delete globalThis.scheduler;
    if(channel)Object.defineProperty(globalThis,'MessageChannel',channel);else delete globalThis.MessageChannel;
  }
}
