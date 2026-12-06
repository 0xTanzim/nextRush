import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import * as nextrushApi from '../index.js';

describe('README documents only symbols present in the locked runtime surface', () => {
  it('every symbol named in an `import { ... } from \'nextrush\'` statement is a real export', async () => {
    const readmeUrl = new URL('../../README.md', import.meta.url);
    const readme = await readFile(readmeUrl, 'utf8');
    const actualExports = new Set(Object.keys(nextrushApi));

    const importStatementPattern = /import\s*\{([^}]+)\}\s*from\s*'nextrush'/g;
    const undocumentedButClaimed: string[] = [];

    for (const match of readme.matchAll(importStatementPattern)) {
      const captured = match[1];
      if (!captured) continue;

      const names = captured
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean)
        .map((n) => n.replace(/^type\s+/, '').split(/\s+as\s+/)[0]?.trim() ?? n);

      for (const name of names) {
        if (!actualExports.has(name)) {
          undocumentedButClaimed.push(name);
        }
      }
    }

    expect(undocumentedButClaimed).toEqual([]);
  });

  it('does not reference the removed catchAsync export as a current feature', async () => {
    const readmeUrl = new URL('../../README.md', import.meta.url);
    const readme = await readFile(readmeUrl, 'utf8');
    expect(readme).not.toMatch(/catchAsync/);
  });

  it('does not document a VERSION export (intentionally omitted for edge-runtime compatibility)', async () => {
    const readmeUrl = new URL('../../README.md', import.meta.url);
    const readme = await readFile(readmeUrl, 'utf8');
    expect(readme).not.toMatch(/\bVERSION\b/);
  });
});
