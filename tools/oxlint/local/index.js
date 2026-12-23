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
const PROBE_OPERATORS = new Set(['===', '!==', '==', '!=']);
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

// Ported from https://github.com/dmmulroy/anti-slop (MIT, see tools/oxlint/local/LICENSE-anti-slop) at commit 13909c9e07590f5a85d93c62712259fe14a883f7.
const isExistenceProbe = (node) => {
  const parent = node.parent;
  if (parent.type !== 'BinaryExpression' || !PROBE_OPERATORS.has(parent.operator)) return false;
  const other = parent.left === node ? parent.right : parent.left;
  return other.type === 'Literal' && other.value === 'undefined';
};

const noRuntimeTypeof = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    return {
      UnaryExpression(node) {
        if (node.operator === 'typeof' && !isExistenceProbe(node)) {
          context.report({ node, message: 'a `typeof` check narrows without parsing; decode the value at its I/O boundary' });
        }
      },
    };
  },
};

const containsUnknown = (type) =>
  type.type === 'TSUnknownKeyword' ||
  (type.type === 'TSParenthesizedType' && containsUnknown(type.typeAnnotation)) ||
  (type.type === 'TSUnionType' && type.types.some(containsUnknown));

const parameterAnnotation = (parameter) => {
  if (parameter.type === 'TSParameterProperty') return parameterAnnotation(parameter.parameter);
  if (parameter.type === 'RestElement') return parameter.typeAnnotation ?? parameterAnnotation(parameter.argument);
  if (parameter.type === 'AssignmentPattern') return parameter.typeAnnotation ?? parameterAnnotation(parameter.left);
  return parameter.typeAnnotation;
};

const parameterName = (parameter, sourceCode) => {
  if (parameter.type === 'TSParameterProperty') return parameterName(parameter.parameter, sourceCode);
  if (parameter.type === 'AssignmentPattern') return parameterName(parameter.left, sourceCode);
  if (parameter.type === 'RestElement') return parameterName(parameter.argument, sourceCode);
  if (parameter.type === 'Identifier') return parameter.name;
  const text = sourceCode.getText(parameter);
  const start = parameter.typeAnnotation?.start;
  return start === undefined ? text : text.slice(0, start - parameter.start).trimEnd();
};

const isPredicateSubject = (owner, name) => {
  const predicate = owner.returnType?.typeAnnotation;
  return predicate?.type === 'TSTypePredicate' && predicate.parameterName.type === 'Identifier' && predicate.parameterName.name === name;
};

const noUnknownParameters = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    const check = (node) => {
      for (const parameter of node.params) {
        const annotation = parameterAnnotation(parameter);
        if (annotation === null || annotation === undefined || !containsUnknown(annotation.typeAnnotation)) continue;
        const name = parameterName(parameter, context.sourceCode);
        if (name === 'cause' || isPredicateSubject(node, name)) continue;
        context.report({ node: annotation.typeAnnotation, message: `parameter \`${name}\` is unparsed; take a named type and parse at the I/O boundary` });
      }
    };
    const visitor = {};
    for (const type of ['ArrowFunctionExpression', 'FunctionDeclaration', 'FunctionExpression', 'TSCallSignatureDeclaration', 'TSConstructSignatureDeclaration', 'TSConstructorType', 'TSDeclareFunction', 'TSEmptyBodyFunctionExpression', 'TSFunctionType', 'TSMethodSignature']) visitor[type] = check;
    return visitor;
  },
};

const VIEW_IMPORT = /^\.\.\/([^./][^/]*)\//;

const noCrossViewImport = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    const filename = (context.filename ?? context.getFilename()).replaceAll('\\', '/');
    const match = filename.match(/\/ui\/views\/([^/]+)\//);
    if (match === null) return {};
    const view = match[1];
    const allowGate = view === 'run-detail' && filename.endsWith('/ui/views/run-detail/run-detail.tsx');
    const check = (node) => {
      const spec = node.source?.value;
      if (typeof spec !== 'string') return;
      const hit = VIEW_IMPORT.exec(spec);
      if (hit === null || hit[1] === view) return;
      if (allowGate && spec === '../gate-evidence/gate-evidence') return;
      context.report({ node, message: 'a view must not import another view; share the piece from ui/components/' });
    };
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
    };
  },
};

export default {
  meta: { name: 'local' },
  rules: {
    'use-deps': selectorRule(CLOCK, 'use Deps (P-14)'),
    'no-home-paths': selectorRule(PATHS, 'no hard-coded home paths (NFR-33)'),
    'no-module-mocking': selectorRule(MOCKS, 'replace module mocking with a real seam'),
    'require-safety-comment': requireSafetyComment,
    'no-runtime-typeof': noRuntimeTypeof,
    'no-unknown-parameters': noUnknownParameters,
    'no-cross-view-import': noCrossViewImport,
  },
};
