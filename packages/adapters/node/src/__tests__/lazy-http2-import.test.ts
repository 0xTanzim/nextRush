import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('lazy node:http2 import', () => {
  const source = readFileSync(new URL('../tls-server.ts', import.meta.url), 'utf8');

  it('does not import node:http2 as a value at module scope', () => {
    const staticValueImport = /^\s*import\s+(?!type\b)[^;]*from\s*['"]node:http2['"]/m;
    expect(source).not.toMatch(staticValueImport);
  });

  it('loads node:http2 only inside createNodeServer', () => {
    expect(source).toMatch(/await import\(['"]node:http2['"]\)/);
  });
});
