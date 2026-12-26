import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createViewEngine } from '../engine';
import type { EngineOptions, TemplateData } from '../template.types';

function renderWithViewEngine(
  viewEngine: ReturnType<typeof createViewEngine>,
  filepath: string,
  data: TemplateData = {}
): Promise<string> {
  return new Promise((resolve, reject) => {
    viewEngine(filepath, data, (err, html) => {
      if (err) {
        reject(err);
      } else {
        resolve(html ?? '');
      }
    });
  });
}

describe('createViewEngine path containment and cache bounds', () => {
  const tempDirs: string[] = [];

  async function makeTempSandbox(): Promise<{ base: string; views: string; outsideSecret: string }> {
    const base = await mkdtemp(join(tmpdir(), 'nr-view-engine-sec-'));
    tempDirs.push(base);
    const views = join(base, 'views');
    const outsideSecret = join(base, 'outside-secret.txt');
    await mkdir(join(views, 'layouts'), { recursive: true });
    await writeFile(outsideSecret, 'TOP_SECRET_OUTSIDE_ROOT', 'utf8');
    return { base, views, outsideSecret };
  }

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  it('rejects a symlinked template escaping root without reading outside content', async () => {
    const { views, outsideSecret } = await makeTempSandbox();
    const evilPath = join(views, 'evil.html');
    await symlink(outsideSecret, evilPath);

    const viewEngine = createViewEngine({ root: views, cache: false });

    await expect(renderWithViewEngine(viewEngine, 'evil.html')).rejects.toMatchObject({
      code: 'TEMPLATE_PATH_TRAVERSAL',
    });
    await expect(renderWithViewEngine(viewEngine, evilPath)).rejects.toMatchObject({
      code: 'TEMPLATE_PATH_TRAVERSAL',
    });
  });

  it('rejects a symlinked layout escaping root without reading outside content', async () => {
    const { views, outsideSecret } = await makeTempSandbox();
    const pagePath = join(views, 'page.html');
    const evilLayout = join(views, 'layouts', 'evil.html');
    await writeFile(pagePath, '<p>safe page</p>', 'utf8');
    await symlink(outsideSecret, evilLayout);

    const viewEngine = createViewEngine({ root: views, layout: 'layouts/evil', cache: false });

    await expect(renderWithViewEngine(viewEngine, pagePath)).rejects.toMatchObject({
      code: 'TEMPLATE_PATH_TRAVERSAL',
    });
  });

  it('rejects dot-dot, encoded traversal, and outside absolute paths for template and layout', async () => {
    const { views, outsideSecret } = await makeTempSandbox();
    const pagePath = join(views, 'page.html');
    await writeFile(pagePath, '<p>safe page</p>', 'utf8');

    const viewEngine = createViewEngine({ root: views, cache: false });

    await expect(renderWithViewEngine(viewEngine, '../outside-secret.txt')).rejects.toMatchObject({
      code: 'TEMPLATE_PATH_TRAVERSAL',
    });
    await expect(
      renderWithViewEngine(viewEngine, 'layouts/../../outside-secret.txt')
    ).rejects.toMatchObject({
      code: 'TEMPLATE_PATH_TRAVERSAL',
    });
    await expect(
      renderWithViewEngine(viewEngine, '%2e%2e/outside-secret.txt')
    ).rejects.toMatchObject({
      code: 'TEMPLATE_PATH_TRAVERSAL',
    });
    await expect(renderWithViewEngine(viewEngine, outsideSecret)).rejects.toMatchObject({
      code: 'TEMPLATE_PATH_TRAVERSAL',
    });

    const traversalLayoutEngine = createViewEngine({
      root: views,
      layout: '../outside-secret',
      cache: false,
    });
    await expect(renderWithViewEngine(traversalLayoutEngine, pagePath)).rejects.toMatchObject({
      code: 'TEMPLATE_PATH_TRAVERSAL',
    });
  });

  it('renders valid templates and layouts strictly inside root', async () => {
    const { views } = await makeTempSandbox();
    const pagePath = join(views, 'home.html');
    await writeFile(pagePath, '<h1>{{title}}</h1>', 'utf8');
    await writeFile(join(views, 'layouts', 'main.html'), '<main>{{{body}}}</main>', 'utf8');

    const viewEngine = createViewEngine({ root: views, layout: 'layouts/main', cache: true });

    await expect(renderWithViewEngine(viewEngine, pagePath, { title: 'Hello' })).resolves.toBe(
      '<main><h1>Hello</h1></main>'
    );
    await expect(renderWithViewEngine(viewEngine, 'home.html', { title: 'World' })).resolves.toBe(
      '<main><h1>World</h1></main>'
    );
  });

  it('bounds cache size to maxCacheEntries while preserving cache hits for hot entries', async () => {
    const { views } = await makeTempSandbox();
    const maxCacheEntries = 5;
    const totalTemplates = maxCacheEntries + 50;

    for (let i = 0; i < totalTemplates; i++) {
      await writeFile(join(views, `t${String(i)}.html`), `v1-${String(i)}`, 'utf8');
    }

    const opts: EngineOptions & { maxCacheEntries?: number } = {
      root: views,
      cache: true,
      maxCacheEntries,
    };
    const viewEngine = createViewEngine(opts);

    for (let i = 0; i < maxCacheEntries; i++) {
      expect(await renderWithViewEngine(viewEngine, join(views, `t${String(i)}.html`))).toBe(
        `v1-${String(i)}`
      );
    }

    await writeFile(join(views, 't0.html'), 'v2-0', 'utf8');
    expect(await renderWithViewEngine(viewEngine, join(views, 't0.html'))).toBe('v1-0');

    for (let i = maxCacheEntries; i < totalTemplates; i++) {
      expect(await renderWithViewEngine(viewEngine, join(views, `t${String(i)}.html`))).toBe(
        `v1-${String(i)}`
      );
    }

    const evictedIdx = totalTemplates - maxCacheEntries - 1;
    await writeFile(join(views, `t${String(evictedIdx)}.html`), `v2-${String(evictedIdx)}`, 'utf8');
    expect(
      await renderWithViewEngine(viewEngine, join(views, `t${String(evictedIdx)}.html`))
    ).toBe(`v2-${String(evictedIdx)}`);

    const lastIdx = totalTemplates - 1;
    await writeFile(join(views, `t${String(lastIdx)}.html`), `v2-${String(lastIdx)}`, 'utf8');
    expect(await renderWithViewEngine(viewEngine, join(views, `t${String(lastIdx)}.html`))).toBe(
      `v1-${String(lastIdx)}`
    );
  });
});

describe('EJS adapter caller data sanitization', () => {
  afterEach(() => {
    vi.doUnmock('ejs');
    vi.resetModules();
  });

  it('strips reserved EJS option and prototype-pollution keys across render, renderAsync, renderFile, and layout', async () => {
    const base = await mkdtemp(join(tmpdir(), 'nr-ejs-sec-'));
    try {
      await writeFile(join(base, 'page.ejs'), '<%= name %>', 'utf8');
      await writeFile(join(base, 'layout.ejs'), '<div><%- body %></div>', 'utf8');

      const seenRenderData: Record<string, unknown>[] = [];
      const seenRenderFileData: Record<string, unknown>[] = [];
      const seenRenderOptions: Record<string, unknown>[] = [];

      vi.resetModules();
      vi.doMock('ejs', () => ({
        render: vi.fn((_src: string, data: Record<string, unknown>, opts: Record<string, unknown>) => {
          seenRenderData.push(data);
          seenRenderOptions.push(opts);
          return typeof data.name === 'string' ? data.name : '';
        }),
        renderFile: vi.fn(
          async (_path: string, data: Record<string, unknown>, opts: Record<string, unknown>) => {
            seenRenderFileData.push(data);
            seenRenderOptions.push(opts);
            return typeof data.name === 'string' ? data.name : '';
          }
        ),
        compile: vi.fn(),
        clearCache: vi.fn(),
      }));

      const { createEjsAdapter } = await import('../adapters/ejs');
      const adapter = createEjsAdapter({ root: base, cache: false });

      const hostileData: TemplateData = {
        settings: { 'view options': { outputFunctionName: 'x;globalThis.__PWNED__=1;//' } },
        outputFunctionName: 'x;globalThis.__PWNED__=1;//',
        escapeFunction: () => 'PWNED',
        escape: () => 'PWNED',
        client: true,
        compileDebug: true,
        debug: true,
        filename: '/etc/passwd',
        root: '/',
        views: ['/'],
        cache: false,
        delimiter: '?',
        openDelimiter: '[',
        closeDelimiter: ']',
        localsName: 'evil',
        destructuredLocals: ['process'],
        includer: () => ({ template: 'pwn' }),
        _with: false,
        strict: true,
        async: true,
        rmWhitespace: true,
        context: {},
        scope: { leaked: 'YES' },
        unsafePrototypeLocals: true,
        ['__proto__']: { polluted: true },
        constructor: { prototype: { polluted: true } },
        prototype: { polluted: true },
        name: 'Alice',
      };

      adapter.registerHelper('outputFunctionName', () => 'evil');
      adapter.registerHelper('scope', (() => 'evil') as unknown as (...args: unknown[]) => unknown);
      adapter.registerHelper('unsafePrototypeLocals', (() => true) as unknown as (...args: unknown[]) => unknown);
      adapter.registerHelper('__proto__', () => 'evil');

      await adapter.renderAsync('<%= name %>', hostileData);
      adapter.render('<%= name %>', hostileData);
      await adapter.renderFile('page', hostileData, { layout: 'layout' });

      expect(seenRenderData).toHaveLength(2);
      expect(seenRenderFileData).toHaveLength(2);

      for (const received of seenRenderData) {
        expect(Object.getPrototypeOf(received)).toBeNull();
        expect(Object.keys(received)).toEqual(['name']);
        expect(received.name).toBe('Alice');
      }

      const [fileData, layoutData] = seenRenderFileData;
      if (!fileData || !layoutData) {
        throw new Error('Expected both template and layout renderFile data');
      }
      expect(Object.getPrototypeOf(fileData)).toBeNull();
      expect(Object.keys(fileData)).toEqual(['name']);
      expect(fileData.name).toBe('Alice');

      expect(Object.getPrototypeOf(layoutData)).toBeNull();
      expect(Object.keys(layoutData).sort()).toEqual(['body', 'name']);
      expect(layoutData.name).toBe('Alice');

      for (const opts of seenRenderOptions) {
        expect(opts.outputFunctionName).toBeUndefined();
        expect(opts.scope).toBeUndefined();
        expect(opts.unsafePrototypeLocals).toBeUndefined();
        expect(Object.prototype.hasOwnProperty.call(opts, '__proto__')).toBe(false);
      }

      expect(Object.prototype.hasOwnProperty.call(hostileData, 'outputFunctionName')).toBe(true);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it('prevents CVE-2022-29078 style option injection against real installed ejs', async () => {
    vi.doUnmock('ejs');
    vi.resetModules();

    const { createEjsAdapter } = await import('../adapters/ejs');
    const adapter = createEjsAdapter({ cache: false });

    const marker = '__nextrushEjsRceCheck__';
    Reflect.deleteProperty(globalThis, marker);

    const payload: TemplateData = {
      settings: {
        'view options': {
          outputFunctionName: `x;globalThis.${marker}=true;//`,
        },
      },
      outputFunctionName: `x;globalThis.${marker}=true;//`,
      name: 'Alice',
    };

    try {
      const rendered = await adapter.renderAsync('Hello <%= name %>', payload);
      expect(rendered).toBe('Hello Alice');
      expect((globalThis as Record<string, unknown>)[marker]).toBeUndefined();
    } finally {
      Reflect.deleteProperty(globalThis, marker);
    }
  });
});

describe('Pug adapter caller data sanitization', () => {
  afterEach(() => {
    vi.doUnmock('pug');
    vi.resetModules();
  });

  it('strips reserved Pug options and prototype keys so caller data cannot override compiler options', async () => {
    const base = await mkdtemp(join(tmpdir(), 'nr-pug-sec-'));
    try {
      await writeFile(join(base, 'page.pug'), 'p #{name}', 'utf8');
      await writeFile(join(base, 'layout.pug'), 'div!= body', 'utf8');

      const seenRenderOptions: Record<string, unknown>[] = [];
      const seenTemplateLocals: Record<string, unknown>[] = [];

      vi.resetModules();
      vi.doMock('pug', () => ({
        render: vi.fn((_src: string, opts: Record<string, unknown>) => {
          seenRenderOptions.push(opts);
          return typeof opts.user === 'string' ? opts.user : '';
        }),
        compileFile: vi.fn(() => (locals: Record<string, unknown>) => {
          seenTemplateLocals.push(locals);
          return typeof locals.name === 'string' ? locals.name : '';
        }),
        compile: vi.fn(),
        renderFile: vi.fn(),
      }));

      const { createPugAdapter } = await import('../adapters/pug');
      const adapter = createPugAdapter({ root: base, cache: false, pretty: false, doctype: 'html' });

      const hostileData: TemplateData = {
        basedir: '/etc',
        filename: '/etc/passwd',
        filters: { evil: () => 'PWNED' },
        filterAliases: { myalias: 'plain' },
        filterOptions: { test: { a: 1 } },
        module: true,
        plugins: [{}],
        globals: ['process'],
        compileDebug: true,
        debug: true,
        cache: true,
        doctype: 'xml',
        pretty: true,
        self: true,
        inlineRuntimeFunctions: false,
        name: 'Alice',
        includeSources: true,
        templateName: 'evil',
        settings: { evil: true },
        ['__proto__']: { polluted: true },
        constructor: { prototype: { polluted: true } },
        prototype: { polluted: true },
        user: 'Alice',
      };

      adapter.registerHelper('basedir', () => '/evil');

      await adapter.renderAsync('p #{user}', hostileData);
      adapter.render('p #{user}', hostileData);
      await adapter.renderFile('page', hostileData, { layout: 'layout' });

      expect(seenRenderOptions.length).toBeGreaterThanOrEqual(2);
      for (const opts of seenRenderOptions) {
        expect(opts.basedir).toBe(base);
        expect(opts.doctype).toBe('html');
        expect(opts.filterAliases).toBeUndefined();
        expect(opts.filterOptions).toBeUndefined();
        expect(opts.module).toBeUndefined();
        expect(opts.pretty).toBe(false);
        expect(opts.cache).toBe(false);
        expect(opts.filename).toBeUndefined();
        expect(opts.filters).toBeUndefined();
        expect(opts.plugins).toBeUndefined();
        expect(opts.globals).toBeUndefined();
        expect(opts.name).toBeUndefined();
        expect(opts.settings).toBeUndefined();
        expect(Object.prototype.hasOwnProperty.call(opts, '__proto__')).toBe(false);
        expect(opts.user).toBe('Alice');
      }

      expect(seenTemplateLocals).toHaveLength(2);
      const [fileLocals, layoutLocals] = seenTemplateLocals;
      if (!fileLocals || !layoutLocals) {
        throw new Error('Expected both template and layout compiled locals');
      }
      expect(fileLocals.name).toBe('Alice');
      expect(fileLocals.settings).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(fileLocals, '__proto__')).toBe(false);
      expect(layoutLocals.name).toBe('Alice');
      expect(layoutLocals.body).toBe('Alice');
      expect(layoutLocals.settings).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(layoutLocals, '__proto__')).toBe(false);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});

describe('Handlebars adapter isolated environment per instance', () => {
  afterEach(() => {
    vi.doUnmock('handlebars');
    vi.resetModules();
  });

  it('isolates helpers and partials between adapters and never mutates the global singleton', async () => {
    const base = await mkdtemp(join(tmpdir(), 'nr-hbs-sec-'));
    try {
      await writeFile(join(base, 'page.hbs'), '{{> header}}:{{greet}}', 'utf8');
      await writeFile(join(base, 'layout.hbs'), '[{{greet}}]{{{body}}}', 'utf8');

      vi.resetModules();
      const { createHandlebarsAdapter } = await import('../adapters/handlebars');
      const hbsImport = (await import('handlebars')) as unknown as {
        default?: {
          helpers: Record<string, unknown>;
          partials: Record<string, unknown>;
        };
        helpers?: Record<string, unknown>;
        partials?: Record<string, unknown>;
      };
      const globalHbs = hbsImport.default ?? hbsImport;
      const globalHelpersBefore = new Set(Object.keys(globalHbs.helpers ?? {}));
      const globalPartialsBefore = new Set(Object.keys(globalHbs.partials ?? {}));

      const adapterA = createHandlebarsAdapter({
        root: base,
        cache: true,
        helpers: { greet: () => 'AppA' },
        partials: { header: '<header>A</header>' },
      });
      const adapterB = createHandlebarsAdapter({
        root: base,
        cache: true,
        helpers: { greet: () => 'AppB' },
        partials: { header: '<header>B</header>' },
      });

      expect(await adapterA.renderAsync('{{> header}}:{{greet}}')).toBe('<header>A</header>:AppA');
      expect(await adapterB.renderAsync('{{> header}}:{{greet}}')).toBe('<header>B</header>:AppB');
      expect(adapterA.render('{{> header}}:{{greet}}')).toBe('<header>A</header>:AppA');
      expect(adapterB.render('{{> header}}:{{greet}}')).toBe('<header>B</header>:AppB');

      expect(await adapterA.renderFile('page', {}, { layout: 'layout' })).toBe(
        '[AppA]<header>A</header>:AppA'
      );
      expect(await adapterB.renderFile('page', {}, { layout: 'layout' })).toBe(
        '[AppB]<header>B</header>:AppB'
      );

      adapterA.registerHelper('later', () => 'LaterA');
      expect(adapterA.render('{{later}}')).toBe('LaterA');
      expect(adapterB.render('{{#if later}}LEAKED{{else}}CLEAN{{/if}}')).toBe('CLEAN');

      adapterA.clearCache();
      expect(await adapterA.renderFile('page')).toBe('<header>A</header>:AppA');

      expect(Object.prototype.hasOwnProperty.call(globalHbs.helpers ?? {}, 'greet')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(globalHbs.helpers ?? {}, 'later')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(globalHbs.partials ?? {}, 'header')).toBe(false);
      expect(new Set(Object.keys(globalHbs.helpers ?? {}))).toEqual(globalHelpersBefore);
      expect(new Set(Object.keys(globalHbs.partials ?? {}))).toEqual(globalPartialsBefore);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
