import { mulberry32, shrinkSequence } from '../player-scenario/farm/stateful.mjs';
import { assertRule } from './contracts.mjs';

export function validateModel(model) {
  if (!Array.isArray(model.states) || !model.states.length || new Set(model.states).size !== model.states.length || !model.states.includes(model.initial)) throw new Error('MODEL_STATES_INVALID');
  if (!Array.isArray(model.edges) || !model.edges.length || model.edges.length>5000) throw new Error('MODEL_EDGES_INVALID');
  const seen = new Set();
  for (const edge of model.edges) {
    if (!edge.action || !model.states.includes(edge.from) || !model.states.includes(edge.to) || seen.has(edge.from+'|'+edge.action)) throw new Error('MODEL_EDGE_INVALID');
    if (edge.reject === true && edge.to!==edge.from) throw new Error('REJECT_EDGE_MUTATES_STATE');
    seen.add(edge.from+'|'+edge.action);
  }
}
export function generateModelSequence(model,{seed,steps}) {
  validateModel(model);
  if (!Number.isSafeInteger(seed)||!Number.isSafeInteger(steps)||steps<1||steps>10000) throw new Error('GENERATOR_BOUNDS');
  const rng=mulberry32(seed), sequence=[]; let state=model.initial;
  for (let i=0;i<steps;i++) { const edges=model.edges.filter(e=>e.from===state); if(!edges.length) break; const edge=edges[Math.floor(rng()*edges.length)]; sequence.push(edge.action); state=edge.to; }
  return {seed,sequence,modelInitial:model.initial};
}
export function modelTrace(model,sequence,observations = null) {
  validateModel(model); let state=model.initial; const trace=[];
  for (let i=0;i<sequence.length;i++) {
    const edge=model.edges.find(e=>e.from===state&&e.action===sequence[i]);
    if(!edge) return {ok:false,firstBrokenTransition:state+' -> '+sequence[i],trace};
    const observed=observations?.[i];
    const rules=(model.invariants??[]).map(rule=>assertRule(rule,{state:observed,index:i}));
    const ok=observations===null || (observed?.state===edge.to && (edge.reject!==true||observed?.result==='EXPECTED_REJECT') && rules.every(r=>r.ok));
    trace.push({from:state,action:edge.action,to:edge.to,expectedReject:edge.reject===true,observed:observed??null,ok});
    if(!ok) return {ok:false,firstBrokenTransition:state+' -> '+edge.to,trace}; state=edge.to;
  }
  return {ok:true,state,trace,coverage:{visitedEdges:new Set(trace.map(t=>t.from+'|'+t.action)).size,totalEdges:model.edges.length}};
}
export async function shrinkModel(model, sequence, fails, maxRuns=60) {
  validateModel(model);
  return shrinkSequence(sequence,fails,{maxRuns,isLegal:s=>modelTrace(model,s).ok});
}
export function matrixRows(dimensions={},profile='SMOKE',limit=1000) {
  const entries=Object.entries(dimensions);
  if(!['SMOKE','CLASS_COVERAGE','FULL_MATRIX','SOAK'].includes(profile)||!Number.isSafeInteger(limit)||limit<1||limit>10000) throw new Error('MATRIX_PROFILE_OR_BOUND_INVALID');
  for(const [,v] of entries) if(!Array.isArray(v)||!v.length) throw new Error('MATRIX_DIMENSION_EMPTY');
  if(!entries.length) return [{}];
  const size=entries.reduce((n,[,v])=>n*v.length,1);
  if(profile==='FULL_MATRIX'&&size>limit) throw new Error('MATRIX_LIMIT_EXCEEDED:'+size);
  if(profile==='FULL_MATRIX') return entries.reduce((rows,[key,values])=>rows.flatMap(r=>values.map(v=>({...r,[key]:v}))),[{}]);
  const n=profile==='SMOKE'?1:Math.max(...entries.map(([,v])=>v.length));
  if(n>limit) throw new Error('MATRIX_LIMIT_EXCEEDED:'+n);
  return Array.from({length:n},(_,i)=>Object.fromEntries(entries.map(([k,v])=>[k,v[i%v.length]])));
}
