const CLOCK = [
  "MemberExpression[object.name='Date'][property.name='now']",
  "NewExpression[callee.name='Date']",
  'CallExpression[callee.name=/^(setTimeout|setInterval|randomUUID)$/]',
  "MemberExpression[object.name='Math'][property.name='random']",
  "MemberExpression[property.name='randomUUID']",
];
const PATHS = ['\\x2fUsers\\x2f', '\\x2fhome\\x2f\\w', '~\\x2f\\.factory'].flatMap((p) => [
  `Literal[value=/${p}/]`,
  `TemplateElement[value.raw=/${p}/]`,
]);
const MOCKS = ["CallExpression[callee.object.name=/^(vi|jest)$/][callee.property.name=/^(mock|doMock|unstable_mockModule)$/]"];
const OWNERS = new Set(['ExpressionStatement', 'PropertyDefinition', 'ReturnStatement', 'ThrowStatement', 'VariableDeclaration']);
const SAFETY = /(?:^|[^\p{L}\p{N}_])SAFETY\s*:\s*\S/u;

const selectorRule = (selectors, message) => ({
  meta: { type: 'problem', schema: [] },
  create(context) {
    const visitor = {};
    for (const selector of selectors) visitor[selector] = (node) => context.report({ node, message });
    return visitor;
  },
});

const hasNote = (sourceCode, owner, assertion) =>
  sourceCode.getCommentsBefore(owner).some((c) => c.end <= assertion.start && SAFETY.test(c.value));

const requireSafetyComment = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    const check = (node) => {
      const t = node.typeAnnotation;
      if (t.type === 'TSTypeReference' && t.typeName.type === 'Identifier' && t.typeName.name === 'const') return;
      let owner = node;
      while (!OWNERS.has(owner.type) && owner.parent.type !== 'Program') owner = owner.parent;
      const exported = owner.parent.type === 'ExportNamedDeclaration' ? owner.parent : null;
      const sourceCode = context.sourceCode;
      if (hasNote(sourceCode, node, node) || hasNote(sourceCode, owner, node) || (exported && hasNote(sourceCode, exported, node))) return;
      context.report({ node, message: 'type assertion needs a `SAFETY: <reason>` comment' });
    };
    return { TSAsExpression: check, TSTypeAssertion: check };
  },
};

export default {
  meta: { name: 'local' },
  rules: {
    'use-deps': selectorRule(CLOCK, 'use Deps (P-14)'),
    'no-home-paths': selectorRule(PATHS, 'no hard-coded home paths (NFR-33)'),
    'no-module-mocking': selectorRule(MOCKS, 'replace module mocking with a real seam'),
    'require-safety-comment': requireSafetyComment,
  },
};
