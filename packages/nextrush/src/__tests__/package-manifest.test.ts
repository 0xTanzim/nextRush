import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

describe('nextrush package manifest', () => {
  it('declares a nextrush bin pointing to a shipped, shebang-prefixed launcher', async () => {
    const pkgJsonUrl = new URL('../../package.json', import.meta.url);
    const pkg = JSON.parse(await readFile(pkgJsonUrl, 'utf8')) as {
      readonly name?: unknown;
      readonly bin?: unknown;
      readonly files?: readonly string[];
    };

    expect(pkg.name).toBe('nextrush');

    const binMap = pkg.bin as Record<string, unknown>;
    expect(binMap.nextrush).toBe('./bin/nextrush.js');

    expect(pkg.files).toContain('bin');

    const binFileUrl = new URL('../../bin/nextrush.js', import.meta.url);
    const firstLine = (await readFile(binFileUrl, 'utf8')).split('\n')[0] ?? '';
    expect(firstLine.trim()).toBe('#!/usr/bin/env node');
  });
});
