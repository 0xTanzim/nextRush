import { describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateBlueprintCitations } from '../validate-blueprint-citations.ts';

describe('validate-blueprint-citations', () => {
  it('reports unresolved repository file and symbol citations in ADRs and RFCs', () => {
    const root = mkdtempSync(join(tmpdir(), 'nr-blueprint-citations-'));
    try {
      mkdirSync(join(root, 'docs/adr'), { recursive: true });
      mkdirSync(join(root, 'docs/RFC'), { recursive: true });
      mkdirSync(join(root, 'packages/router/src'), { recursive: true });
      writeFileSync(join(root, 'packages/router/src/router.ts'), 'export function createRouter() {}\n');
      writeFileSync(
        join(root, 'docs/adr/ADR-0001.md'),
        '`packages/router/src/router.ts#createRouter` and `packages/router/src/missing.ts`\n'
      );
      writeFileSync(join(root, 'docs/RFC/001.md'), '[router](../../packages/router/src/router.ts#missingSymbol)\n');

      expect(validateBlueprintCitations(root)).toEqual([
        expect.objectContaining({ citation: 'packages/router/src/missing.ts' }),
        expect.objectContaining({ citation: '../../packages/router/src/router.ts#missingSymbol' }),
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('strips query parameters from markdown file links and validates $-prefixed symbol citations', () => {
    const root = mkdtempSync(join(tmpdir(), 'nr-blueprint-citations-query-'));
    try {
      mkdirSync(join(root, 'docs/adr'), { recursive: true });
      mkdirSync(join(root, 'packages/router/src'), { recursive: true });
      writeFileSync(join(root, 'packages/router/src/router.ts'), 'export const $internal = 1;\n');
      writeFileSync(
        join(root, 'docs/adr/ADR-0002.md'),
        '[router](../../packages/router/src/router.ts?plain=1#$internal)\n'
      );
      expect(validateBlueprintCitations(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
