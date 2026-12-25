import { extname } from 'node:path';

import { TemplateError } from '../errors';
import {
  assertRealTemplatePath,
  resolveSafeTemplatePath,
  setBoundedTemplateCache,
} from './safe-path';
import type { AdapterConfig, AdapterRenderOptions, TemplateData } from './types';

const DEFAULT_ROOT = './views';

export interface EngineDefaults {
  readonly root: string;
  readonly ext: string;
  readonly cacheEnabled: boolean;
}

export function resolveEngineDefaults(config: AdapterConfig, defaultExt: string): EngineDefaults {
  const proc = typeof process !== 'undefined' ? process : undefined;
  return {
    root: config.root ?? DEFAULT_ROOT,
    ext: config.ext ?? defaultExt,
    cacheEnabled: config.cache ?? proc?.env.NODE_ENV === 'production',
  };
}

export interface EngineLoader<M> {
  (): Promise<M>;
  peek(): M | null;
}

export function createEngineLoader<M>(
  displayName: string,
  install: () => Promise<unknown>
): EngineLoader<M> {
  let module: M | null = null;
  let pending: Promise<M> | undefined;

  const loader = (): Promise<M> => {
    if (module !== null) return Promise.resolve(module);
    if (pending !== undefined) return pending;

    let installing: Promise<unknown>;
    try {
      installing = install();
    } catch {
      installing = Promise.reject(
        new TemplateError('TEMPLATE_ADAPTER_INSTALL_FAILED', 'Template adapter installation failed.')
      );
    }

    const current = installing
      .then((installed) => {
        const loaded = installed as M;
        module = loaded;
        if (pending === current) pending = undefined;
        return loaded;
      })
      .catch(() => {
        if (pending === current) pending = undefined;
        throw new TemplateError(
          'TEMPLATE_ADAPTER_NOT_INSTALLED',
          `${displayName} is not installed. Please install it with: npm install ${displayName.toLowerCase()}`
        );
      });
    pending = current;
    return current;
  };

  return Object.assign(loader, { peek: (): M | null => module });
}

export function assertEngineLoaded<T>(engine: T | null, message: string): T {
  if (engine === null) {
    throw new TemplateError('TEMPLATE_ADAPTER_NOT_LOADED', message);
  }
  return engine;
}

export function resolveRelativeAdapterPath(root: string, ext: string, filename: string): string {
  resolveSafeTemplatePath(root, ext, filename);
  return extname(filename).length > 0 ? filename : `${filename}${ext}`;
}

export function resolveLayoutName(
  options: AdapterRenderOptions,
  config: AdapterConfig
): string | undefined {
  return options.layout ?? config.layout;
}

export function sanitizeTemplateData(
  data: TemplateData,
  reservedKeys: ReadonlySet<string>
): Record<string, unknown> {
  const safe = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(data)) {
    if (reservedKeys.has(key)) continue;
    safe[key] = data[key];
  }
  return safe;
}

export interface CompiledTemplateLoader<T> {
  (filename: string): Promise<T>;
  clearCache(): void;
}

export function createCompiledTemplateLoader<T>(
  cacheEnabled: boolean,
  root: string,
  resolvePath: (filename: string) => string,
  compile: (realTarget: string) => Promise<T>
): CompiledTemplateLoader<T> {
  const cache = new Map<string, T>();

  const loader = async (filename: string): Promise<T> => {
    const filepath = resolvePath(filename);

    if (cacheEnabled) {
      const cached = cache.get(filepath);
      if (cached !== undefined) return cached;
    }

    const realTarget = await assertRealTemplatePath(root, filepath, filename);
    const compiled = await compile(realTarget);

    if (cacheEnabled) {
      setBoundedTemplateCache(cache, filepath, compiled);
    }

    return compiled;
  };

  return Object.assign(loader, {
    clearCache: (): void => {
      cache.clear();
    },
  });
}
