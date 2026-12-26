import * as fsp from 'node:fs/promises';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { TemplateEngine } from '../engine';

vi.mock('node:fs/promises', async () => {
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  return { ...actual, readFile: vi.fn(actual.readFile) };
});

describe('TemplateEngine.loadPartials symlink containment', () => {
  it('rejects a symlinked partials directory pointing outside root', async () => {
    const base = await mkdtemp(join(tmpdir(), 'nr-tpl-partial-dir-'));
    const views = join(base, 'views');
    const outsidePartials = join(base, 'outside-partials');
    try {
      await mkdir(views, { recursive: true });
      await mkdir(outsidePartials, { recursive: true });
      await writeFile(join(outsidePartials, 'secret.html'), 'SECRET_PARTIAL', 'utf8');
      await symlink(outsidePartials, join(views, 'partials'));

      const engine = new TemplateEngine({ root: views, partialsDir: 'partials' });
      await expect(engine.loadPartials()).rejects.toMatchObject({
        code: 'TEMPLATE_PATH_TRAVERSAL',
      });
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it('rejects a symlinked partial file inside partialsDir pointing outside root', async () => {
    const base = await mkdtemp(join(tmpdir(), 'nr-tpl-partial-file-'));
    const views = join(base, 'views');
    const partials = join(views, 'partials');
    const secretFile = join(base, 'secret.txt');
    try {
      await mkdir(partials, { recursive: true });
      await writeFile(secretFile, 'TOP_SECRET_DATA', 'utf8');
      await writeFile(join(partials, 'safe.html'), '<b>safe</b>', 'utf8');
      await symlink(secretFile, join(partials, 'escape.html'));

      const engine = new TemplateEngine({ root: views, partialsDir: 'partials' });
      await expect(engine.loadPartials()).rejects.toMatchObject({
        code: 'TEMPLATE_PATH_TRAVERSAL',
      });
      expect(engine.renderString('{{> escape}}')).not.toContain('TOP_SECRET_DATA');
      expect(engine.renderString('{{> safe}}')).toBe('');
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it('skips a partial file that disappears before readFile without dropping sibling partials', async () => {
    const base = await mkdtemp(join(tmpdir(), 'nr-tpl-partial-race-'));
    const views = join(base, 'views');
    const partials = join(views, 'partials');
    try {
      await mkdir(partials, { recursive: true });
      await writeFile(join(partials, 'alpha.html'), '<b>alpha</b>', 'utf8');
      await writeFile(join(partials, 'vanish.html'), '<b>gone</b>', 'utf8');

      const actualFs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
      const readMock = vi.mocked(fsp.readFile);
      readMock.mockImplementation(async (p, enc) => {
        const pathStr = typeof p === 'string' ? p : p instanceof URL ? p.href : String(p as Uint8Array);
        if (pathStr.endsWith('vanish.html')) {
          const err = new Error('vanished') as NodeJS.ErrnoException;
          err.code = 'ENOENT';
          throw err;
        }
        return actualFs.readFile(p, enc);
      });

      try {
        const engine = new TemplateEngine({ root: views, partialsDir: 'partials' });
        await expect(engine.loadPartials()).resolves.toBeUndefined();
        expect(engine.renderString('{{> alpha}}')).toBe('<b>alpha</b>');
        expect(engine.renderString('{{> vanish}}')).toBe('');
      } finally {
        readMock.mockImplementation(actualFs.readFile);
      }
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it('loads legitimate partials inside root and skips missing partialsDir without throwing', async () => {
    const base = await mkdtemp(join(tmpdir(), 'nr-tpl-partial-ok-'));
    const views = join(base, 'views');
    const partials = join(views, 'partials');
    try {
      await mkdir(partials, { recursive: true });
      await writeFile(join(partials, 'header.html'), '<h1>{{title}}</h1>', 'utf8');

      const engine = new TemplateEngine({ root: views, partialsDir: 'partials' });
      await engine.loadPartials();
      expect(engine.renderString('{{> header}}', { title: 'Hello' })).toBe('<h1>Hello</h1>');

      const missing = new TemplateEngine({ root: views, partialsDir: 'does-not-exist' });
      await expect(missing.loadPartials()).resolves.toBeUndefined();
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it('handles filesystem root "/" without double-separator false rejection', async () => {
    const base = await mkdtemp(join(tmpdir(), 'nr-tpl-root-slash-'));
    const partialsDir = base.replace(/^\/+/, '');
    try {
      await writeFile(join(base, 'badge.html'), '<span>ok</span>', 'utf8');
      const engine = new TemplateEngine({ root: '/', partialsDir });
      await expect(engine.loadPartials()).resolves.toBeUndefined();
      expect(engine.renderString('{{> badge}}')).toBe('<span>ok</span>');
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
