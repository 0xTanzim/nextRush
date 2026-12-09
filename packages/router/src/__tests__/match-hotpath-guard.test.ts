import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '..');

const MATCH_SOURCES = ['matching.ts', 'match-route.ts', 'find-node.ts'] as const;

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

function readCode(file: string): string {
  return stripComments(readFileSync(join(SRC, file), 'utf-8'));
}

describe('HP-18 — router match path stays free of the removed deopt patterns', () => {
  it.each(MATCH_SOURCES)('%s contains no backtrack Reflect.deleteProperty', (file) => {
    expect(readCode(file)).not.toContain('Reflect.deleteProperty');
  });

  it.each(MATCH_SOURCES)('%s contains no Object.keys post-match loop', (file) => {
    expect(readCode(file)).not.toContain('Object.keys');
  });

  it('actually scanned real, non-empty match sources (guard is not vacuous)', () => {
    for (const file of MATCH_SOURCES) {
      const code = readCode(file);
      expect(code.length).toBeGreaterThan(200);
      expect(code).toContain('export function');
    }
  });
});
