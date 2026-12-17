import { readFile } from 'node:fs/promises';
import { TemplateError } from '../errors';
import {
  assertRealTemplatePath,
  resolveSafeTemplatePath,
  setBoundedTemplateCache,
} from './safe-path';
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
}

const DEFAULT_EXT = '.hbs';
const DEFAULT_ROOT = './views';

let hbsModule: HandlebarsModule | null = null;

async function loadHandlebars(): Promise<HandlebarsModule> {
  if (hbsModule) return hbsModule;

  try {
    const mod = 'handlebars';
    hbsModule = (await import(mod)) as unknown as HandlebarsModule;
    return hbsModule;
  } catch {
    throw new TemplateError(
      'TEMPLATE_ADAPTER_NOT_INSTALLED',
      'Handlebars is not installed. Please install it with: npm install handlebars'
    );
  }
}

export function createHandlebarsAdapter(config: HandlebarsConfig = {}): TemplateAdapter {
  const root = config.root ?? DEFAULT_ROOT;
  const ext = config.ext ?? DEFAULT_EXT;
  const proc = typeof process !== 'undefined' ? process : undefined;
  const cacheEnabled = config.cache ?? proc?.env.NODE_ENV === 'production';

  const templateCache = new Map<string, CompiledHandlebarsTemplate>();
  const customHelpers = { ...config.helpers };

  const compileOptions = {
    strict: config.strict,
    preventIndent: config.preventIndent,
  };

  function resolvePath(filename: string): string {
    return resolveSafeTemplatePath(root, ext, filename);
  }

  async function compileTemplate(source: string): Promise<CompiledHandlebarsTemplate> {
    const hbs = await loadHandlebars();

    for (const [name, fn] of Object.entries(customHelpers)) {
      hbs.registerHelper(name, fn);
    }

    if (config.partials) {
      for (const [name, partial] of Object.entries(config.partials)) {
        hbs.registerPartial(name, partial);
      }
    }

    return hbs.compile(source, compileOptions);
  }

  async function loadTemplate(filename: string): Promise<CompiledHandlebarsTemplate> {
    const filepath = resolvePath(filename);
    const cacheKey = filepath;

    if (cacheEnabled) {
      const cached = templateCache.get(cacheKey);
      if (cached) return cached;
    }

    const realTarget = await assertRealTemplatePath(root, filepath, filename);
    const source = await readFile(realTarget, 'utf8');
    const compiled = await compileTemplate(source);

    if (cacheEnabled) {
      setBoundedTemplateCache(templateCache, cacheKey, compiled);
    }

    return compiled;
  }

  async function applyLayout(
    content: string,
    layoutName: string,
    data: TemplateData
  ): Promise<string> {
    const layoutTemplate = await loadTemplate(layoutName);
    return layoutTemplate({ ...data, body: content });
  }

  const adapter: TemplateAdapter = {
    name: 'handlebars',

    render(source: string, data: TemplateData = {}, _options: AdapterRenderOptions = {}): string {
      if (!hbsModule) {
        throw new TemplateError(
          'TEMPLATE_ADAPTER_NOT_LOADED',
          'Handlebars not loaded. Call renderAsync first or ensure Handlebars is loaded.'
        );
      }
      const compiled = hbsModule.compile(source, compileOptions);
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
      let html = template(data);

      const layoutName = options.layout ?? config.layout;
      if (layoutName) {
        html = await applyLayout(html, layoutName, data);
      }

      return html;
    },

    registerHelper(name: string, fn: (...args: unknown[]) => unknown): void {
      customHelpers[name] = fn;
      if (hbsModule) {
        hbsModule.registerHelper(name, fn);
      }
    },

    clearCache(): void {
      templateCache.clear();
    },
  };

  return adapter;
}
