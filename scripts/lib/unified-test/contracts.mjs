// The schema interpreter intentionally accepts a small, explicit JSON Schema subset.
// Unsupported keywords fail closed. It is not advertised as a full Ajv replacement.
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';

export const VERSION = '1.0.0';
export const SPEC_SCHEMA = 'ghost-island.test-spec.v1';
export const REPORT_SCHEMA = 'ghost-island.test-report.v1';
export const LAYERS = ['L0','L1','L2','L3','L4','L5','L6','L7','L8'];
export const RESULTS = ['PASS','FAIL','EXPECTED_REJECT','NOT_RUN','BLOCKED','BASELINE_FAIL','FLAKY'];
export const hash = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
export class Blocked extends Error { constructor(code) { super(code); this.name = 'Blocked'; } }
const forbidden = new Set(['__proto__','prototype','constructor']);
const keywords = new Set(['$schema','$id','title','description','type','enum','const','required','properties','additionalProperties','items','minItems','maxItems','minimum','maximum','minLength','maxLength','pattern','anyOf']);

export function validateSchema(value, schema, path = '$') {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) throw new Error('INVALID_SCHEMA');
  for (const key of Object.keys(schema)) if (!keywords.has(key)) throw new Error('UNSUPPORTED_SCHEMA_KEYWORD:' + key);
  const errors = [];
  const fail = reason => errors.push(path + ':' + reason);
  if (schema.anyOf && !schema.anyOf.some(s => validateSchema(value, s, path).length === 0)) fail('anyOf');
  if ('const' in schema && !isDeepStrictEqual(value, schema.const)) fail('const');
  if (schema.enum && !schema.enum.some(v => isDeepStrictEqual(v, value))) fail('enum');
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const matches = type => ({null: value === null, array: Array.isArray(value), object: value !== null && typeof value === 'object' && !Array.isArray(value), integer: Number.isSafeInteger(value), number: typeof value === 'number' && Number.isFinite(value), string: typeof value === 'string', boolean: typeof value === 'boolean'}[type] ?? false);
    if (!types.some(matches)) { fail('type'); return errors; }
  }
  if (typeof value === 'number') {
    if (schema.minimum != null && value < schema.minimum) fail('minimum');
    if (schema.maximum != null && value > schema.maximum) fail('maximum');
  }
  if (typeof value === 'string') {
    if (schema.minLength != null && value.length < schema.minLength) fail('minLength');
    if (schema.maxLength != null && value.length > schema.maxLength) fail('maxLength');
    if (schema.pattern && !(new RegExp(schema.pattern)).test(value)) fail('pattern');
  }
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) fail('minItems');
    if (schema.maxItems != null && value.length > schema.maxItems) fail('maxItems');
    if (schema.items) value.forEach((v,i) => errors.push(...validateSchema(v,schema.items,path+'.'+i)));
  } else if (value && typeof value === 'object') {
    for (const key of schema.required ?? []) if (!Object.hasOwn(value,key)) fail('required:'+key);
    for (const [key,v] of Object.entries(value)) {
      if (forbidden.has(key)) fail('unsafe-key');
      if (Object.hasOwn(schema.properties ?? {},key)) errors.push(...validateSchema(v,schema.properties[key],path+'.'+key));
      else if (schema.additionalProperties === false) fail('unknown:'+key);
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') errors.push(...validateSchema(v,schema.additionalProperties,path+'.'+key));
    }
  }
  return errors;
}

export function at(value, path) {
  if (path === '' || path === '$') return value;
  for (const key of String(path).replace(/^\$\./,'').split('.')) {
    if (forbidden.has(key)) throw new Error('UNSAFE_REFERENCE');
    if (value == null || !Object.hasOwn(Object(value),key)) return undefined;
    value = value[key];
  }
  return value;
}
export function resolveRefs(value, context) {
  if (Array.isArray(value)) return value.map(v => resolveRefs(v,context));
  if (value && typeof value === 'object') {
    if (Object.keys(value).length === 1 && Object.hasOwn(value,'$ref')) {
      const found = at(context,value.$ref);
      if (found === undefined) throw new Blocked('REFERENCE_MISSING:'+value.$ref);
      return structuredClone(found);
    }
    return Object.fromEntries(Object.entries(value).map(([k,v]) => {
      if (forbidden.has(k)) throw new Error('UNSAFE_KEY');
      return [k,resolveRefs(v,context)];
    }));
  }
  return value;
}
export function assertRule(rule, context) {
  const actual = resolveRefs(rule.actual,context), expected = resolveRefs(rule.expected,context);
  let ok = false;
  switch (rule.op) {
    case 'exists': ok = actual !== undefined && actual !== null; break;
    case 'eq': ok = actual !== undefined && isDeepStrictEqual(actual,expected); break;
    case 'ne': ok = actual !== undefined && expected !== undefined && !isDeepStrictEqual(actual,expected); break;
    case 'gt': case 'gte': case 'lt': case 'lte':
      if (typeof actual !== 'number' || typeof expected !== 'number' || !Number.isFinite(actual) || !Number.isFinite(expected)) break;
      ok = {gt:actual>expected,gte:actual>=expected,lt:actual<expected,lte:actual<=expected}[rule.op]; break;
    case 'contains': ok = typeof actual === 'string' ? actual.includes(String(expected)) : Array.isArray(actual) && actual.some(v => isDeepStrictEqual(v,expected)); break;
    case 'delta': { const before = resolveRefs(rule.before,context); ok = [actual,before,expected].every(v=>typeof v==='number'&&Number.isFinite(v)) && actual-before===expected; break; }
    case 'schema': ok = validateSchema(actual,expected).length === 0; break;
    default: throw new Error('UNKNOWN_ASSERTION:'+rule.op);
  }
  return {id:rule.id,ok,op:rule.op,actual,expected};
}

export function redact(value, depth = 0) {
  if (depth > 24) return '[DEPTH_LIMIT]';
  if (typeof value === 'string') return value.replace(/(Bearer\s+)[^\s"<>]+/gi,'$1[REDACTED]').replace(/((?:password|token|secret|cookie|authorization|credential|api[-_]?key)[=:]\s*)[^\s&,;"<>]+/gi,'$1[REDACTED]').slice(0,16000);
  if (Array.isArray(value)) return value.slice(0,5000).map(v=>redact(v,depth+1));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,/(password|token|secret|cookie|authorization|credential|api[-_]?key)/i.test(k)?'[REDACTED]':redact(v,depth+1)]));
  return value;
}
export function percentiles(samples) {
  const sorted = samples.filter(Number.isFinite).sort((a,b)=>a-b);
  const p = n => sorted.length ? sorted[Math.max(0,Math.ceil(sorted.length*n)-1)] : null;
  return {count:sorted.length,P50:p(.5),P95:p(.95),P99:p(.99)};
}
