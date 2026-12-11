import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanSourceForAxErrors, validateAxErrors } from '../validate-ax-errors.js';

describe('validate-ax-errors guardrail', () => {
  it('scans pathological comment-heavy catch bodies in linear time', () => {
    const adversarial = `try {} catch {${'// '.repeat(18)}`;
    const started = performance.now();
    const violations = scanSourceForAxErrors(adversarial, 'packages/demo/src/redos.ts');
    const elapsedMs = performance.now() - started;

    expect(violations).toEqual([]);
    expect(elapsedMs).toBeLessThan(1000);
  });

  it('does not treat a brace inside a line comment as closing an empty catch', () => {
    const source = `
export function tolerant(): number {
  try {
    return 1;
  } catch { // ignored }
    return 2;
  }
}
`;
    expect(scanSourceForAxErrors(source, 'packages/demo/src/comment.ts')).toEqual([]);
  });

  it('flags bare throw, empty catch, and unsafe String(err) violations', () => {
    const badSource = `
export function broken(err: unknown): string {
  try {
    if (!err) throw new Error('missing');
  } catch {}
  return String(err);
}
`;
    const violations = scanSourceForAxErrors(badSource, 'packages/demo/src/bad.ts');

    expect(violations).toHaveLength(3);
    expect(violations.map((v) => v.kind).sort()).toEqual(['BARE_THROW', 'EMPTY_CATCH', 'UNSAFE_STRING_ERR']);
  });

  it('honors // ax-allow: web-spec on the same or preceding line for spec-mandated Web errors', () => {
    const specSource = `
export function checkHeader(name: string): void {
  // ax-allow: web-spec
  if (!name) throw new TypeError('Invalid header name');
  if (name.length > 100) throw new RangeError('Too long'); // ax-allow: web-spec
}
`;
    expect(scanSourceForAxErrors(specSource, 'packages/demo/src/spec.ts')).toEqual([]);
  });

  it('allows primitive-guarded String(err) and explicit catch statements', () => {
    const safeSource = `
export function safeDescribe(err: unknown): string {
  try {
    if (typeof err === 'number' || typeof err === 'boolean') return String(err);
    return 'unknown';
  } catch {
    return 'fallback';
  }
}
`;
    expect(scanSourceForAxErrors(safeSource, 'packages/demo/src/safe.ts')).toEqual([]);
  });

  it('scans a fixture workspace packages/*/src and ignores __tests__', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'nr-ax-errors-'));
    try {
      mkdirSync(path.join(root, 'packages', 'demo', 'src', '__tests__'), { recursive: true });
      writeFileSync(
        path.join(root, 'packages', 'demo', 'src', 'index.ts'),
        `export function fail(): never { throw new Error('boom'); }\n`,
      );
      writeFileSync(
        path.join(root, 'packages', 'demo', 'src', '__tests__', 'index.test.ts'),
        `export function testOnly(): never { throw new Error('allowed in tests'); }\n`,
      );

      const result = validateAxErrors(root);

      expect(result.filesScanned).toBe(1);
      expect(result.violations).toHaveLength(1);
      expect(result.violations[0]).toMatchObject({
        file: 'packages/demo/src/index.ts',
        kind: 'BARE_THROW',
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
