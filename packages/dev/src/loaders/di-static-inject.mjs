/**
 * AST-based `static readonly inject` synthesis & E-8 constructor diagnostics
 * shared cleanly between `swc-hooks.mjs` (`nextrush dev`), `swc-builder.ts`,
 * `bun-builder.ts`, and `deno-builder.ts`.
 *
 * @packageDocumentation
 */

const DECORATOR_HINT_RE =
  /@(?:Service|Repository|Config|Injectable|Controller)\b/;

const BUILTIN_NON_RUNTIME_TYPES = new Set([
  'Array',
  'ReadonlyArray',
  'Record',
  'Partial',
  'Required',
  'Readonly',
  'Pick',
  'Omit',
  'Promise',
  'Map',
  'Set',
  'WeakMap',
  'WeakSet',
  'Date',
  'Error',
  'RegExp',
  'Function',
  'Object',
]);

const NEXTRUSH_DI_SOURCES = new Set([
  '@nextrush/di',
  '@nextrush/class',
  'nextrush/class',
]);

const DEFAULT_CLASS_DECORATORS = new Set([
  'Service',
  'Repository',
  'Config',
  'Injectable',
  'Controller',
]);

/**
 * @param {import('@swc/core').Decorator} dec
 * @returns {string | undefined}
 */
function getDecoratorIdentifier(dec) {
  const expr = dec.expression;
  if (expr.type === 'Identifier') return expr.value;
  if (expr.type === 'CallExpression' && expr.callee.type === 'Identifier') {
    return expr.callee.value;
  }
  return undefined;
}

/**
 * @param {import('@swc/core').Param | import('@swc/core').TsParameterProperty} param
 */
function getParamPattern(param) {
  if (param.type === 'TsParameterProperty') {
    return { pat: param.param, decorators: param.decorators };
  }
  return { pat: param.pat, decorators: param.decorators };
}

/**
 * @param {import('@swc/core').Pattern} pat
 * @returns {string}
 */
function getPatternName(pat) {
  if (pat.type === 'Identifier') return pat.value;
  if (pat.type === 'AssignmentPattern') return getPatternName(pat.left);
  return '<param>';
}

/**
 * @param {import('@swc/core').Pattern} pat
 * @returns {import('@swc/core').TsTypeAnnotation | undefined}
 */
function getPatternTypeAnn(pat) {
  if (pat.type === 'Identifier') {
    return /** @type {{ typeAnnotation?: import('@swc/core').TsTypeAnnotation }} */ (pat)
      .typeAnnotation;
  }
  if (pat.type === 'AssignmentPattern') return getPatternTypeAnn(pat.left);
  return undefined;
}

/**
 * @param {import('@swc/core').Pattern} pat
 * @returns {boolean}
 */
function getPatternOptionalFlag(pat) {
  if (pat.type === 'Identifier') return pat.optional;
  if (pat.type === 'AssignmentPattern') return true;
  return false;
}

/**
 * @param {import('@swc/core').ModuleItem[]} moduleBody
 * @param {Set<string>} valueBindings
 * @param {Set<string>} typeOnlyBindings
 * @param {Set<string>} classDecorators
 * @param {Set<string>} injectNames
 * @param {Set<string>} optionalNames
 * @param {{ cls: import('@swc/core').Class, name: string }[]} classes
 */
function collectClassDeclarations(
  moduleBody,
  valueBindings,
  typeOnlyBindings,
  classDecorators,
  injectNames,
  optionalNames,
  classes,
) {
  for (const item of moduleBody) {
    if (item.type === 'ImportDeclaration') {
      const fromNextrush = NEXTRUSH_DI_SOURCES.has(item.source.value);
      for (const spec of item.specifiers) {
        if (spec.type === 'ImportSpecifier') {
          const localName = spec.local.value;
          const importedName = spec.imported?.value ?? localName;
          if (item.typeOnly || spec.isTypeOnly) {
            typeOnlyBindings.add(localName);
          } else {
            valueBindings.add(localName);
            if (fromNextrush) {
              if (DEFAULT_CLASS_DECORATORS.has(importedName)) classDecorators.add(localName);
              if (importedName === 'inject') injectNames.add(localName);
              if (importedName === 'Optional') optionalNames.add(localName);
            }
          }
        } else {
          if (item.typeOnly) {
            typeOnlyBindings.add(spec.local.value);
          } else {
            valueBindings.add(spec.local.value);
          }
        }
      }
      continue;
    }

    if (item.type === 'TsInterfaceDeclaration' || item.type === 'TsTypeAliasDeclaration') {
      typeOnlyBindings.add(item.id.value);
      continue;
    }

    if (item.type === 'VariableDeclaration') {
      for (const decl of item.declarations) {
        if (decl.id.type === 'Identifier') {
          valueBindings.add(decl.id.value);
        }
      }
      continue;
    }

    if (item.type === 'ClassDeclaration') {
      if (!item.declare) {
        valueBindings.add(item.identifier.value);
        classes.push({ cls: item, name: item.identifier.value });
      }
      continue;
    }

    if (item.type === 'ExportDeclaration' && item.declaration.type === 'ClassDeclaration') {
      if (!item.declaration.declare) {
        valueBindings.add(item.declaration.identifier.value);
        classes.push({ cls: item.declaration, name: item.declaration.identifier.value });
      }
      continue;
    }

    if (item.type === 'ExportDefaultDeclaration' && item.decl.type === 'ClassExpression') {
      const name = item.decl.identifier?.value ?? 'default';
      if (item.decl.identifier) valueBindings.add(item.decl.identifier.value);
      classes.push({ cls: item.decl, name });
    }
  }
}

/**
 * Synthesizes `static readonly inject = [...] as const;` before constructors of
 * NextRush DI-decorated classes (`@Service`, `@Repository`, `@Config`, `@Injectable`,
 * `@Controller`) when absent, and reports E-8 diagnostics for unannotated/type-only
 * constructor parameters (`import type`, interfaces, primitives without `@inject`).
 *
 * @param {string} source
 * @param {string} filename
 * @param {{ parseSync: (src: string, opts?: import('@swc/core').ParseOptions) => import('@swc/core').Module }} swc
 * @returns {{ code: string, synthesizedCount: number, diagnostics: Array<{ file: string, className: string, paramName: string, message: string }> }}
 */
export function synthesizeStaticInject(source, filename, swc) {
  if (!DECORATOR_HINT_RE.test(source)) {
    return { code: source, synthesizedCount: 0, diagnostics: [] };
  }

  /** @type {import('@swc/core').Module} */
  let ast;
  try {
    ast = swc.parseSync(source, {
      syntax: 'typescript',
      tsx: filename.toLowerCase().endsWith('.tsx'),
      decorators: true,
    });
  } catch {
    return { code: source, synthesizedCount: 0, diagnostics: [] };
  }

  /** @type {Set<string>} */
  const valueBindings = new Set();
  /** @type {Set<string>} */
  const typeOnlyBindings = new Set();
  const classDecorators = new Set(DEFAULT_CLASS_DECORATORS);
  const injectNames = new Set(['inject']);
  const optionalNames = new Set(['Optional']);
  /** @type {{ cls: import('@swc/core').Class, name: string }[]} */
  const classes = [];

  collectClassDeclarations(
    ast.body,
    valueBindings,
    typeOnlyBindings,
    classDecorators,
    injectNames,
    optionalNames,
    classes,
  );

  const buf = Buffer.from(source, 'utf8');
  /** @type {{ offset: number, text: string }[]} */
  const insertions = [];
  /** @type {Array<{ file: string, className: string, paramName: string, message: string }>} */
  const diagnostics = [];

  for (const { cls, name: className } of classes) {
    const isDiClass = Boolean(
      cls.decorators?.some((dec) => {
        const id = getDecoratorIdentifier(dec);
        return id !== undefined && classDecorators.has(id);
      }),
    );
    if (!isDiClass) continue;

    let hasStaticInject = false;
    /** @type {import('@swc/core').Constructor | undefined} */
    let ctor;

    for (const member of cls.body) {
      if (
        member.type === 'ClassProperty' &&
        member.isStatic &&
        member.key.type === 'Identifier' &&
        member.key.value === 'inject'
      ) {
        hasStaticInject = true;
        break;
      }
      if (member.type === 'Constructor') {
        ctor = member;
      }
    }

    if (hasStaticInject || !ctor || ctor.params.length === 0) {
      continue;
    }

    /** @type {string[]} */
    const tokenExprs = [];
    let classHasDiagnostic = false;

    for (const rawParam of ctor.params) {
      const { pat, decorators } = getParamPattern(rawParam);
      const paramName = getPatternName(pat);
      const isOptional =
        getPatternOptionalFlag(pat) ||
        Boolean(
          decorators?.some((dec) => {
            const id = getDecoratorIdentifier(dec);
            return id !== undefined && optionalNames.has(id);
          }),
        );

      const injectDec = decorators?.find((dec) => {
        const id = getDecoratorIdentifier(dec);
        return id !== undefined && injectNames.has(id);
      });

      if (
        injectDec?.expression.type === 'CallExpression' &&
        injectDec.expression.arguments[0]
      ) {
        const argExpr = injectDec.expression.arguments[0].expression;
        const span = /** @type {{ span?: { start: number, end: number } }} */ (argExpr).span;
        if (span) {
          const tokenText = buf
            .subarray(span.start - 1, span.end - 1)
            .toString('utf8');
          tokenExprs.push(isOptional ? `{ token: ${tokenText}, optional: true }` : tokenText);
          continue;
        }
      }

      const typeAnn = getPatternTypeAnn(pat);
      if (!typeAnn) {
        classHasDiagnostic = true;
        diagnostics.push({
          file: filename,
          className,
          paramName,
          message: `${filename}: DI parameter "${paramName}" on ${className} has no type annotation and no @inject(TOKEN). Add \`static readonly inject = [...] as const;\` or \`@inject(TOKEN)\`.`,
        });
        continue;
      }

      const tsType = typeAnn.typeAnnotation;
      if (tsType.type !== 'TsTypeReference' || tsType.typeName.type !== 'Identifier') {
        const kindLabel = buf
          .subarray(tsType.span.start - 1, tsType.span.end - 1)
          .toString('utf8');
        classHasDiagnostic = true;
        diagnostics.push({
          file: filename,
          className,
          paramName,
          message: `${filename}: DI parameter "${paramName}: ${kindLabel}" on ${className} uses a non-class type without @inject(TOKEN). Add \`static readonly inject = [...] as const;\` or \`@inject(TOKEN)\`.`,
        });
        continue;
      }

      const typeName = tsType.typeName.value;
      if (typeOnlyBindings.has(typeName)) {
        classHasDiagnostic = true;
        diagnostics.push({
          file: filename,
          className,
          paramName,
          message: `${filename}: DI parameter "${paramName}: ${typeName}" on ${className} references a type-only symbol (\`import type\`, interface, or type alias) which does not exist at runtime. Change \`import type { ${typeName} }\` to \`import { ${typeName} }\` or add \`@inject(TOKEN)\` / \`static readonly inject\`.`,
        });
        continue;
      }

      if (!valueBindings.has(typeName) || BUILTIN_NON_RUNTIME_TYPES.has(typeName)) {
        classHasDiagnostic = true;
        diagnostics.push({
          file: filename,
          className,
          paramName,
          message: `${filename}: DI parameter "${paramName}: ${typeName}" on ${className} is not a runtime class in module scope. Import the concrete class or add \`@inject(TOKEN)\` / \`static readonly inject\`.`,
        });
        continue;
      }

      tokenExprs.push(isOptional ? `{ token: ${typeName}, optional: true }` : typeName);
    }

    if (!classHasDiagnostic && tokenExprs.length > 0) {
      insertions.push({
        offset: ctor.span.start - 1,
        text: `static readonly inject = [${tokenExprs.join(', ')}] as const; `,
      });
    }
  }

  if (insertions.length === 0) {
    return { code: source, synthesizedCount: 0, diagnostics };
  }

  insertions.sort((a, b) => b.offset - a.offset);
  const parts = [];
  let cursor = buf.length;
  for (const ins of insertions) {
    parts.push(buf.subarray(ins.offset, cursor));
    parts.push(Buffer.from(ins.text, 'utf8'));
    cursor = ins.offset;
  }
  parts.push(buf.subarray(0, cursor));
  parts.reverse();

  return {
    code: Buffer.concat(parts).toString('utf8'),
    synthesizedCount: insertions.length,
    diagnostics,
  };
}
