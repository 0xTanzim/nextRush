import {
  assertEngineLoaded,
  createCompiledTemplateLoader,
  createEngineLoader,
  resolveEngineDefaults,
  resolveLayoutName,
  sanitizeTemplateData,
} from './engine';
import { resolveSafeTemplatePath } from './safe-path';
import type { AdapterConfig, AdapterRenderOptions, TemplateAdapter, TemplateData } from './types';

interface PugConfig extends AdapterConfig {
  root?: string;
  ext?: string;
  cache?: boolean;
  layout?: string;
  pretty?: boolean;
  doctype?: string;
  helpers?: Record<string, (...args: unknown[]) => unknown>;
}

type CompiledPugTemplate = (locals?: object) => string;

interface PugModule {
  compile: (source: string, options?: object) => CompiledPugTemplate;
  compileFile: (path: string, options?: object) => CompiledPugTemplate;
  render: (source: string, options?: object) => string;
  renderFile: (path: string, options?: object) => string;
}

const DEFAULT_EXT = '.pug';

const RESERVED_PUG_LOCALS_KEYS: ReadonlySet<string> = new Set([
  'settings',
  '__proto__',
  'constructor',
  'prototype',
]);

// pug.render merges compiler options and locals into one object; strip option keys from caller data.
const RESERVED_PUG_OPTION_KEYS: ReadonlySet<string> = new Set([
  ...RESERVED_PUG_LOCALS_KEYS,
  'filename',
  'basedir',
  'doctype',
  'pretty',
  'filters',
  'filterAliases',
  'filterOptions',
  'module',
  'self',
  'debug',
  'compileDebug',
  'globals',
  'cache',
  'inlineRuntimeFunctions',
  'name',
  'plugins',
  'includeSources',
  'templateName',
]);

const loadPug = createEngineLoader<PugModule>(
  'Pug',
  // @ts-expect-error - Pug is an optional peer dependency
  () => import('pug')
);

export function createPugAdapter(config: PugConfig = {}): TemplateAdapter {
  const { root, ext, cacheEnabled } = resolveEngineDefaults(config, DEFAULT_EXT);

  const globalLocals: Record<string, unknown> = {
    ...sanitizeTemplateData(config.helpers ?? {}, RESERVED_PUG_OPTION_KEYS),
  };

  const pugOptions = {
    cache: cacheEnabled,
    pretty: config.pretty ?? false,
    doctype: config.doctype ?? 'html',
    basedir: root,
  };

  const resolvePath = (filename: string): string => resolveSafeTemplatePath(root, ext, filename);

  const loadTemplate = createCompiledTemplateLoader(
    cacheEnabled,
    root,
    resolvePath,
    async (realTarget) => (await loadPug()).compileFile(realTarget, pugOptions)
  );

  const buildRenderOptions = (data: TemplateData): Record<string, unknown> => ({
    ...globalLocals,
    ...sanitizeTemplateData(data, RESERVED_PUG_OPTION_KEYS),
    ...pugOptions,
  });

  const applyLayout = (content: string, layoutName: string, data: TemplateData): Promise<string> =>
    loadTemplate(layoutName).then((layoutTemplate) =>
      layoutTemplate({
        ...globalLocals,
        ...sanitizeTemplateData(data, RESERVED_PUG_LOCALS_KEYS),
        body: content,
      })
    );

  const adapter: TemplateAdapter = {
    name: 'pug',

    render(source: string, data: TemplateData = {}, _options: AdapterRenderOptions = {}): string {
      const pug = assertEngineLoaded(
        loadPug.peek(),
        'Pug not loaded. Call renderAsync first or ensure Pug is loaded.'
      );
      return pug.render(source, buildRenderOptions(data));
    },

    async renderAsync(
      source: string,
      data: TemplateData = {},
      _options: AdapterRenderOptions = {}
    ): Promise<string> {
      const pug = await loadPug();
      return pug.render(source, buildRenderOptions(data));
    },

    async renderFile(
      filename: string,
      data: TemplateData = {},
      options: AdapterRenderOptions = {}
    ): Promise<string> {
      const template = await loadTemplate(filename);
      const safeData = sanitizeTemplateData(data, RESERVED_PUG_LOCALS_KEYS);
      const html = template({ ...globalLocals, ...safeData });
      const layoutName = resolveLayoutName(options, config);

      return layoutName ? applyLayout(html, layoutName, safeData) : html;
    },

    registerHelper(name: string, fn: (...args: unknown[]) => unknown): void {
      if (RESERVED_PUG_OPTION_KEYS.has(name)) return;
      globalLocals[name] = fn;
    },

    clearCache(): void {
      loadTemplate.clearCache();
    },
  };

  return adapter;
}
