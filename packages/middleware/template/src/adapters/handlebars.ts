import { readFile } from 'node:fs/promises';
import {
  assertEngineLoaded,
  createCompiledTemplateLoader,
  createEngineLoader,
  resolveEngineDefaults,
  resolveLayoutName,
} from './engine';
import { resolveSafeTemplatePath } from './safe-path';
import type { AdapterConfig, AdapterRenderOptions, TemplateAdapter, TemplateData } from './types';

interface HandlebarsConfig extends AdapterConfig {
  root?: string;
  ext?: string;
  cache?: boolean;
  layout?: string;
  strict?: boolean;
  preventIndent?: boolean;
  helpers?: Record<string, (...args: unknown[]) => unknown>;
  partials?: Record<string, string>;
}

type CompiledHandlebarsTemplate = (data: object) => string;

interface HandlebarsModule {
  compile: (source: string, options?: object) => CompiledHandlebarsTemplate;
  registerHelper: (name: string, fn: (...args: unknown[]) => unknown) => void;
  registerPartial: (name: string, partial: string) => void;
  SafeString: new (str: string) => unknown;
  create?: () => HandlebarsModule;
}

const DEFAULT_EXT = '.hbs';

const loadHandlebars = createEngineLoader<HandlebarsModule>('Handlebars', async () => {
  const mod = 'handlebars';
  const imported = (await import(mod)) as HandlebarsModule & { default?: HandlebarsModule };
  return typeof imported.create === 'function' || typeof imported.compile === 'function'
    ? imported
    : (imported.default ?? imported);
});

export function createHandlebarsAdapter(config: HandlebarsConfig = {}): TemplateAdapter {
  const { root, ext, cacheEnabled } = resolveEngineDefaults(config, DEFAULT_EXT);

  const customHelpers = { ...config.helpers };
  let instance: HandlebarsModule | null = null;
  let instancePromise: Promise<HandlebarsModule> | null = null;

  const compileOptions = {
    strict: config.strict,
    preventIndent: config.preventIndent,
  };

  const getInstance = (): Promise<HandlebarsModule> => {
    if (instance) return Promise.resolve(instance);
    if (instancePromise) return instancePromise;

    instancePromise = loadHandlebars()
      .then((rawHbs) => {
        // Isolate helpers and partials per adapter so apps never mutate the global singleton.
        const isolated = typeof rawHbs.create === 'function' ? rawHbs.create() : rawHbs;

        for (const [name, fn] of Object.entries(customHelpers)) {
          isolated.registerHelper(name, fn);
        }

        if (config.partials) {
          for (const [name, partial] of Object.entries(config.partials)) {
            isolated.registerPartial(name, partial);
          }
        }

        instance = isolated;
        return isolated;
      })
      .finally(() => {
        instancePromise = null;
      });

    return instancePromise;
  };

  const resolvePath = (filename: string): string => resolveSafeTemplatePath(root, ext, filename);

  const compileTemplate = async (source: string): Promise<CompiledHandlebarsTemplate> => {
    const hbs = await getInstance();
    return hbs.compile(source, compileOptions);
  };

  const loadTemplate = createCompiledTemplateLoader(
    cacheEnabled,
    root,
    resolvePath,
    async (realTarget) => compileTemplate(await readFile(realTarget, 'utf8'))
  );

  const applyLayout = (content: string, layoutName: string, data: TemplateData): Promise<string> =>
    loadTemplate(layoutName).then((layoutTemplate) => layoutTemplate({ ...data, body: content }));

  const adapter: TemplateAdapter = {
    name: 'handlebars',

    render(source: string, data: TemplateData = {}, _options: AdapterRenderOptions = {}): string {
      const hbs = assertEngineLoaded(
        instance,
        'Handlebars not loaded. Call renderAsync first or ensure Handlebars is loaded.'
      );
      const compiled = hbs.compile(source, compileOptions);
      return compiled(data);
    },

    async renderAsync(
      source: string,
      data: TemplateData = {},
      _options: AdapterRenderOptions = {}
    ): Promise<string> {
      const compiled = await compileTemplate(source);
      return compiled(data);
    },

    async renderFile(
      filename: string,
      data: TemplateData = {},
      options: AdapterRenderOptions = {}
    ): Promise<string> {
      const template = await loadTemplate(filename);
      const html = template(data);
      const layoutName = resolveLayoutName(options, config);

      return layoutName ? applyLayout(html, layoutName, data) : html;
    },

    registerHelper(name: string, fn: (...args: unknown[]) => unknown): void {
      customHelpers[name] = fn;
      if (instance) {
        instance.registerHelper(name, fn);
      }
    },

    clearCache(): void {
      loadTemplate.clearCache();
    },
  };

  return adapter;
}
