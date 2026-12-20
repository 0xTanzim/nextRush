import { TemplateError } from './errors';
import { createHelperRegistry } from './helpers';
import { parse } from './parser';
import type {
    ASTNode,
    BlockNode,
    CompiledTemplate,
    CompileOptions,
    ExpressionArg,
    HelperCall,
    HelperContext,
    HelperFn,
    PartialNode,
    RenderOptions,
    ValueHelper,
    VariableNode,
} from './template.types';

const DEFAULT_COMPILE_OPTIONS: Required<CompileOptions> = {
  escape: true,
  strict: false,
  async: false,
  delimiters: ['{{', '}}'],
  helpers: {},
  partials: {},
};

const HTML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
};

const HTML_ESCAPE_REGEX = /[&<>"'`]/g;

function escapeHtml(str: string): string {
  return str.replace(HTML_ESCAPE_REGEX, char => HTML_ENTITIES[char] ?? char);
}

const UNQUOTED_ATTR_ENTITIES: Record<string, string> = {
  ...HTML_ENTITIES,
  ' ': '&#32;',
  '\t': '&#9;',
  '\n': '&#10;',
  '\r': '&#13;',
  '\f': '&#12;',
  '=': '&#61;',
  '/': '&#47;',
};

const UNQUOTED_ATTR_ESCAPE_REGEX = /[&<>"'` \t\n\r\f=/]/g;

function escapeUnquotedAttr(str: string): string {
  return str.replace(UNQUOTED_ATTR_ESCAPE_REGEX, char => UNQUOTED_ATTR_ENTITIES[char] ?? char);
}

const ATTR_TEXT = 0;
const ATTR_TAG_WS = 1;
const ATTR_NAME = 2;
const ATTR_AFTER_EQ = 3;
const ATTR_DQUOTE = 4;
const ATTR_SQUOTE = 5;
const ATTR_UNQUOTED = 6;

function isAsciiWs(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d || code === 0x0c;
}

function advanceAttrState(text: string, state: number): number {
  let s = state;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (s === ATTR_TEXT) {
      if (c === 0x3c && i + 1 < text.length) {
        const next = text.charCodeAt(i + 1);
        if ((next >= 0x41 && next <= 0x5a) || (next >= 0x61 && next <= 0x7a)) {
          s = ATTR_TAG_WS;
          i++;
          while (i + 1 < text.length) {
            const nc = text.charCodeAt(i + 1);
            if (isAsciiWs(nc) || nc === 0x3e || nc === 0x2f) break;
            i++;
          }
        }
      }
    } else if (s === ATTR_TAG_WS) {
      if (c === 0x3e) s = ATTR_TEXT;
      else if (c === 0x3d) s = ATTR_AFTER_EQ;
      else if (!isAsciiWs(c) && c !== 0x2f) s = ATTR_NAME;
    } else if (s === ATTR_NAME) {
      if (c === 0x3e) s = ATTR_TEXT;
      else if (c === 0x3d) s = ATTR_AFTER_EQ;
      else if (isAsciiWs(c)) s = ATTR_TAG_WS;
    } else if (s === ATTR_AFTER_EQ) {
      if (c === 0x22) s = ATTR_DQUOTE;
      else if (c === 0x27) s = ATTR_SQUOTE;
      else if (c === 0x3e) s = ATTR_TEXT;
      else if (!isAsciiWs(c)) s = ATTR_UNQUOTED;
    } else if (s === ATTR_DQUOTE) {
      if (c === 0x22) s = ATTR_TAG_WS;
    } else if (s === ATTR_SQUOTE) {
      if (c === 0x27) s = ATTR_TAG_WS;
    } else if (s === ATTR_UNQUOTED) {
      if (c === 0x3e) s = ATTR_TEXT;
      else if (isAsciiWs(c)) s = ATTR_TAG_WS;
    }
  }
  return s;
}

function attrStateDangerRank(state: number): number {
  if (state === ATTR_UNQUOTED) return 3;
  if (state === ATTR_AFTER_EQ) return 2;
  if (state === ATTR_DQUOTE || state === ATTR_SQUOTE || state === ATTR_NAME || state === ATTR_TAG_WS) {
    return 1;
  }
  return 0;
}

function mergeAttrBranchStates(bodyEnd: number, inverseEnd: number): number {
  return attrStateDangerRank(bodyEnd) >= attrStateDangerRank(inverseEnd) ? bodyEnd : inverseEnd;
}

function collectUnquotedAttrNodes(
  nodes: readonly ASTNode[],
  unquoted: WeakSet<VariableNode>,
  initialState = ATTR_TEXT
): number {
  let state = initialState;
  for (const node of nodes) {
    if (node.type === 'text') {
      state = advanceAttrState(node.value, state);
    } else if (node.type === 'variable') {
      if (state === ATTR_AFTER_EQ || state === ATTR_UNQUOTED) {
        unquoted.add(node);
        state = ATTR_UNQUOTED;
      }
    } else if (node.type === 'block') {
      const bodyEnd = collectUnquotedAttrNodes(node.body, unquoted, state);
      const invEnd =
        node.inverse.length > 0 ? collectUnquotedAttrNodes(node.inverse, unquoted, state) : bodyEnd;
      state = mergeAttrBranchStates(bodyEnd, invEnd);
    }
  }
  return state;
}

const BLOCKED_PROPERTIES = new Set([
  '__proto__',
  'constructor',
  'prototype',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
]);

function isSafeProperty(name: string): boolean {
  return !BLOCKED_PROPERTIES.has(name);
}

function readOwnDataProperty(obj: unknown, key: string): unknown {
  if (!obj || typeof obj !== 'object') return undefined;
  if (!isSafeProperty(key)) return undefined;
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  return desc !== undefined && 'value' in desc ? desc.value : undefined;
}

function getNestedValue(obj: unknown, path: string): unknown {
  if (!obj || typeof obj !== 'object') return undefined;

  if (!path.includes('.')) {
    return readOwnDataProperty(obj, path);
  }

  const parts = path.split('.');
  let current: unknown = obj;

  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    current = readOwnDataProperty(current, part);
    if (current === undefined) {
      return undefined;
    }
  }

  return current;
}

function resolveValue(
  name: string,
  data: Record<string, unknown>,
  root: Record<string, unknown>
): unknown {
  if (name === 'this' || name === '.') {
    return Object.hasOwn(data, 'this') ? readOwnDataProperty(data, 'this') : data;
  }

  if (name.startsWith('@root.')) {
    return getNestedValue(root, name.slice(6));
  }

  if (name.startsWith('@')) {
    return readOwnDataProperty(data, name);
  }

  const value = getNestedValue(data, name);
  if (value !== undefined) return value;

  return getNestedValue(root, name);
}

function resolveArg(
  arg: ExpressionArg,
  data: Record<string, unknown>,
  root: Record<string, unknown>
): unknown {
  switch (arg.type) {
    case 'string':
    case 'number':
    case 'boolean':
      return arg.value;
    case 'path':
      return resolveValue(arg.value, data, root);
  }
}

function applyHelpers(
  value: unknown,
  helpers: HelperCall[],
  data: Record<string, unknown>,
  root: Record<string, unknown>,
  helperRegistry: Map<string, HelperFn | ValueHelper>
): unknown {
  let result = value;

  for (const helper of helpers) {
    const fn = helperRegistry.get(helper.name);
    if (!fn) {
      continue;
    }

    const args = helper.args.map(arg => resolveArg(arg, data, root));
    result = (fn as ValueHelper)(result, ...args);
  }

  return result;
}

async function applyHelpersAsync(
  value: unknown,
  helpers: HelperCall[],
  data: Record<string, unknown>,
  root: Record<string, unknown>,
  helperRegistry: Map<string, HelperFn | ValueHelper>
): Promise<unknown> {
  let result = value;

  for (const helper of helpers) {
    const fn = helperRegistry.get(helper.name);
    if (!fn) {
      continue;
    }

    const args = helper.args.map(arg => resolveArg(arg, data, root));
    result = await Promise.resolve((fn as ValueHelper)(result, ...args));
  }

  return result;
}

function getFirstArg(args: ExpressionArg[]): ExpressionArg | undefined {
  return args[0];
}

function isTruthy(value: unknown): boolean {
  if (value === null || value === undefined || value === false) return false;
  if (value === 0 || value === '') return false;
  if (Array.isArray(value) && value.length === 0) return false;
  if (typeof value === 'object' && Object.keys(value).length === 0) return false;
  return true;
}

/**
 * Maximum nesting depth for partials and layouts to prevent infinite recursion.
 * This prevents template stack overflow attacks like {{>a}} where partial 'a' includes itself.
 */
const MAX_RECURSION_DEPTH = 100;

interface RenderContext {
  data: Record<string, unknown>;
  root: Record<string, unknown>;
  parent: Record<string, unknown> | null;
  helpers: Map<string, HelperFn | ValueHelper>;
  partials: Map<string, string | CompiledTemplate>;
  options: Required<CompileOptions>;
  renderOptions: RenderOptions;
  depth: number;
  unquotedNodes: WeakSet<VariableNode>;
}

function renderNode(node: ASTNode, ctx: RenderContext): string {
  switch (node.type) {
    case 'text':
      return node.value;

    case 'variable':
      return renderVariable(node, ctx);

    case 'raw':
      return renderRaw(node, ctx);

    case 'block':
      return renderBlock(node, ctx);

    case 'partial':
      return renderPartial(node, ctx);

    case 'comment':
      return '';
  }
}

async function renderNodeAsync(node: ASTNode, ctx: RenderContext): Promise<string> {
  switch (node.type) {
    case 'text':
      return node.value;

    case 'variable':
      return renderVariableAsync(node, ctx);

    case 'raw':
      return renderRawAsync(node, ctx);

    case 'block':
      return renderBlockAsync(node, ctx);

    case 'partial':
      return renderPartialAsync(node, ctx);

    case 'comment':
      return '';
  }
}

function toDisplayString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'bigint') {
    return String(val);
  }
  if (typeof val === 'symbol') return Symbol.prototype.toString.call(val);
  if (typeof val === 'function') return '';
  if (typeof val === 'object') {
    return typeof (val as { toString?: unknown }).toString === 'function'
      ? (val as { toString(): string }).toString()
      : Object.prototype.toString.call(val);
  }
  return '';
}

function renderVariable(node: VariableNode, ctx: RenderContext): string {
  let value = resolveValue(node.name, ctx.data, ctx.root);

  if (node.helpers.length > 0) {
    value = applyHelpers(value, node.helpers, ctx.data, ctx.root, ctx.helpers);
  }

  if (value === null || value === undefined) {
    if (ctx.options.strict) {
      throw new TemplateError('TEMPLATE_MISSING_VARIABLE', `Missing variable: ${node.name}`);
    }
    return '';
  }

  const str = toDisplayString(value);
  if (!node.escaped || !ctx.options.escape) return str;
  return ctx.unquotedNodes.has(node) ? escapeUnquotedAttr(str) : escapeHtml(str);
}

async function renderVariableAsync(node: VariableNode, ctx: RenderContext): Promise<string> {
  let value = resolveValue(node.name, ctx.data, ctx.root);

  if (node.helpers.length > 0) {
    value = await applyHelpersAsync(value, node.helpers, ctx.data, ctx.root, ctx.helpers);
  }

  if (value === null || value === undefined) {
    if (ctx.options.strict) {
      throw new TemplateError('TEMPLATE_MISSING_VARIABLE', `Missing variable: ${node.name}`);
    }
    return '';
  }

  const str = toDisplayString(value);
  if (!node.escaped || !ctx.options.escape) return str;
  return ctx.unquotedNodes.has(node) ? escapeUnquotedAttr(str) : escapeHtml(str);
}

function renderRaw(node: { name: string; helpers: HelperCall[] }, ctx: RenderContext): string {
  let value = resolveValue(node.name, ctx.data, ctx.root);

  if (node.helpers.length > 0) {
    value = applyHelpers(value, node.helpers, ctx.data, ctx.root, ctx.helpers);
  }

  if (value === null || value === undefined) {
    if (ctx.options.strict) {
      throw new TemplateError('TEMPLATE_MISSING_VARIABLE', `Missing variable: ${node.name}`);
    }
    return '';
  }

  return toDisplayString(value);
}

async function renderRawAsync(
  node: { name: string; helpers: HelperCall[] },
  ctx: RenderContext
): Promise<string> {
  let value = resolveValue(node.name, ctx.data, ctx.root);

  if (node.helpers.length > 0) {
    value = await applyHelpersAsync(value, node.helpers, ctx.data, ctx.root, ctx.helpers);
  }

  if (value === null || value === undefined) {
    if (ctx.options.strict) {
      throw new TemplateError('TEMPLATE_MISSING_VARIABLE', `Missing variable: ${node.name}`);
    }
    return '';
  }

  return toDisplayString(value);
}

function renderBlock(node: BlockNode, ctx: RenderContext): string {
  // Handle built-in block helpers first to avoid conflicts with value helpers
  switch (node.name) {
    case 'if':
      return renderIfBlock(node, ctx);
    case 'unless':
      return renderUnlessBlock(node, ctx);
    case 'each':
      return renderEachBlock(node, ctx);
    case 'with':
      return renderWithBlock(node, ctx);
  }

  const blockHelper = ctx.helpers.get(node.name) as HelperFn | undefined;
  if (blockHelper) {
    return renderCustomBlock(node, ctx, blockHelper);
  }

  return renderNodes(node.body, ctx);
}

async function renderBlockAsync(node: BlockNode, ctx: RenderContext): Promise<string> {
  // Handle built-in block helpers first to avoid conflicts with value helpers
  switch (node.name) {
    case 'if':
      return renderIfBlockAsync(node, ctx);
    case 'unless':
      return renderUnlessBlockAsync(node, ctx);
    case 'each':
      return renderEachBlockAsync(node, ctx);
    case 'with':
      return renderWithBlockAsync(node, ctx);
  }

  const blockHelper = ctx.helpers.get(node.name) as HelperFn | undefined;
  if (blockHelper) {
    return renderCustomBlockAsync(node, ctx, blockHelper);
  }

  return renderNodesAsync(node.body, ctx);
}

function renderIfBlock(node: BlockNode, ctx: RenderContext): string {
  const firstArg = getFirstArg(node.args);
  const condition = firstArg
    ? resolveArg(firstArg, ctx.data, ctx.root)
    : resolveValue(node.expression, ctx.data, ctx.root);

  if (isTruthy(condition)) {
    return renderNodes(node.body, ctx);
  }

  return renderNodes(node.inverse, ctx);
}

async function renderIfBlockAsync(node: BlockNode, ctx: RenderContext): Promise<string> {
  const firstArg = getFirstArg(node.args);
  const condition = firstArg
    ? resolveArg(firstArg, ctx.data, ctx.root)
    : resolveValue(node.expression, ctx.data, ctx.root);

  if (isTruthy(condition)) {
    return renderNodesAsync(node.body, ctx);
  }

  return renderNodesAsync(node.inverse, ctx);
}

function renderUnlessBlock(node: BlockNode, ctx: RenderContext): string {
  const firstArg = getFirstArg(node.args);
  const condition = firstArg
    ? resolveArg(firstArg, ctx.data, ctx.root)
    : resolveValue(node.expression, ctx.data, ctx.root);

  if (!isTruthy(condition)) {
    return renderNodes(node.body, ctx);
  }

  return renderNodes(node.inverse, ctx);
}

async function renderUnlessBlockAsync(node: BlockNode, ctx: RenderContext): Promise<string> {
  const firstArg = getFirstArg(node.args);
  const condition = firstArg
    ? resolveArg(firstArg, ctx.data, ctx.root)
    : resolveValue(node.expression, ctx.data, ctx.root);

  if (!isTruthy(condition)) {
    return renderNodesAsync(node.body, ctx);
  }

  return renderNodesAsync(node.inverse, ctx);
}

function renderEachBlock(node: BlockNode, ctx: RenderContext): string {
  const firstArg = getFirstArg(node.args);
  const items = firstArg
    ? resolveArg(firstArg, ctx.data, ctx.root)
    : resolveValue(node.expression, ctx.data, ctx.root);

  if (!items || (Array.isArray(items) && items.length === 0)) {
    return renderNodes(node.inverse, ctx);
  }

  const results: string[] = [];

  if (Array.isArray(items)) {
    for (let i = 0; i < items.length; i++) {
      const itemCtx = createChildContext(ctx, {
        ...toObject(items[i]),
        '@index': i,
        '@first': i === 0,
        '@last': i === items.length - 1,
      });
      results.push(renderNodes(node.body, itemCtx));
    }
  } else if (typeof items === 'object' && (items as unknown) !== null) {
    const keys = Object.keys(items);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!;
      const value = (items as Record<string, unknown>)[key];
      const itemCtx = createChildContext(ctx, {
        ...toObject(value),
        '@key': key,
        '@index': i,
        '@first': i === 0,
        '@last': i === keys.length - 1,
      });
      results.push(renderNodes(node.body, itemCtx));
    }
  }

  return results.join('');
}

async function renderEachBlockAsync(node: BlockNode, ctx: RenderContext): Promise<string> {
  const firstArg = getFirstArg(node.args);
  const items = firstArg
    ? resolveArg(firstArg, ctx.data, ctx.root)
    : resolveValue(node.expression, ctx.data, ctx.root);

  if (!items || (Array.isArray(items) && items.length === 0)) {
    return renderNodesAsync(node.inverse, ctx);
  }

  const results: string[] = [];

  if (Array.isArray(items)) {
    for (let i = 0; i < items.length; i++) {
      const itemCtx = createChildContext(ctx, {
        ...toObject(items[i]),
        '@index': i,
        '@first': i === 0,
        '@last': i === items.length - 1,
      });
      results.push(await renderNodesAsync(node.body, itemCtx));
    }
  } else if (typeof items === 'object' && (items as unknown) !== null) {
    const keys = Object.keys(items);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!;
      const value = (items as Record<string, unknown>)[key];
      const itemCtx = createChildContext(ctx, {
        ...toObject(value),
        '@key': key,
        '@index': i,
        '@first': i === 0,
        '@last': i === keys.length - 1,
      });
      results.push(await renderNodesAsync(node.body, itemCtx));
    }
  }

  return results.join('');
}

function renderWithBlock(node: BlockNode, ctx: RenderContext): string {
  const firstArg = getFirstArg(node.args);
  const contextValue = firstArg
    ? resolveArg(firstArg, ctx.data, ctx.root)
    : resolveValue(node.expression, ctx.data, ctx.root);

  if (!isTruthy(contextValue)) {
    return renderNodes(node.inverse, ctx);
  }

  const withCtx = createChildContext(ctx, toObject(contextValue));
  return renderNodes(node.body, withCtx);
}

async function renderWithBlockAsync(node: BlockNode, ctx: RenderContext): Promise<string> {
  const firstArg = getFirstArg(node.args);
  const contextValue = firstArg
    ? resolveArg(firstArg, ctx.data, ctx.root)
    : resolveValue(node.expression, ctx.data, ctx.root);

  if (!isTruthy(contextValue)) {
    return renderNodesAsync(node.inverse, ctx);
  }

  const withCtx = createChildContext(ctx, toObject(contextValue));
  return renderNodesAsync(node.body, withCtx);
}

function renderCustomBlock(node: BlockNode, ctx: RenderContext, helper: HelperFn): string {
  const firstArg = getFirstArg(node.args);
  const contextValue = firstArg
    ? resolveArg(firstArg, ctx.data, ctx.root)
    : resolveValue(node.expression, ctx.data, ctx.root);

  const helperContext: HelperContext = {
    data: ctx.data,
    root: ctx.root,
    parent: ctx.parent,
    fn: (data?: Record<string, unknown>) => {
      const blockCtx = data ? createChildContext(ctx, data) : ctx;
      return renderNodes(node.body, blockCtx);
    },
    inverse: (data?: Record<string, unknown>) => {
      const blockCtx = data ? createChildContext(ctx, data) : ctx;
      return renderNodes(node.inverse, blockCtx);
    },
  };

  const args = node.args.slice(1).map(arg => resolveArg(arg, ctx.data, ctx.root));
  const result = helper(contextValue, ...args, helperContext);

  return toDisplayString(result);
}

async function renderCustomBlockAsync(
  node: BlockNode,
  ctx: RenderContext,
  helper: HelperFn
): Promise<string> {
  const firstArg = getFirstArg(node.args);
  const contextValue = firstArg
    ? resolveArg(firstArg, ctx.data, ctx.root)
    : resolveValue(node.expression, ctx.data, ctx.root);

  const helperContext: HelperContext = {
    data: ctx.data,
    root: ctx.root,
    parent: ctx.parent,
    fn: (data?: Record<string, unknown>) => {
      const blockCtx = data ? createChildContext(ctx, data) : ctx;
      return renderNodes(node.body, blockCtx);
    },
    inverse: (data?: Record<string, unknown>) => {
      const blockCtx = data ? createChildContext(ctx, data) : ctx;
      return renderNodes(node.inverse, blockCtx);
    },
  };

  const args = node.args.slice(1).map(arg => resolveArg(arg, ctx.data, ctx.root));
  const result = await Promise.resolve(helper(contextValue, ...args, helperContext));

  return String(result ?? '');
}

function renderPartial(node: PartialNode, ctx: RenderContext): string {
  if (ctx.depth >= MAX_RECURSION_DEPTH) {
    throw new TemplateError(
      'TEMPLATE_MAX_DEPTH_EXCEEDED',
      `Maximum template nesting depth (${String(MAX_RECURSION_DEPTH)}) exceeded. ` +
        `Check for circular partial references involving "${node.name}".`
    );
  }

  const partial = ctx.partials.get(node.name);
  if (!partial) {
    if (ctx.options.strict) {
      throw new TemplateError('TEMPLATE_PARTIAL_NOT_FOUND', `Partial not found: ${node.name}`);
    }
    return '';
  }

  let partialData = ctx.data;
  if (node.context) {
    const contextValue = resolveValue(node.context, ctx.data, ctx.root);
    partialData = toObject(contextValue);
  }

  const hashEntries = Object.entries(node.hash);
  if (hashEntries.length > 0) {
    const cloned = { ...partialData };
    for (const [key, arg] of hashEntries) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      cloned[key] = resolveArg(arg, ctx.data, ctx.root);
    }
    partialData = cloned;
  }

  if (typeof partial === 'string') {
    const compiled = compile(partial, ctx.options);
    return compiled.render(partialData, { ...ctx.renderOptions, _depth: ctx.depth + 1 });
  }

  return partial.render(partialData, { ...ctx.renderOptions, _depth: ctx.depth + 1 });
}

async function renderPartialAsync(node: PartialNode, ctx: RenderContext): Promise<string> {
  if (ctx.depth >= MAX_RECURSION_DEPTH) {
    throw new TemplateError(
      'TEMPLATE_MAX_DEPTH_EXCEEDED',
      `Maximum template nesting depth (${String(MAX_RECURSION_DEPTH)}) exceeded. ` +
        `Check for circular partial references involving "${node.name}".`
    );
  }

  const partial = ctx.partials.get(node.name);
  if (!partial) {
    if (ctx.options.strict) {
      throw new TemplateError('TEMPLATE_PARTIAL_NOT_FOUND', `Partial not found: ${node.name}`);
    }
    return '';
  }

  let partialData = ctx.data;
  if (node.context) {
    const contextValue = resolveValue(node.context, ctx.data, ctx.root);
    partialData = toObject(contextValue);
  }

  const hashEntries = Object.entries(node.hash);
  if (hashEntries.length > 0) {
    const cloned = { ...partialData };
    for (const [key, arg] of hashEntries) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      cloned[key] = resolveArg(arg, ctx.data, ctx.root);
    }
    partialData = cloned;
  }

  if (typeof partial === 'string') {
    const compiled = compile(partial, ctx.options);
    return compiled.renderAsync(partialData, { ...ctx.renderOptions, _depth: ctx.depth + 1 });
  }

  return partial.renderAsync(partialData, { ...ctx.renderOptions, _depth: ctx.depth + 1 });
}

function renderNodes(nodes: ASTNode[], ctx: RenderContext): string {
  return nodes.map(node => renderNode(node, ctx)).join('');
}

async function renderNodesAsync(nodes: ASTNode[], ctx: RenderContext): Promise<string> {
  const results = await Promise.all(nodes.map(node => renderNodeAsync(node, ctx)));
  return results.join('');
}

function createChildContext(parent: RenderContext, data: Record<string, unknown>): RenderContext {
  return {
    ...parent,
    data,
    parent: parent.data,
  };
}

function toObject(value: unknown): Record<string, unknown> {
  if (value === null || value === undefined) return {};
  if (typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return { this: value };
}

export function compile(source: string, options: CompileOptions = {}): CompiledTemplate {
  const opts: Required<CompileOptions> = { ...DEFAULT_COMPILE_OPTIONS, ...options };
  const ast = parse(source, opts);
  const unquotedNodes = new WeakSet<VariableNode>();
  collectUnquotedAttrNodes(ast.body, unquotedNodes);

  const baseHelpers = createHelperRegistry();
  for (const [name, fn] of Object.entries(opts.helpers)) {
    baseHelpers.set(name, fn);
  }

  const basePartials = new Map<string, string | CompiledTemplate>();
  for (const [name, partial] of Object.entries(opts.partials)) {
    basePartials.set(name, partial);
  }

  const createContext = (
    data: Record<string, unknown>,
    renderOptions: RenderOptions & { _depth?: number }
  ): RenderContext => {
    let helpers = baseHelpers;
    if (renderOptions.helpers) {
      helpers = new Map(baseHelpers);
      for (const [name, fn] of Object.entries(renderOptions.helpers)) {
        helpers.set(name, fn);
      }
    }

    let partials = basePartials;
    if (renderOptions.partials) {
      partials = new Map(basePartials);
      for (const [name, partial] of Object.entries(renderOptions.partials)) {
        partials.set(name, partial);
      }
    }

    return {
      data,
      root: data,
      parent: null,
      helpers,
      partials,
      options: opts,
      renderOptions,
      depth: renderOptions._depth ?? 0,
      unquotedNodes,
    };
  };

  return {
    source,
    ast,

    render(data: Record<string, unknown> = {}, renderOptions: RenderOptions = {}): string {
      const ctx = createContext(data, renderOptions);

      if (ctx.depth >= MAX_RECURSION_DEPTH) {
        throw new TemplateError(
          'TEMPLATE_MAX_DEPTH_EXCEEDED',
          `Maximum template nesting depth (${String(MAX_RECURSION_DEPTH)}) exceeded. ` +
            `Check for circular layout references.`
        );
      }

      const result = renderNodes(ast.body, ctx);

      if (renderOptions.layout) {
        const layoutCompiled = compile(renderOptions.layout, opts);
        return layoutCompiled.render(
          { ...data, ...renderOptions.layoutData, body: result },
          { ...renderOptions, layout: undefined, _depth: ctx.depth + 1 }
        );
      }

      return result;
    },

    async renderAsync(
      data: Record<string, unknown> = {},
      renderOptions: RenderOptions = {}
    ): Promise<string> {
      const ctx = createContext(data, renderOptions);

      if (ctx.depth >= MAX_RECURSION_DEPTH) {
        throw new TemplateError(
          'TEMPLATE_MAX_DEPTH_EXCEEDED',
          `Maximum template nesting depth (${String(MAX_RECURSION_DEPTH)}) exceeded. ` +
            `Check for circular layout references.`
        );
      }

      const result = await renderNodesAsync(ast.body, ctx);

      if (renderOptions.layout) {
        const layoutCompiled = compile(renderOptions.layout, opts);
        return layoutCompiled.renderAsync(
          { ...data, ...renderOptions.layoutData, body: result },
          { ...renderOptions, layout: undefined, _depth: ctx.depth + 1 }
        );
      }

      return result;
    },
  };
}
