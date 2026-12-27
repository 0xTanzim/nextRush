import { MIDDLEWARE_META } from '@nextrush/stage-meta';
import type { Context, Middleware } from '@nextrush/types';
import { createAdapter, type EngineName } from './adapters';
import type { AdapterConfig, AdapterRenderOptions } from './adapters/types';
import { compile } from './compiler';
import type { RenderOptions, TemplateData } from './template.types';

declare const __VERSION__: string;
export const VERSION: string = typeof __VERSION__ !== 'undefined' ? __VERSION__ : '0.0.0';

export interface TemplateOptions extends AdapterConfig {
  enableContextRender?: boolean;
}

declare module '@nextrush/types' {
  interface Context {
    render(template: string, data?: TemplateData, options?: AdapterRenderOptions): Promise<void>;
  }
}

export function template(engine?: EngineName | TemplateOptions, options?: TemplateOptions): Middleware {
  let engineName: EngineName = 'builtin';
  let config: TemplateOptions = {};

  if (typeof engine === 'string') {
    engineName = engine;
    config = options ?? {};
  } else if (typeof engine === 'object') {
    config = engine;
  }

  const adapter = createAdapter(engineName, config);
  const enableContextRender = config.enableContextRender ?? true;

  const mw: Middleware = async (ctx: Context) => {
    if (enableContextRender) {
      ctx.render = async (
        templateName: string,
        data: TemplateData = {},
        renderOptions: AdapterRenderOptions = {}
      ): Promise<void> => {
        const mergedData = { ...ctx.state, ...data };
        const html = await adapter.renderFile(templateName, mergedData, renderOptions);
        ctx.html(html);
      };
    }

    await ctx.next();
  };
  Object.defineProperty(mw, MIDDLEWARE_META, {
    value: { name: 'template', category: 'view' },
    enumerable: false,
  });
  return mw;
}

export function render(
  source: string,
  data: TemplateData = {},
  options: RenderOptions = {}
): string {
  const compiled = compile(source);
  return compiled.render(data, options);
}

export async function renderAsync(
  source: string,
  data: TemplateData = {},
  options: RenderOptions = {}
): Promise<string> {
  const compiled = compile(source);
  return compiled.renderAsync(data, options);
}

export {
    createAdapter,
    createBuiltinAdapter,
    createEjsAdapter,
    createEtaAdapter,
    createHandlebarsAdapter,
    createNunjucksAdapter,
    createPugAdapter,
    getAvailableEngines,
    hasAdapter,
    registerAdapter
} from './adapters';

export { compile } from './compiler';
export { createEngine, createViewEngine, TemplateEngine } from './engine';
export {
    abs,
    add, and, at, builtinHelpers, capitalize, ceil, compact, conditional, createHelperRegistry, currency, day, defaultValue, divide, entries,
    eq,
    first, flatten, floor,
    formatDate,
    formatNumber, get, gt,
    gte, includes,
    indexOf,
    isArray, isEmpty, isNumber, isObject,
    isString, join,
    json,
    keys, last, length, lower, lt,
    lte, mod, month, multiply, ne, not, now, or, padEnd, padStart, percent, replace, reverse, round, safe, slice,
    sort, split, stripHtml, subtract, timeAgo, titleCase,
    trim,
    truncate, unique,
    upper, values, year
} from './helpers';
export { parse, TemplateParseError, validate } from './parser';

export type {
    AdapterConfig,
    AdapterFactory,
    AdapterRenderOptions,
    EngineName,
    TemplateAdapter
} from './adapters';

export type {
    AST,
    ASTNode,
    BlockNode,
    CommentNode,
    CompiledTemplate,
    CompileOptions,
    EngineOptions,
    ExpressionArg,
    HelperCall,
    HelperContext,
    HelperFn,
    NormalizedEngineOptions,
    PartialNode,
    RawNode, RenderFileFunction, RenderFunction, RenderOptions,
    TemplateData,
    TemplateError,
    TemplateErrorCode,
    TextNode,
    ValueHelper,
    VariableNode
} from './template.types';
