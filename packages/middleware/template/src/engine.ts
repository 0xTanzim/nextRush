import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import {
  assertRealTemplatePath,
  MAX_ADAPTER_CACHE_SIZE,
  resolveSafeTemplatePath,
  setBoundedTemplateCache,
} from './adapters/safe-path';
import { compile } from './compiler';
import { TemplateError } from './errors';
import { builtinHelpers } from './helpers';
import type {
  CompiledTemplate,
  CompileOptions,
  EngineOptions,
  HelperFn,
  NormalizedEngineOptions,
  RenderOptions,
  TemplateData,
  ValueHelper,
} from './template.types';

const MAX_STRING_CACHE = 256;
const MAX_CACHED_STRING_LEN = 16384;

export class TemplateEngine {
  private readonly options: NormalizedEngineOptions;
  private readonly cache: Map<string, CompiledTemplate>;
  private readonly stringCache: Map<string, CompiledTemplate>;

  constructor(options: EngineOptions = {}) {
    this.options = normalizeOptions(options);
    this.cache = new Map();
    this.stringCache = new Map();
  }

  async render(
    name: string,
    data: TemplateData = {},
    options: RenderOptions = {}
  ): Promise<string> {
    const template = await this.getTemplate(name);

    const renderOptions = this.buildRenderOptions(options);
    let result = await template.renderAsync(data, renderOptions);

    const layoutName = options.layout ?? this.options.layout;
    if (layoutName) {
      const layoutTemplate = await this.getTemplate(layoutName);
      const layoutData = { ...data, ...options.layoutData, body: result };
      result = await layoutTemplate.renderAsync(layoutData, renderOptions);
    }

    return result;
  }

  private getOrCompileString(source: string): CompiledTemplate {
    if (!this.options.cache || source.length > MAX_CACHED_STRING_LEN) {
      return compile(source, this.options.compile);
    }
    let template = this.stringCache.get(source);
    if (template !== undefined) return template;
    template = compile(source, this.options.compile);
    if (this.stringCache.size >= MAX_STRING_CACHE) {
      const oldest = this.stringCache.keys().next().value;
      if (oldest !== undefined) this.stringCache.delete(oldest);
    }
    this.stringCache.set(source, template);
    return template;
  }

  renderString(source: string, data: TemplateData = {}, options: RenderOptions = {}): string {
    const template = this.getOrCompileString(source);
    const renderOptions = this.buildRenderOptions(options);
    return template.render(data, renderOptions);
  }

  async renderStringAsync(
    source: string,
    data: TemplateData = {},
    options: RenderOptions = {}
  ): Promise<string> {
    const template = this.getOrCompileString(source);
    const renderOptions = this.buildRenderOptions(options);
    return template.renderAsync(data, renderOptions);
  }

  compile(source: string): CompiledTemplate {
    return compile(source, this.options.compile);
  }

  registerHelper(name: string, fn: HelperFn | ValueHelper): void {
    this.options.helpers.set(name, fn);
  }

  registerHelpers(helpers: Record<string, HelperFn | ValueHelper>): void {
    for (const [name, fn] of Object.entries(helpers)) {
      this.options.helpers.set(name, fn);
    }
  }

  registerPartial(name: string, source: string): void {
    this.options.partials.set(name, source);
  }

  registerPartials(partials: Record<string, string>): void {
    for (const [name, source] of Object.entries(partials)) {
      this.options.partials.set(name, source);
    }
  }

  clearCache(): void {
    this.cache.clear();
    this.stringCache.clear();
  }

  private async getTemplate(name: string): Promise<CompiledTemplate> {
    const cacheKey = name;

    if (this.options.cache && this.options.maxCacheEntries > 0) {
      const cached = this.cache.get(cacheKey);
      if (cached !== undefined) {
        this.cache.delete(cacheKey);
        this.cache.set(cacheKey, cached);
        return cached;
      }
    }

    const source = await this.loadTemplate(name);
    const template = compile(source, this.options.compile);

    if (this.options.cache) {
      setBoundedTemplateCache(this.cache, cacheKey, template, this.options.maxCacheEntries);
    }

    return template;
  }

  private async loadTemplate(name: string): Promise<string> {
    const ext = extname(name) || this.options.ext;
    const filename = extname(name) ? name : `${name}${ext}`;
    const filepath = resolve(this.options.root, normalize(filename));

    const root = resolve(this.options.root);
    const rootPrefix = root.endsWith(sep) ? root : `${root}${sep}`;
    if (filepath !== root && !filepath.startsWith(rootPrefix)) {
      throw new TemplateError(
        'TEMPLATE_PATH_TRAVERSAL',
        `Template path traversal detected: ${name}`,
        400
      );
    }

    let realRoot: string;
    let realTarget: string;
    try {
      [realRoot, realTarget] = await Promise.all([realpath(root), realpath(filepath)]);
    } catch {
      throw new TemplateError('TEMPLATE_NOT_FOUND', `Template not found: ${name}`, 404);
    }

    const realRootPrefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
    if (realTarget !== realRoot && !realTarget.startsWith(realRootPrefix)) {
      throw new TemplateError(
        'TEMPLATE_PATH_TRAVERSAL',
        `Template path traversal detected: ${name}`,
        400
      );
    }

    try {
      return await readFile(realTarget, 'utf-8');
    } catch {
      throw new TemplateError('TEMPLATE_NOT_FOUND', `Template not found: ${name}`, 404);
    }
  }

  async loadPartials(): Promise<void> {
    if (!this.options.partialsDir) return;

    const root = resolve(this.options.root);
    const rootPrefix = root.endsWith(sep) ? root : `${root}${sep}`;
    const partialsPath = resolve(root, normalize(this.options.partialsDir));

    if (partialsPath !== root && !partialsPath.startsWith(rootPrefix)) {
      throw new TemplateError(
        'TEMPLATE_PATH_TRAVERSAL',
        `Partials directory traversal detected: ${this.options.partialsDir}`,
        400
      );
    }

    let realRoot: string;
    let realPartialsPath: string;
    try {
      [realRoot, realPartialsPath] = await Promise.all([realpath(root), realpath(partialsPath)]);
    } catch (err) {
      if (err instanceof Error && 'code' in err && err.code === 'ENOENT') {
        return;
      }
      throw err;
    }

    const realRootPrefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
    if (realPartialsPath !== realRoot && !realPartialsPath.startsWith(realRootPrefix)) {
      throw new TemplateError(
        'TEMPLATE_PATH_TRAVERSAL',
        `Partials directory traversal detected: ${this.options.partialsDir}`,
        400
      );
    }

    const loaded = new Map<string, string>();
    try {
      const files = await readdir(realPartialsPath);

      for (const file of files) {
        if (!file.endsWith(this.options.ext)) continue;

        const candidate = join(realPartialsPath, file);
        const name = file.slice(0, -this.options.ext.length);
        let source: string;
        try {
          const entryInfo = await lstat(candidate);
          const realCandidate = await realpath(candidate);

          if (realCandidate !== realRoot && !realCandidate.startsWith(realRootPrefix)) {
            throw new TemplateError(
              'TEMPLATE_PATH_TRAVERSAL',
              `Partial path traversal detected: ${file}`,
              400
            );
          }

          if (entryInfo.isSymbolicLink()) {
            const targetInfo = await stat(realCandidate);
            if (!targetInfo.isFile()) continue;
          } else if (!entryInfo.isFile()) {
            continue;
          }

          source = await readFile(realCandidate, 'utf-8');
        } catch (err) {
          if (err instanceof Error && 'code' in err && err.code === 'ENOENT') {
            continue;
          }
          throw err;
        }

        loaded.set(name, source);
      }
    } catch (err) {
      if (err instanceof Error && 'code' in err && err.code === 'ENOENT') {
        return;
      }
      throw err;
    }

    for (const [name, source] of loaded) {
      this.options.partials.set(name, source);
    }
  }

  private buildRenderOptions(options: RenderOptions): RenderOptions {
    const helpers: Record<string, HelperFn | ValueHelper> = {};
    for (const [name, fn] of this.options.helpers) {
      helpers[name] = fn;
    }
    if (options.helpers) {
      Object.assign(helpers, options.helpers);
    }

    const partials: Record<string, string | CompiledTemplate> = {};
    for (const [name, source] of this.options.partials) {
      partials[name] = source;
    }
    if (options.partials) {
      Object.assign(partials, options.partials);
    }

    return {
      ...options,
      helpers,
      partials,
    };
  }

  get root(): string {
    return this.options.root;
  }

  get ext(): string {
    return this.options.ext;
  }
}

function normalizeOptions(options: EngineOptions): NormalizedEngineOptions {
  const root =
    options.root && options.root.length > 0
      ? options.root
      : typeof process !== 'undefined'
        ? process.cwd()
        : '.';
  const ext = options.ext?.startsWith('.')
    ? options.ext
    : `.${options.ext && options.ext.length > 0 ? options.ext : 'html'}`;
  const proc = typeof process !== 'undefined' ? process : undefined;
  const cache = options.cache ?? proc?.env.NODE_ENV === 'production';
  const maxCacheEntries =
    typeof options.maxCacheEntries === 'number' && Number.isFinite(options.maxCacheEntries)
      ? Math.max(0, Math.floor(options.maxCacheEntries))
      : MAX_ADAPTER_CACHE_SIZE;
  const layout = options.layout ?? null;
  const partialsDir = options.partialsDir ?? null;

  const helpers = new Map<string, HelperFn | ValueHelper>(Object.entries(builtinHelpers));
  if (options.helpers) {
    for (const [name, fn] of Object.entries(options.helpers)) {
      helpers.set(name, fn);
    }
  }

  const partials = new Map<string, string>();
  if (options.partials) {
    for (const [name, source] of Object.entries(options.partials)) {
      partials.set(name, source);
    }
  }

  const compile: Required<CompileOptions> = {
    escape: options.compile?.escape ?? true,
    strict: options.compile?.strict ?? false,
    async: options.compile?.async ?? false,
    delimiters: options.compile?.delimiters ?? ['{{', '}}'],
    helpers: options.compile?.helpers ?? {},
    partials: options.compile?.partials ?? {},
  };

  return {
    root,
    ext,
    cache,
    maxCacheEntries,
    layout,
    partialsDir,
    helpers,
    partials,
    compile,
  };
}

export function createEngine(options: EngineOptions = {}): TemplateEngine {
  return new TemplateEngine(options);
}

export function createViewEngine(
  options: EngineOptions = {}
): (
  filepath: string,
  data: TemplateData,
  callback: (err: Error | null, html?: string) => void
) => void {
  const cache = new Map<string, CompiledTemplate>();
  const opts = normalizeOptions(options);

  return (
    filepath: string,
    data: TemplateData,
    callback: (err: Error | null, html?: string) => void
  ): void => {
    void (async () => {
      try {
        // Confine filepath to realpath(opts.root) before caching or reading to block traversal and symlink escapes.
        const resolvedPath = resolveSafeTemplatePath(opts.root, opts.ext, filepath);
        const realTarget = await assertRealTemplatePath(opts.root, resolvedPath, filepath);
        let template: CompiledTemplate | undefined;

        if (opts.cache && opts.maxCacheEntries > 0) {
          const cached = cache.get(realTarget);
          if (cached !== undefined) {
            cache.delete(realTarget);
            cache.set(realTarget, cached);
            template = cached;
          }
        }

        if (template === undefined) {
          const source = await readFile(realTarget, 'utf-8');
          template = compile(source, opts.compile);

          if (opts.cache) {
            setBoundedTemplateCache(cache, realTarget, template, opts.maxCacheEntries);
          }
        }

        const helpers: Record<string, HelperFn | ValueHelper> = {};
        for (const [name, fn] of opts.helpers) {
          helpers[name] = fn;
        }

        const partials: Record<string, string> = {};
        for (const [name, source] of opts.partials) {
          partials[name] = source;
        }

        let result = await template.renderAsync(data, { helpers, partials });

        if (opts.layout) {
          const layoutBaseDir = dirname(realTarget);
          const layoutPath = resolveSafeTemplatePath(layoutBaseDir, opts.ext, opts.layout);
          const realLayout = await assertRealTemplatePath(opts.root, layoutPath, opts.layout);
          const layoutSource = await readFile(realLayout, 'utf-8');
          const layoutTemplate = compile(layoutSource, opts.compile);
          result = await layoutTemplate.renderAsync(
            { ...data, body: result },
            { helpers, partials }
          );
        }

        callback(null, result);
      } catch (err) {
        callback(err as Error);
      }
    })();
  };
}
