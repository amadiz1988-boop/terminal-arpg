// G8L-211: test helper of scripts/test-check-no-handler-native-wait.mjs.
import assert from 'node:assert/strict';
import ts from 'typescript';

// Mutation setup only: peel the trusted runtime permit in the named target so the original literal anchors retain
// their meaning. The real-tree and permit-transparency tests above always analyze the live wrapped source.
export function withoutTargetPermits(text, target) {
  const sf = ts.createSourceFile('dashboard.mjs', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS), names = new Set(), replacements = [];
  for (const node of sf.statements) if (ts.isImportDeclaration(node)
    && node.moduleSpecifier.text === './persistent-agent/handler-native-wait-context.mjs') {
    for (const binding of node.importClause?.namedBindings?.elements ?? [])
      if ((binding.propertyName ?? binding.name).text === 'withLegacyHandlerNativeWaitPermit') names.add(binding.name.text);
  }
  (function walk(node, inside = false) {
    inside ||= ts.isFunctionDeclaration(node) && node.name?.text === target;
    if (inside && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && names.has(node.expression.text)) {
      const callback = node.arguments[3];
      assert.ok(node.arguments.length === 4 && ts.isArrowFunction(callback) && !ts.isBlock(callback.body));
      replacements.push([node.getStart(sf), node.end, callback.body.getText(sf)]);
    }
    ts.forEachChild(node, child => walk(child, inside));
  })(sf);
  for (const [start, end, replacement] of replacements.sort((a, b) => b[0] - a[0])) text = text.slice(0, start) + replacement + text.slice(end);
  return text;
}
