import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

describe('dev-CLI discovery (post-postinstall-removal)', () => {
  it('nextrush declares no install-time lifecycle script', async () => {
    const pkgJsonUrl = new URL('../../package.json', import.meta.url);
    const pkg = JSON.parse(await readFile(pkgJsonUrl, 'utf8')) as {
      scripts?: Record<string, string>;
      files?: string[];
    };

    expect(pkg.scripts?.postinstall).toBeUndefined();
    expect(pkg.scripts?.preinstall).toBeUndefined();
    expect(pkg.scripts?.install).toBeUndefined();
    expect(pkg.files).not.toContain('scripts');
  });
});
