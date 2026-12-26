import {
  assertEngineLoaded,
  createEngineLoader,
  resolveEngineDefaults,
  resolveLayoutName,
  resolveRelativeAdapterPath,
} from './engine';
import { assertRealTemplatePath, resolveSafeTemplatePath } from './safe-path';
import type { AdapterConfig, AdapterRenderOptions, TemplateAdapter, TemplateData } from './types';

interface NunjucksConfig extends AdapterConfig {
  root?: string;
  ext?: string;
  cache?: boolean;
  layout?: string;
  autoescape?: boolean;
  throwOnUndefined?: boolean;
  watch?: boolean;
  helpers?: Record<string, (...args: unknown[]) => unknown>;
}

interface NunjucksEnvironment {
  render: (name: string, context?: object) => string;
  renderString: (str: string, context?: object) => string;
  addFilter: (name: string, fn: (...args: unknown[]) => unknown) => void;
  addGlobal: (name: string, value: unknown) => void;
}

interface NunjucksModule {
  configure: (path: string | string[], opts?: object) => NunjucksEnvironment;
  render: (name: string, context?: object) => string;
  renderString: (str: string, context?: object) => string;
}

const DEFAULT_EXT = '.njk';

const loadNunjucks = createEngineLoader<NunjucksModule>(
  'Nunjucks',
  // @ts-expect-error - Nunjucks is an optional peer dependency
  () => import('nunjucks')
);

export function createNunjucksAdapter(config: NunjucksConfig = {}): TemplateAdapter {
  const { root, ext, cacheEnabled } = resolveEngineDefaults(config, DEFAULT_EXT);

  let env: NunjucksEnvironment | null = null;
  const customFilters: Record<string, (...args: unknown[]) => unknown> = {
    ...config.helpers,
  };

  const getEnvironment = async (): Promise<NunjucksEnvironment> => {
    if (env) return env;

    const nunjucks = await loadNunjucks();
    env = nunjucks.configure(root, {
      autoescape: config.autoescape ?? true,
      throwOnUndefined: config.throwOnUndefined ?? false,
      watch: config.watch ?? !cacheEnabled,
      noCache: !cacheEnabled,
    });

    for (const [name, fn] of Object.entries(customFilters)) {
      env.addFilter(name, fn);
    }

    return env;
  };

  const resolvePath = (filename: string): string => resolveRelativeAdapterPath(root, ext, filename);

  const applyLayout = async (
    content: string,
    layoutName: string,
    data: TemplateData
  ): Promise<string> => {
    const safeFullPath = resolveSafeTemplatePath(root, ext, layoutName);
    const layoutPath = resolvePath(layoutName);
    const environment = await getEnvironment();
    await assertRealTemplatePath(root, safeFullPath, layoutName);
    return environment.render(layoutPath, { ...data, body: content });
  };

  const adapter: TemplateAdapter = {
    name: 'nunjucks',

    render(source: string, data: TemplateData = {}, _options: AdapterRenderOptions = {}): string {
      const environment = assertEngineLoaded(
        env,
        'Nunjucks not configured. Call renderAsync first to initialize.'
      );
      return environment.renderString(source, data);
    },

    async renderAsync(
      source: string,
      data: TemplateData = {},
      _options: AdapterRenderOptions = {}
    ): Promise<string> {
      const environment = await getEnvironment();
      return environment.renderString(source, data);
    },

    async renderFile(
      filename: string,
      data: TemplateData = {},
      options: AdapterRenderOptions = {}
    ): Promise<string> {
      const safeFullPath = resolveSafeTemplatePath(root, ext, filename);
      const templatePath = resolvePath(filename);
      const environment = await getEnvironment();
      await assertRealTemplatePath(root, safeFullPath, filename);

      const html = environment.render(templatePath, data);
      const layoutName = resolveLayoutName(options, config);

      return layoutName ? applyLayout(html, layoutName, data) : html;
    },

    registerHelper(name: string, fn: (...args: unknown[]) => unknown): void {
      customFilters[name] = fn;
      if (env) {
        env.addFilter(name, fn);
      }
    },

    clearCache(): void {
      env = null;
    },
  };

  return adapter;
}
