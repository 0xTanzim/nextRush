import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBuiltinAdapter } from '../adapters/builtin';
import { resolveSafeTemplatePath } from '../adapters/safe-path';

describe('template safe-path segment-level traversal checks', () => {
  const root = '/srv/views';

  it('allows legitimate filenames containing double dots inside a segment', () => {
    expect(resolveSafeTemplatePath(root, '.html', 'v1..v2.html')).toBe('/srv/views/v1..v2.html');
    expect(resolveSafeTemplatePath(root, '.html', 'plain')).toBe('/srv/views/plain.html');
    expect(resolveSafeTemplatePath(root, '.pdf', 'report..v2.pdf')).toBe('/srv/views/report..v2.pdf');
    expect(resolveSafeTemplatePath(root, '.html', 'releases..v1/report..v2.html')).toBe(
      '/srv/views/releases..v1/report..v2.html'
    );
  });

  it('blocks raw, nested, backslash, and encoded parent-directory traversal segments', () => {
    const attacks = [
      '../secret',
      'a/../b',
      'a/..',
      '..\\secret',
      'subdir/..\\../secret',
      '..%2Fsecret',
      '%2e%2e/secret',
      '%252e%252e/secret',
      '/etc/passwd',
    ];
    for (const attack of attacks) {
      expect(() => resolveSafeTemplatePath(root, '.html', attack)).toThrow(
        expect.objectContaining({ code: 'TEMPLATE_PATH_TRAVERSAL' })
      );
    }
  });

  describe('builtin adapter integration', () => {
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'nr-tpl-dots-'));
      mkdirSync(join(dir, 'releases..v1'), { recursive: true });
      writeFileSync(join(dir, 'v1..v2.html'), 'diff:{{label}}');
      writeFileSync(join(dir, 'releases..v1', 'report..v2.html'), 'report:{{label}}');
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('renders templates with double dots inside filenames', async () => {
      const adapter = createBuiltinAdapter({ root: dir, ext: '.html', cache: false });
      await expect(adapter.renderFile('v1..v2.html', { label: 'ok' })).resolves.toBe('diff:ok');
      await expect(
        adapter.renderFile('releases..v1/report..v2.html', { label: 'ok' })
      ).resolves.toBe('report:ok');
    });

    it('blocks traversal attempts with TEMPLATE_PATH_TRAVERSAL', async () => {
      const adapter = createBuiltinAdapter({ root: dir, ext: '.html', cache: false });
      for (const attack of ['../secret', 'a/../v1..v2', '..\\secret', '%2e%2e/secret']) {
        await expect(adapter.renderFile(attack, {})).rejects.toMatchObject({
          code: 'TEMPLATE_PATH_TRAVERSAL',
        });
      }
    });
  });
});
