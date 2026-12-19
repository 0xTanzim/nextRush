import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  resolveRelativeAdapterPath,
  resolveEngineDefaults,
  resolveLayoutName,
} from '../adapters/engine';
import { resolveSafeTemplatePath } from '../adapters/safe-path';

const ROOT = '/srv/views';

describe('adapter path resolution contracts', () => {
  it('returns an absolute path for engines whose renderFile takes a filesystem path', () => {
    expect(resolveSafeTemplatePath(ROOT, '.ejs', 'page')).toBe('/srv/views/page.ejs');
    expect(resolveSafeTemplatePath(ROOT, '.hbs', 'page')).toBe('/srv/views/page.hbs');
    expect(resolveSafeTemplatePath(ROOT, '.pug', 'nested/page')).toBe('/srv/views/nested/page.pug');
  });

  it('keeps an explicit extension instead of appending a second one', () => {
    expect(resolveSafeTemplatePath(ROOT, '.ejs', 'page.ejs')).toBe('/srv/views/page.ejs');
  });

  it('returns a views-relative path for engines configured with their own loader', () => {
    expect(resolveRelativeAdapterPath(ROOT, '.eta', 'page')).toBe('page.eta');
    expect(resolveRelativeAdapterPath(ROOT, '.njk', 'page')).toBe('page.njk');
    expect(resolveRelativeAdapterPath(ROOT, '.njk', 'nested/page')).toBe('nested/page.njk');
  });

  it('rejects traversal on both resolution shapes', () => {
    for (const resolve of [resolveSafeTemplatePath, resolveRelativeAdapterPath]) {
      expect(() => resolve(ROOT, '.eta', '../../../etc/passwd')).toThrow(
        expect.objectContaining({ code: 'TEMPLATE_PATH_TRAVERSAL' })
      );
    }
  });
});

describe('adapter configuration defaults', () => {
  it('falls back to ./views and the engine extension when unset', () => {
    expect(resolveEngineDefaults({}, '.pug')).toMatchObject({
      root: './views',
      ext: '.pug',
    });
  });

  it('honours an explicit root, extension, and cache flag', () => {
    expect(resolveEngineDefaults({ root: ROOT, ext: '.tpl', cache: false }, '.pug')).toEqual({
      root: ROOT,
      ext: '.tpl',
      cacheEnabled: false,
    });
  });

  it('prefers the per-render layout over the configured one', () => {
    expect(resolveLayoutName({ layout: 'override' }, { layout: 'configured' })).toBe('override');
    expect(resolveLayoutName({}, { layout: 'configured' })).toBe('configured');
    expect(resolveLayoutName({}, {})).toBeUndefined();
  });
});

describe('adapter layout symlink boundary and cache clearing', () => {
  it('blocks symlink layouts escaping views in ejs, eta, and nunjucks and clears ejs engine cache', async () => {
    const base = mkdtempSync(join(tmpdir(), 'nr-tpl-layout-'));
    const viewsDir = join(base, 'views');
    const outsideFile = join(base, 'secret.txt');
    try {
      const { mkdirSync } = await import('node:fs');
      mkdirSync(viewsDir);
      writeFileSync(outsideFile, 'secret');
      writeFileSync(join(viewsDir, 'page.ejs'), 'ok');
      writeFileSync(join(viewsDir, 'page.eta'), 'ok');
      writeFileSync(join(viewsDir, 'page.njk'), 'ok');
      symlinkSync(outsideFile, join(viewsDir, 'escape.ejs'));
      symlinkSync(outsideFile, join(viewsDir, 'escape.eta'));
      symlinkSync(outsideFile, join(viewsDir, 'escape.njk'));

      vi.resetModules();
      const ejsClearCache = vi.fn();
      const ejsRenderFile = vi.fn().mockResolvedValue('body');
      vi.doMock('ejs', () => ({
        render: vi.fn(),
        renderFile: ejsRenderFile,
        compile: vi.fn(),
        clearCache: ejsClearCache,
      }));
      const etaRenderFileAsync = vi.fn().mockResolvedValue('body');
      vi.doMock('eta', () => ({
        Eta: class {
          render = vi.fn();
          renderAsync = vi.fn();
          renderFile = vi.fn();
          renderFileAsync = etaRenderFileAsync;
          loadTemplate = vi.fn();
        },
      }));
      const njkRender = vi.fn().mockReturnValue('body');
      vi.doMock('nunjucks', () => ({
        configure: () => ({
          render: njkRender,
          renderString: vi.fn(),
          addFilter: vi.fn(),
          addGlobal: vi.fn(),
        }),
        render: njkRender,
        renderString: vi.fn(),
      }));

      const { createEjsAdapter } = await import('../adapters/ejs');
      const { createEtaAdapter } = await import('../adapters/eta');
      const { createNunjucksAdapter } = await import('../adapters/nunjucks');

      const ejsAdapter = createEjsAdapter({ root: viewsDir, cache: true });
      await expect(ejsAdapter.renderFile('page', {}, { layout: 'escape' })).rejects.toMatchObject({
        code: 'TEMPLATE_PATH_TRAVERSAL',
      });
      expect(ejsRenderFile).toHaveBeenCalledTimes(1);
      ejsAdapter.clearCache?.();
      expect(ejsClearCache).toHaveBeenCalledOnce();

      const etaAdapter = createEtaAdapter({ root: viewsDir });
      await expect(etaAdapter.renderFile('page', {}, { layout: 'escape' })).rejects.toMatchObject({
        code: 'TEMPLATE_PATH_TRAVERSAL',
      });
      expect(etaRenderFileAsync).toHaveBeenCalledTimes(1);

      const njkAdapter = createNunjucksAdapter({ root: viewsDir });
      await expect(njkAdapter.renderFile('page', {}, { layout: 'escape' })).rejects.toMatchObject({
        code: 'TEMPLATE_PATH_TRAVERSAL',
      });
      expect(njkRender).toHaveBeenCalledTimes(1);
    } finally {
      vi.doUnmock('ejs');
      vi.doUnmock('eta');
      vi.doUnmock('nunjucks');
      vi.resetModules();
      rmSync(base, { recursive: true, force: true });
    }
  });
});
