import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { compile } from '../compiler';
import { TemplateError } from '../errors';
import type { CompiledTemplate, RenderOptions } from '../template.types';
import {
  assertRealTemplatePath,
  resolveSafeTemplatePath,
  setBoundedTemplateCache,
} from './safe-path';
import type {
  AdapterConfig,
  AdapterRenderOptions,
  TemplateAdapter,
  TemplateData,
} from './types';

interface BuiltinConfig extends AdapterConfig {
  root?: string;
  ext?: string;
  cache?: boolean;
  layout?: string;
  helpers?: Record<string, (...args: unknown[]) => unknown>;
}

const DEFAULT_EXT = '.html';
const DEFAULT_ROOT = './views';

const MAX_LAYOUT_DEPTH = 10;

export function createBuiltinAdapter(config: BuiltinConfig = {}): TemplateAdapter {
  const root = resolve(config.root ?? DEFAULT_ROOT);
  const ext = config.ext ?? DEFAULT_EXT;
  const proc = typeof process !== 'undefined' ? process : undefined;
  const cacheEnabled = config.cache ?? proc?.env.NODE_ENV === 'production';

  const templateCache = new Map<string, CompiledTemplate>();
  const customHelpers: Record<string, (...args: unknown[]) => unknown> = {
    ...config.helpers,
  };

  async function loadTemplate(filename: string): Promise<CompiledTemplate> {
    const filepath = resolveSafeTemplatePath(root, ext, filename);
    const cacheKey = filepath;

    if (cacheEnabled) {
      const cached = templateCache.get(cacheKey);
      if (cached) return cached;
    }

    const realTarget = await assertRealTemplatePath(root, filepath, filename);
    const source = await readFile(realTarget, 'utf8');
    const compiled = compile(source, { helpers: customHelpers });

    if (cacheEnabled) {
      setBoundedTemplateCache(templateCache, cacheKey, compiled);
    }

    return compiled;
  }

  async function applyLayout(
    content: string,
    layoutName: string,
    data: TemplateData,
    depth = 0
  ): Promise<string> {
    if (depth >= MAX_LAYOUT_DEPTH) {
      throw new TemplateError(
        'TEMPLATE_MAX_DEPTH_EXCEEDED',
        `Maximum layout nesting depth (${String(MAX_LAYOUT_DEPTH)}) exceeded. ` +
          `Check for circular layout references involving "${layoutName}".`
      );
    }

    const layoutTemplate = await loadTemplate(layoutName);
    return layoutTemplate.renderAsync({ ...data, body: content });
  }

  const adapter: TemplateAdapter = {
    name: 'builtin',

    render(source: string, data: TemplateData = {}, options: AdapterRenderOptions = {}): string {
      const compiled = compile(source, { helpers: customHelpers });
      return compiled.render({ ...data }, options);
    },

    async renderAsync(
      source: string,
      data: TemplateData = {},
      options: AdapterRenderOptions = {}
    ): Promise<string> {
      const compiled = compile(source, { helpers: customHelpers });
      return compiled.renderAsync({ ...data }, options);
    },

    async renderFile(
      filename: string,
      data: TemplateData = {},
      options: AdapterRenderOptions = {}
    ): Promise<string> {
      const template = await loadTemplate(filename);

      // Separate layout from other options to avoid double rendering
      // or treating layout name as template source
      const { layout, ...renderOptions } = options;
      let html = await template.renderAsync(data, renderOptions as RenderOptions);

      const layoutName = layout ?? config.layout;
      if (layoutName) {
        html = await applyLayout(html, layoutName, data, 0);
      }

      return html;
    },

    registerHelper(name: string, fn: (...args: unknown[]) => unknown): void {
      customHelpers[name] = fn;
    },

    clearCache(): void {
      templateCache.clear();
    },
  };

  return adapter;
}
