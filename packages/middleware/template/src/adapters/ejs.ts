import {
  assertEngineLoaded,
  createEngineLoader,
  resolveEngineDefaults,
  resolveLayoutName,
  sanitizeTemplateData,
} from './engine';
import { assertRealTemplatePath, resolveSafeTemplatePath } from './safe-path';
import type { AdapterConfig, AdapterRenderOptions, TemplateAdapter, TemplateData } from './types';

interface EjsConfig extends AdapterConfig {
  root?: string;
  ext?: string;
  cache?: boolean;
  layout?: string;
  delimiter?: string;
  openDelimiter?: string;
  closeDelimiter?: string;
  strict?: boolean;
  rmWhitespace?: boolean;
}

interface EjsModule {
  render: (str: string, data?: object, options?: object) => string;
  renderFile: (path: string, data?: object, options?: object) => Promise<string>;
  compile: (str: string, options?: object) => (data?: object) => string;
  clearCache?: () => void;
}

const DEFAULT_EXT = '.ejs';

// Prevent CVE-2022-29078 style option injection and prototype pollution via caller locals.
const RESERVED_EJS_DATA_KEYS: ReadonlySet<string> = new Set([
  'settings',
  'view options',
  'outputFunctionName',
  'escapeFunction',
  'escape',
  'client',
  'compileDebug',
  'debug',
  'filename',
  'root',
  'views',
  'cache',
  'delimiter',
  'openDelimiter',
  'closeDelimiter',
  'localsName',
  'destructuredLocals',
  'includer',
  'legacyInclude',
  '_with',
  'strict',
  'async',
  'rmWhitespace',
  'context',
  'scope',
  'unsafePrototypeLocals',
  '__proto__',
  'constructor',
  'prototype',
]);

function sanitizeEjsData(data: TemplateData): Record<string, unknown> {
  return sanitizeTemplateData(data, RESERVED_EJS_DATA_KEYS);
}

const loadEjs = createEngineLoader<EjsModule>('EJS', async () => {
  // @ts-expect-error - EJS is an optional peer dependency
  const imported = (await import('ejs')) as EjsModule & { default?: EjsModule };
  return typeof imported.render === 'function' ? imported : (imported.default ?? imported);
});

export function createEjsAdapter(config: EjsConfig = {}): TemplateAdapter {
  const { root, ext, cacheEnabled } = resolveEngineDefaults(config, DEFAULT_EXT);

  const ejsOptions = {
    cache: cacheEnabled,
    delimiter: config.delimiter,
    openDelimiter: config.openDelimiter,
    closeDelimiter: config.closeDelimiter,
    strict: config.strict,
    rmWhitespace: config.rmWhitespace,
    views: [root],
  };

  const resolvePath = (filename: string): string => resolveSafeTemplatePath(root, ext, filename);

  const applyLayout = async (
    content: string,
    layoutName: string,
    data: TemplateData
  ): Promise<string> => {
    const layoutPath = resolvePath(layoutName);
    const realLayout = await assertRealTemplatePath(root, layoutPath, layoutName);
    const ejs = await loadEjs();
    const layoutData = sanitizeEjsData(data);
    layoutData.body = content;
    return ejs.renderFile(realLayout, layoutData, { ...ejsOptions, filename: realLayout });
  };

  const adapter: TemplateAdapter = {
    name: 'ejs',

    render(source: string, data: TemplateData = {}, _options: AdapterRenderOptions = {}): string {
      const ejs = assertEngineLoaded(
        loadEjs.peek(),
        'EJS not loaded. Call renderAsync first or ensure EJS is loaded.'
      );
      return ejs.render(source, sanitizeEjsData(data), ejsOptions);
    },

    async renderAsync(
      source: string,
      data: TemplateData = {},
      _options: AdapterRenderOptions = {}
    ): Promise<string> {
      const ejs = await loadEjs();
      return ejs.render(source, sanitizeEjsData(data), { ...ejsOptions, async: true });
    },

    async renderFile(
      filename: string,
      data: TemplateData = {},
      options: AdapterRenderOptions = {}
    ): Promise<string> {
      const filepath = resolvePath(filename);
      const ejs = await loadEjs();
      const realTarget = await assertRealTemplatePath(root, filepath, filename);
      const layoutName = resolveLayoutName(options, config);
      const safeData = sanitizeEjsData(data);

      const html = await ejs.renderFile(realTarget, safeData, { ...ejsOptions, filename: realTarget });

      return layoutName ? applyLayout(html, layoutName, safeData) : html;
    },

    registerHelper(name: string, fn: (...args: unknown[]) => unknown): void {
      if (typeof fn !== 'function' || RESERVED_EJS_DATA_KEYS.has(name)) return;
      (ejsOptions as Record<string, unknown>)[name] = fn;
    },

    clearCache(): void {
      loadEjs.peek()?.clearCache?.();
    },
  };

  return adapter;
}
