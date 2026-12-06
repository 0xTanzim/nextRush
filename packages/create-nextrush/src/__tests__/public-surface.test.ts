import { describe, expect, it } from 'vitest';

describe('Public API surface (CLI entry point — no library exports)', () => {
  it('exports nothing — this package is consumed only as a binary', async () => {
    const indexSource = await import('node:fs/promises').then((fs) =>
      fs.readFile(new URL('../index.ts', import.meta.url), 'utf-8')
    );

    expect(indexSource).not.toMatch(/^export\s/m);
  });
});
