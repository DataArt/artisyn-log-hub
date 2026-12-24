'use strict';

// Evaluates a constant TypeScript expression without running it: literals, objects, arrays, spreads,
// string concatenation, and references to `const` declarations in the project. The arguments of
// @PatReadable and the shared texts in server/src/pat/api-reference.ts are read this way.

function position(node) {
  const sf = node.getSourceFile();
  const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
  return `${sf.fileName}:${line + 1}`;
}

function createEvaluator(ts, checker) {
  function fail(node, why) {
    throw new Error(`${position(node)}: ${why}: ${node.getText().slice(0, 80)}`);
  }

  function propertyName(name) {
    if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) return name.text;
    if (ts.isComputedPropertyName(name)) return String(evaluate(name.expression));
    return fail(name, 'unsupported property name');
  }

  function evaluateSymbol(symbol, node) {
    if (!symbol) fail(node, 'unknown name');
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    const declaration = target.valueDeclaration;
    const isConst = declaration && ts.isVariableDeclaration(declaration)
      && ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const;
    if (!isConst || !declaration.initializer) fail(node, 'not a constant');
    return evaluate(declaration.initializer);
  }

  function evaluateObject(node) {
    const out = {};
    for (const p of node.properties) {
      if (ts.isPropertyAssignment(p)) out[propertyName(p.name)] = evaluate(p.initializer);
      else if (ts.isSpreadAssignment(p)) Object.assign(out, evaluate(p.expression));
      else if (ts.isShorthandPropertyAssignment(p)) {
        out[p.name.text] = evaluateSymbol(checker.getShorthandAssignmentValueSymbol(p), p);
      } else fail(p, 'unsupported property');
    }
    return out;
  }

  function evaluate(node) {
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    switch (node.kind) {
      case ts.SyntaxKind.TrueKeyword: return true;
      case ts.SyntaxKind.FalseKeyword: return false;
      case ts.SyntaxKind.NullKeyword: return null;
      default:
    }
    if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) {
      return evaluate(node.expression);
    }
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) return -evaluate(node.operand);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      return evaluate(node.left) + evaluate(node.right);
    }
    if (ts.isTemplateExpression(node)) {
      return node.head.text + node.templateSpans.map((s) => String(evaluate(s.expression)) + s.literal.text).join('');
    }
    if (ts.isArrayLiteralExpression(node)) {
      return node.elements.flatMap((e) => (ts.isSpreadElement(e) ? evaluate(e.expression) : [evaluate(e)]));
    }
    if (ts.isObjectLiteralExpression(node)) return evaluateObject(node);
    if (ts.isIdentifier(node)) return evaluateSymbol(checker.getSymbolAtLocation(node), node);
    if (ts.isPropertyAccessExpression(node)) {
      const value = evaluate(node.expression)[node.name.text];
      return value === undefined ? fail(node, 'no such property') : value;
    }
    return fail(node, 'not a constant expression');
  }

  return evaluate;
}

module.exports = { createEvaluator, position };
