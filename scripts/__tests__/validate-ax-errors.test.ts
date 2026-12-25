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

  it('flags bare reject calls with native Error constructors and honors web-spec allowances', () => {
    const badReject = `
export function failLater(): Promise<void> {
  return Promise.reject(new Error('boom'));
}
export function failType(reject: (err: unknown) => void): void {
  reject(new TypeError('bad'));
}
`;
    const violations = scanSourceForAxErrors(badReject, 'packages/demo/src/reject.ts');
    expect(violations).toHaveLength(2);
    expect(violations.map((v) => v.kind)).toEqual(['BARE_REJECT', 'BARE_REJECT']);

    const allowedReject = `
export function allowed(reject: (err: unknown) => void): Promise<void> {
  // ax-allow: web-spec
  reject(new TypeError('spec'));
  return Promise.reject(new RangeError('range')); // ax-allow: web-spec
}
export function structured(): Promise<void> {
  return Promise.reject(new CustomPackageError('structured'));
}
`;
    expect(scanSourceForAxErrors(allowedReject, 'packages/demo/src/reject-ok.ts')).toEqual([]);
  });

  it('catches multiline bare reject calls while honoring web-spec allowances on the reject or preceding line', () => {
    const multilineBad = `
export function build(reject: (err: unknown) => void): void {
  reject(
    new Error(
      'failed'
    )
  );
}
export function buildPromise(): Promise<void> {
  return Promise.reject(
    new RangeError('out of bounds')
  );
}
`;
    const violations = scanSourceForAxErrors(multilineBad, 'packages/demo/src/multiline-reject.ts');
    expect(violations).toHaveLength(2);
    expect(violations.map((v) => ({ kind: v.kind, line: v.line }))).toEqual([
      { kind: 'BARE_REJECT', line: 3 },
      { kind: 'BARE_REJECT', line: 10 },
    ]);

    const multilineAllowed = `
export function allowed(reject: (err: unknown) => void): Promise<void> {
  // ax-allow: web-spec
  reject(
    new TypeError('spec')
  );
  return Promise.reject( // ax-allow: web-spec
    new RangeError('spec')
  );
}
`;
    expect(scanSourceForAxErrors(multilineAllowed, 'packages/demo/src/multiline-reject-ok.ts')).toEqual([]);
  });

  it('ignores bare reject text inside string literals and trailing comments', () => {
    const benign = `
export const doc = "call reject(new Error(1))";
export const tpl = \`reject(new TypeError('nope'))\`;
export const x = 1; // reject(new Error("x"))
export const y = 2; /* reject(new SyntaxError("y")) */
`;
    expect(scanSourceForAxErrors(benign, 'packages/demo/src/reject-doc.ts')).toEqual([]);
  });

  it('catches quoted and multiline hand-rolled envelopes and blocks trailing comment bypasses', () => {
    const doubleQuoted = `
export function send(): unknown {
  return { "schema": "nextrush.error.v1", code: "BAD" };
}
`;
    const singleQuoted = `
export function send(): unknown {
  return { 'schema': 'nextrush.error.v1', code: 'BAD' };
}
`;
    const multiline = `
export function send(): unknown {
  return {
    schema:
      'nextrush.error.v1',
    code: 'BAD',
  };
}
`;
    const commentBypass = `
export const e = { schema: "nextrush.error.v1" }; // interface note
`;

    for (const [name, source] of [
      ['double-quoted.ts', doubleQuoted],
      ['single-quoted.ts', singleQuoted],
      ['multiline.ts', multiline],
      ['comment-bypass.ts', commentBypass],
    ] as const) {
      const violations = scanSourceForAxErrors(source, `packages/demo/src/${name}`);
      expect(violations).toHaveLength(1);
      expect(violations[0]?.kind).toBe('HAND_ROLLED_ENVELOPE');
    }
  });

  it('ignores comma-delimited TypeScript type literals for nextrush.error.v1', () => {
    const typeLiterals = `
export type E = {
  schema: "nextrush.error.v1",
  code: string,
};
export interface I {
  schema: 'nextrush.error.v1',
  code: string,
}
`;
    expect(scanSourceForAxErrors(typeLiterals, 'packages/demo/src/types-comma.ts')).toEqual([]);
  });

  it('flags hand-rolled nextrush.error.v1 object literals outside canonical owners while ignoring strings, types, and comments', () => {
    const handRolled = `
export function sendError(ctx: { json(body: unknown, status: number): void }): void {
  ctx.json({
    schema: 'nextrush.error.v1',
    error: 'Forbidden',
    code: 'FORBIDDEN',
    message: 'Forbidden',
    status: 403,
  }, 403);
}
`;
    const violations = scanSourceForAxErrors(handRolled, 'packages/demo/src/middleware.ts');
    expect(violations).toHaveLength(1);
    expect(violations[0]?.kind).toBe('HAND_ROLLED_ENVELOPE');

    const allowedOwners = [
      'packages/errors/src/base.ts',
      'packages/types/src/ax.ts',
      'packages/errors/src/structured.ts',
      'packages/demo/src/errors.ts',
      'packages/profiler/src/types.ts',
      'packages/telemetry/src/core/errors.ts',
      'packages/middleware/openapi/src/generate.ts',
      'packages/dev/src/output/cli-output.ts',
      'packages/create-nextrush/src/templates/example.ts',
    ];
    for (const owner of allowedOwners) {
      expect(scanSourceForAxErrors(handRolled, owner)).toEqual([]);
    }

    const nonObjectLiterals = `
export const STATIC_404 = '{"schema":"nextrush.error.v1","error":"HttpError","message":"Not Found","code":"NOT_FOUND","status":404}';
export interface ErrorShape {
  readonly schema: 'nextrush.error.v1';
}
export type Target = Exclude<unknown, { schema: 'nextrush.error.v1' }>;
// { schema: 'nextrush.error.v1' }
`;
    expect(scanSourceForAxErrors(nonObjectLiterals, 'packages/demo/src/safe-envelope.ts')).toEqual([]);
  });

  it('catches multiline and new-less bare throws, multiline unsafe String(err), ASI-separated envelopes, and computed schema keys', () => {
    const multilineAndBareThrow = `
export function fail(): never {
  throw
    new Error('split');
}
export function failNoNew(): never {
  throw Error('no-new');
}
export function failRejectNoNew(reject: (err: unknown) => void): void {
  reject(Error('no-new-reject'));
}
`;
    const throwViolations = scanSourceForAxErrors(multilineAndBareThrow, 'packages/demo/src/throws.ts');
    expect(throwViolations.map((v) => v.kind)).toEqual(['BARE_THROW', 'BARE_THROW', 'BARE_REJECT']);

    const allowedMultilineThrow = `
export function specThrow(): never {
  // ax-allow: web-spec
  throw
    new TypeError('spec');
}
`;
    expect(scanSourceForAxErrors(allowedMultilineThrow, 'packages/demo/src/throws-ok.ts')).toEqual([]);

    const multilineStringErr = `
export function show(err: unknown): string {
  return String(
    err
  );
}
`;
    const stringViolations = scanSourceForAxErrors(multilineStringErr, 'packages/demo/src/str.ts');
    expect(stringViolations).toHaveLength(1);
    expect(stringViolations[0]?.kind).toBe('UNSAFE_STRING_ERR');

    const asiEnvelope = `
type Foo = number
res = { schema: "nextrush.error.v1", code: "BAD" }
export { res };
`;
    const asiViolations = scanSourceForAxErrors(asiEnvelope, 'packages/demo/src/asi.ts');
    expect(asiViolations).toHaveLength(1);
    expect(asiViolations[0]?.kind).toBe('HAND_ROLLED_ENVELOPE');

    const computedKeyEnvelope = `
export function send(): unknown {
  return { ['schema']: 'nextrush.error.v1', code: 'BAD' };
}
`;
    const computedViolations = scanSourceForAxErrors(computedKeyEnvelope, 'packages/demo/src/computed.ts');
    expect(computedViolations).toHaveLength(1);
    expect(computedViolations[0]?.kind).toBe('HAND_ROLLED_ENVELOPE');

    const nonIdentAsiCases = [
      `type Foo = Array<number>\nres = { schema: "nextrush.error.v1", code: "BAD" };\n`,
      `type Foo = { a: number }\nres = { schema: "nextrush.error.v1", code: "BAD" };\n`,
      `type Foo = "bar"\nres = { schema: "nextrush.error.v1", code: "BAD" };\n`,
      `type Foo = (number)\nres = { schema: "nextrush.error.v1", code: "BAD" };\n`,
      `type Foo = [number]\nres = { schema: "nextrush.error.v1", code: "BAD" };\n`,
      `interface Foo { a: number }\nres = { schema: "nextrush.error.v1", code: "BAD" };\n`,
    ];
    for (const src of nonIdentAsiCases) {
      const vs = scanSourceForAxErrors(src, 'packages/demo/src/asi-edge.ts');
      expect(vs).toHaveLength(1);
      expect(vs[0]?.kind).toBe('HAND_ROLLED_ENVELOPE');
    }

    const templateStaticPrefix =
      "export const msg = `Never throw new Error('x')\nin ${pkg}`;\nexport function ok() { return msg; }\n";
    expect(scanSourceForAxErrors(templateStaticPrefix, 'packages/demo/src/tpl.ts')).toEqual([]);

    const afterMultilineTemplate = [
      'export const a = `line1',
      'line2',
      'line3 ${x}`;',
      "export const err = { schema: 'nextrush.error.v1', code: 'BAD' };",
    ].join('\n');
    const afterTplViolations = scanSourceForAxErrors(afterMultilineTemplate, 'packages/demo/src/after-tpl.ts');
    expect(afterTplViolations).toHaveLength(1);
    expect(afterTplViolations[0]?.line).toBe(4);
    expect(afterTplViolations[0]?.snippet).toContain('nextrush.error.v1');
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
