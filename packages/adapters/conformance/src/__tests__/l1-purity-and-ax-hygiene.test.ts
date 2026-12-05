/**
 * Maintainer AX Gate: L1 Import Purity & Single-Source Symbol Contract.
 *
 * Mechanically enforces:
 * 1. Zero static `node:*` imports in `L1` portable packages (`core`, `router`,
 *    `stream`, and Edge-safe middlewares).
 * 2. Zero duplicate `Symbol.for('nr.th')` or `function hdrBit(` definitions
 *    outside `packages/types/src/trusted-headers.ts`.
 * 3. Positive-control self-tests proving the scanner catches real violations.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..', '..', '..');

const L1_PORTABLE_DIRS = [
  'packages/core/src',
  'packages/router/src',
  'packages/stream/src',
  'packages/middleware/cors/src',
  'packages/middleware/helmet/src',
  'packages/middleware/timer/src',
  'packages/middleware/request-id/src',
  'packages/middleware/rate-limit/src',
  'packages/middleware/validation/src',
  'packages/middleware/csrf/src',
  'packages/middleware/security/src',
  'packages/middleware/cookies/src',
] as const;

const SYMBOL_SCAN_DIRS = [
  'packages/runtime/src',
  'packages/adapters/node/src',
  'packages/adapters/bun/src',
  'packages/adapters/deno/src',
  'packages/adapters/edge/src',
  'packages/middleware/cors/src',
  'packages/middleware/helmet/src',
  'packages/middleware/timer/src',
  'packages/middleware/request-id/src',
  'packages/middleware/rate-limit/src',
] as const;

const STATIC_NODE_IMPORT_RE = /^\s*import\s+(?:type\s+)?[\s\S]*?from\s+['"]node:[^'"]+['"]/gm;
const DUP_NR_TH_RE = /Symbol\.for\(\s*['"]nr\.th['"]\s*\)/;
const DUP_HDR_BIT_RE = /function\s+hdrBit\s*\(/;
const DECORATIVE_BANNER_RE = /^\s*\/\/\s*[=\-*]{6,}/gm;

const COMMENT_HYGIENE_DIRS = [
  'packages/types/src',
  'packages/stream/src',
  'packages/middleware/csrf/src',
  'packages/middleware/cookies/src',
  'packages/middleware/security/src',
  'packages/middleware/logger/src',
  'packages/middleware/health/src',
  'packages/middleware/openapi/src',
  'packages/extensions/events/src',
  'packages/middleware/template/src',
  'packages/extensions/websocket/src',
  'packages/interop/express-bridge/src',
  'packages/class/src',
  'packages/di/src',
] as const;

function collectTsFiles(dirPath: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dirPath)) {
    if (entry === '__tests__' || entry === 'dist' || entry === 'node_modules') continue;
    const full = join(dirPath, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectTsFiles(full));
    } else if (entry.endsWith('.ts') && !entry.endsWith('.test.ts')) {
      out.push(full);
    }
  }
  return out;
}

export function findStaticNodeImportViolations(source: string): string[] {
  const matches = source.match(STATIC_NODE_IMPORT_RE);
  return matches ?? [];
}

export function findDuplicateSymbolViolations(source: string): string[] {
  const hits: string[] = [];
  if (DUP_NR_TH_RE.test(source)) hits.push("duplicate Symbol.for('nr.th')");
  if (DUP_HDR_BIT_RE.test(source)) hits.push('duplicate function hdrBit(');
  return hits;
}

export function findDecorativeBannerViolations(source: string): string[] {
  return source.match(DECORATIVE_BANNER_RE) ?? [];
}

describe('Maintainer AX Gate: L1 purity & single-source contracts', () => {
  it('positive control: scanner catches synthetic node:* import and duplicate nr.th/hdrBit', () => {
    expect(
      findStaticNodeImportViolations("import { readFileSync } from 'node:fs';\nexport const x = 1;").length,
    ).toBe(1);
    expect(
      findDuplicateSymbolViolations("const S = Symbol.for('nr.th');\nfunction hdrBit(f: string) { return 1; }"),
    ).toEqual(["duplicate Symbol.for('nr.th')", 'duplicate function hdrBit(']);
  });

  it('negative control: L1 portable packages have zero static node:* imports', () => {
    const violations: string[] = [];
    for (const relDir of L1_PORTABLE_DIRS) {
      for (const file of collectTsFiles(join(repoRoot, relDir))) {
        const src = readFileSync(file, 'utf8');
        const hits = findStaticNodeImportViolations(src);
        if (hits.length > 0) {
          violations.push(`${file.slice(repoRoot.length + 1)}: ${hits.join(', ')}`);
        }
      }
    }
    expect(violations, violations.join('\n')).toEqual([]);
  });

  it('no package duplicates SET_TRUSTED_HEADERS (nr.th) or hdrBit() outside @nextrush/types', () => {
    const violations: string[] = [];
    for (const relDir of SYMBOL_SCAN_DIRS) {
      for (const file of collectTsFiles(join(repoRoot, relDir))) {
        const src = readFileSync(file, 'utf8');
        for (const hit of findDuplicateSymbolViolations(src)) {
          violations.push(`${file.slice(repoRoot.length + 1)}: ${hit}`);
        }
      }
    }
    expect(violations, violations.join('\n')).toEqual([]);
  });

  it('cleaned Tier 1-4 packages have zero decorative section banners', () => {
    expect(findDecorativeBannerViolations('// ========\nconst x = 1;').length).toBe(1);

    const violations: string[] = [];
    for (const relDir of COMMENT_HYGIENE_DIRS) {
      for (const file of collectTsFiles(join(repoRoot, relDir))) {
        const src = readFileSync(file, 'utf8');
        const hits = findDecorativeBannerViolations(src);
        if (hits.length > 0) {
          violations.push(`${file.slice(repoRoot.length + 1)}: decorative banner (${hits.length})`);
        }
      }
    }
    expect(violations, violations.join('\n')).toEqual([]);
  });
});
