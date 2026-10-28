import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import * as http from '../../ops/ro-stack/dashboard/http-read.mjs';
import * as commandPost from '../../ops/ro-stack/dashboard/command-post.mjs';
import * as voiceRecording from '../../ops/ro-stack/dashboard/voice-recording.mjs';
const tracking = readFileSync(new URL('../../ops/ro-stack/dashboard/command-tracking.js', import.meta.url), 'utf8');

// Execute the real classic account lifecycle and HTTP modules in source-slice
// fixtures. Only browser imports and missing browser platform inputs are wired.
export function runClassicAppInContext(source, context, appSource, options) {
  if (!vm.isContext(context)) vm.createContext(context);
  const defaults = {AbortController, Headers, URL, setTimeout, clearTimeout,
    stateStreamSession: null, audioSaveTimer: null, petSettingsSaveTimer: null,
    characterCreatePending: false, characterReleasePending: false};
  for (const [key, value] of Object.entries(defaults))
    if (!(key in context)) context[key] = value;
  vm.runInContext(tracking, context);
  context.classicFixtureHttp = http;
  context.classicFixtureCommandPost = commandPost;
  context.classicFixtureVoiceRecording ??= voiceRecording;
  if (/\b(?:captureClassicAccountScope|beginClassicAuthIntent|classicAuthLifetime|classicAuthEpoch)\b/.test(source) &&
      !source.includes('function captureClassicAccountScope(') &&
      vm.runInContext('typeof captureClassicAccountScope', context) === 'undefined') {
    const start = appSource.indexOf('let classicAuthEpoch');
    const end = appSource.indexOf('\nconst api = async', start);
    if (start < 0 || end <= start) throw new Error('Classic account lifecycle source missing');
    vm.runInContext(appSource.slice(start, end), context);
  }
  // Map information now shares the real display-name dependency, rather than a fixture-only substitute.
  if (source.includes('mapDisplayName(') && !source.includes('function mapDisplayName(') &&
      vm.runInContext('typeof mapDisplayName', context) === 'undefined') {
    const ast = ts.createSourceFile('app.js', appSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const names = ['hasHan', 'mapDisplayName'];
    const declarations = ast.statements.flatMap(node => {
      if (ts.isFunctionDeclaration(node) && names.includes(node.name?.text)) return [node.getText(ast)];
      if (!ts.isVariableStatement(node)) return [];
      return node.declarationList.declarations.filter(d => names.includes(d.name.getText(ast))).map(d => `var ${d.getText(ast)};`);
    }).join('\n');
    context.window ??= context;
    vm.runInContext(declarations, context);
  }
  const wired = source
    .replace(/import\('\/http-read\.mjs[^']*'\)/g, 'Promise.resolve(classicFixtureHttp)')
    .replace(/import\('\/command-post\.mjs[^']*'\)/g, 'Promise.resolve(classicFixtureCommandPost)')
    .replace(/import\('\/voice-recording\.mjs[^']*'\)/g, 'Promise.resolve(classicFixtureVoiceRecording)');
  return vm.runInContext(wired, context, options);
}
