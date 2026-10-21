// G8L-211 P-ASYNC-1 (sync main 2026-10-20): a HOLDER (object/receiver) injected into a factory is a wait row only when the factory can
// reach one of its waiting members. Split from handler-native-wait-graph.mjs (structure budget); the graph passes its resolver tools in.
import ts from 'typescript';
import { unwrap, isFn, isHolder, nameText } from './handler-native-wait-ast.mjs';

export function createInertHolderCheck({ checker, valuesOf, propValues, memberNames, carries, anyCarries, introducesCarry, keyOf, constKey,
  callTargets, symValues, usePosition, isValueNode, isBound, isSeed, inputs, add, ANY_KEY, EMPTY, UNKNOWN }) {
  // A HOLDER (object/receiver) injected into a factory is not a wait just because it HAS a waiting member: the factory has to reach
  // one. `createCommandResultPush({ resultWake: receiver })` is the case: the receiver also offers `subscribe().wait`, but the factory
  // only ever calls `.listen`. Conservative: a function-valued injection keeps its row; so does any bare use of the holder (argument,
  // return, store, spread, computed key, rest), any read of a carrying member, and any target the analysis cannot see into.
  function injectsInertHolder(ev) {
    const argument = unwrap(ev.node);
    if (!argument || !ts.isObjectLiteralExpression(argument)) return false;
    const holders = new Set();
    const addHolder = (value) => {
      if (typeof value === 'string' || isFn(value) || !isHolder(value) || holders.has(value)) return true;
      if (holders.size >= 64) return false;
      holders.add(value);
      return memberNames(value).every((name) => [...propValues([value], name)].every(addHolder));
    };
    for (const property of argument.properties) {
      if (ts.isSpreadAssignment(property)) { if (introducesCarry(property.expression)) return false; continue; }
      if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property)) { if (isFn(property) && carries(property)) return false; continue; }
      if (keyOf(property.name) === ANY_KEY) { if (introducesCarry(ts.isPropertyAssignment(property) ? property.initializer : property.name)) return false; continue; }
      const values = valuesOf(ts.isPropertyAssignment(property) ? property.initializer : property.name);
      if (!anyCarries(values)) continue;
      if ([...values].some((value) => typeof value === 'string' || isFn(value) || !isHolder(value) || isBound(value))) return false;
      for (const value of values) if (!addHolder(value)) return false;
    }
    holders.add(argument);
    const targets = [...callTargets(ev.call)];
    if (!targets.length || targets.some((target) => typeof target === 'string' || !isFn(target) || isSeed(target))) return false;
    const reaching = (set) => [...set].filter((value) => holders.has(value));
    const carriesMember = (set, name) => reaching(set).some((holder) => [...propValues([holder], name)].some((member) => carries(member) && !holders.has(member)));
    const patternSource = (pattern) => {
      const owner = pattern.parent;
      if (ts.isVariableDeclaration(owner)) return owner.initializer ? valuesOf(owner.initializer) : EMPTY;
      if (ts.isParameter(owner)) { const out = new Set(); for (const input of inputs.get(owner) ?? []) add(out, valuesOf(input)); return out; }
      if (ts.isBindingElement(owner)) { const key = owner.propertyName ? keyOf(owner.propertyName) : nameText(owner.name); return key === null || key === ANY_KEY ? new Set([UNKNOWN]) : propValues(patternSource(owner.parent), key); }
      return new Set([UNKNOWN]);
    };
    const reachesWaitingMember = (root) => {
      let found = false;
      (function visit(node) {
        if (found) return;
        if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
          const source = patternSource(node.parent);
          if (reaching(source).length) {
            const key = node.propertyName ? keyOf(node.propertyName) : nameText(node.name);
            if (key === null || key === ANY_KEY || carriesMember(source, key)) { found = true; return; } // a `...rest` is judged by where its name is used
          }
        } else if (ts.isShorthandPropertyAssignment(node)) {
          const symbol = checker.getShorthandAssignmentValueSymbol(node);
          if (!symbol || reaching(symValues(symbol)).length) { found = true; return; }
        } else if (isValueNode(node) && !(ts.isIdentifier(node) && ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
          && !ts.isCallExpression(node) && !ts.isNewExpression(node) && !isFn(node) && !ts.isClassExpression(node) && !ts.isObjectLiteralExpression(node)) {
          if (reaching(valuesOf(node)).length) {
            const use = usePosition(node);
            if (use.kind === 'receiver') {
              let current = node, parent = node.parent;
              while (ts.isParenthesizedExpression(parent) || ts.isNonNullExpression(parent) || ts.isAsExpression(parent) || ts.isSatisfiesExpression(parent)) { current = parent; parent = parent.parent; }
              const key = ts.isPropertyAccessExpression(parent) ? parent.name.text : ts.isElementAccessExpression(parent) ? constKey(parent.argumentExpression) : null;
              if (parent.expression !== current || key === null || carriesMember(valuesOf(node), key)) { found = true; return; }
            } else if (use.kind === 'bind' && ts.isVariableDeclaration(node.parent) && ts.isObjectBindingPattern(node.parent.name)) {
              // `const { listen } = receiver`: each element is judged where it is visited (BindingElement above).
            } else if (use.kind !== 'name' && use.kind !== 'test') { found = true; return; }
          }
        }
        ts.forEachChild(node, visit);
      })(root);
      return found;
    };
    return targets.every((target) => !reachesWaitingMember(target));
  }
  return injectsInertHolder;
}
