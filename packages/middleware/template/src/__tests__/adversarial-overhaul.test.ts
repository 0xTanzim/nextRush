import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createBuiltinAdapter } from '../adapters/builtin.js';
import { TemplateEngine } from '../engine.js';
import { TemplateError } from '../errors.js';

describe('Adversarial overhaul — Template symlink escape, path leak & cache bounds (AO-09)', () => {
  it('AO-09a: blocks symlink inside views/ pointing outside root in both TemplateEngine and BuiltinAdapter', async () => {
    const base = await mkdtemp(join(tmpdir(), 'nr-tpl-ao09-'));
    const views = join(base, 'views');
    const secretFile = join(base, 'secret.txt');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(views, { recursive: true });
    await writeFile(secretFile, 'TOP_SECRET_CREDENTIAL', 'utf8');
    await symlink(secretFile, join(views, 'escape.html'));

    try {
      const engine = new TemplateEngine({ root: views });
      await expect(engine.render('escape')).rejects.toMatchObject({
        code: 'TEMPLATE_PATH_TRAVERSAL',
      });

      const adapter = createBuiltinAdapter({ root: views, cache: false });
      await expect(adapter.renderFile('escape', {})).rejects.toMatchObject({
        code: 'TEMPLATE_PATH_TRAVERSAL',
      });
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it('AO-09b: does not leak full internal filesystem path in TEMPLATE_NOT_FOUND error', async () => {
    const base = await mkdtemp(join(tmpdir(), 'nr-tpl-ao09-404-'));
    try {
      const engine = new TemplateEngine({ root: base });
      let caught: Error | undefined;
      try {
        await engine.render('missing-page');
      } catch (err) {
        caught = err as Error;
      }
      expect(caught).toBeInstanceOf(TemplateError);
      expect((caught as TemplateError).code).toBe('TEMPLATE_NOT_FOUND');
      expect(caught?.message).not.toContain(base);
      expect(caught?.message).toContain('missing-page');
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
