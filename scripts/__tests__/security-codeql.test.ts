import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('scripts/security-codeql.ts cross-platform guards', () => {
  it('resolves binaries without Unix-only which so Windows hosts work', () => {
    const src = readFileSync(resolve(import.meta.dir, '../security-codeql.ts'), 'utf8');
    expect(src).not.toMatch(/spawnSync\(\s*['"]which['"]/);
    expect(src).toContain('Bun.which');
  });
});
