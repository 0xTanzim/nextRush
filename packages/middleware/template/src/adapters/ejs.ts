import {
  assertEngineLoaded,
  createEngineLoader,
  resolveEngineDefaults,
  resolveLayoutName,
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

const loadEjs = createEngineLoader<EjsModule>(
  'EJS',
  // @ts-expect-error - EJS is an optional peer dependency
  () => import('ejs')
);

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
    return ejs.renderFile(realLayout, { ...data, body: content }, { ...ejsOptions, filename: realLayout });
  };

  const adapter: TemplateAdapter = {
    name: 'ejs',

    render(source: string, data: TemplateData = {}, _options: AdapterRenderOptions = {}): string {
      const ejs = assertEngineLoaded(
        loadEjs.peek(),
        'EJS not loaded. Call renderAsync first or ensure EJS is loaded.'
      );
      return ejs.render(source, data, ejsOptions);
    },

    async renderAsync(
      source: string,
      data: TemplateData = {},
      _options: AdapterRenderOptions = {}
    ): Promise<string> {
      const ejs = await loadEjs();
      return ejs.render(source, data, { ...ejsOptions, async: true });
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

      const html = await ejs.renderFile(realTarget, data, { ...ejsOptions, filename: realTarget });

      return layoutName ? applyLayout(html, layoutName, data) : html;
    },

    registerHelper(name: string, fn: (...args: unknown[]) => unknown): void {
      (ejsOptions as Record<string, unknown>)[name] = fn;
    },

    clearCache(): void {
      loadEjs.peek()?.clearCache?.();
    },
  };

  return adapter;
}
