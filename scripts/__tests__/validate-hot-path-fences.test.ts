import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { findFenceViolations, findFenceViolationsFromRepo } from '../validate-hot-path-fences';

function newestSourceMtimeMs(dir: string): { mtimeMs: number; file: string } {
  let newest = { mtimeMs: 0, file: '' };
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__tests__') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const child = newestSourceMtimeMs(full);
      if (child.mtimeMs > newest.mtimeMs) newest = child;
    } else if (/\.(?:ts|mts|js|mjs)$/.test(entry.name) && !/\.(?:test|spec)\.[^/]+$/.test(entry.name)) {
      const mtimeMs = statSync(full).mtimeMs;
      if (mtimeMs > newest.mtimeMs) newest = { mtimeMs, file: full };
    }
  }
  return newest;
}

function assertFreshDistArtifacts(
  repoRoot: string,
  entries: readonly (string | { readonly pkgDir: string; readonly entry: string })[]
): void {
  for (const item of entries) {
    const pkgDir = typeof item === 'string' ? item : item.pkgDir;
    const entry = typeof item === 'string' ? 'dist/index.js' : item.entry;
    const distEntry = path.join(repoRoot, pkgDir, entry);
    if (!existsSync(distEntry)) {
      throw new Error(
        `Missing built artifact ${pkgDir}/${entry} required by hot-path gates; run "pnpm build" before "pnpm test:scripts".`
      );
    }
    const distMtimeMs = statSync(distEntry).mtimeMs;
    const newestSrc = newestSourceMtimeMs(path.join(repoRoot, pkgDir, 'src'));
    if (newestSrc.mtimeMs > distMtimeMs) {
      const relSrc = path.relative(repoRoot, newestSrc.file).replaceAll('\\', '/');
      throw new Error(
        `Stale built artifact ${pkgDir}/${entry} (${relSrc} is newer than ${entry}); run "pnpm build" before "pnpm test:scripts".`
      );
    }
  }
}

const fence = (file: string) => ({ id: 'fence', file, symbols: ['match'], invariant: 'no per-request ledger allocation' });

describe('validate-hot-path-fences', () => {
  it('rejects declarations that appear only in comments', () => {
    expect(findFenceViolations({ fences: [fence('comment.ts')] }, '/tmp', { read: () => '// function match(path) {}' })).toHaveLength(1);
  });
  it('rejects declarations that appear only inside regex literals', () => {
    expect(findFenceViolations({ fences: [fence('regex.ts')] }, '/tmp', { read: () => 'const re = /export function match() {}/;' })).toHaveLength(1);
  });
  it('does not accept a call site as a declaration', () => {
    expect(findFenceViolations({ fences: [fence('call.ts')] }, '/tmp', { read: () => 'match(path);' })).toHaveLength(1);
  });
  it('rejects missing symbols', () => {
    expect(findFenceViolations({ fences: [fence('missing.ts')] }, '/tmp', { read: () => 'export function other() {}' })).toHaveLength(1);
  });
  it('accepts the live repository manifest', () => {
    expect(findFenceViolationsFromRepo(path.resolve(import.meta.dirname, '../..'))).toEqual([]);
  });
  it('rejects forbidden tokens inside a fenced function body while ignoring comments and sibling functions', () => {
    const fenced = {
      id: 'hot',
      file: 'hot.ts',
      symbols: ['match'],
      invariant: 'no dynamic reflection or maps inside match',
      forbidden: ['Reflect.', 'new Map('],
    };
    const bad = 'export function match(p: string) { const m = new Map(); return Reflect.get(m, p); }';
    expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => bad })).toHaveLength(2);

    const safe = [
      'export function bootHelper() { return new Map(); }',
      'export function match(p: string) { /* new Map() Reflect. */ return p; }',
    ].join('\n');
    expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => safe })).toEqual([]);
  });

  it('escapes regex metacharacters when matching symbol names', () => {
    const metacharFence = {
      id: 'meta',
      file: 'meta.ts',
      symbols: ['a+b'],
      invariant: 'literal symbol matching',
    };
    expect(
      findFenceViolations({ fences: [metacharFence] }, '/tmp', {
        read: () => 'export function aaaab() { return 1; }',
      })
    ).toHaveLength(1);

    const dollarFence = {
      id: 'dollar',
      file: 'dollar.ts',
      symbols: ['$match'],
      invariant: 'dollar prefix matching',
      forbidden: ['new Map('],
    };
    expect(
      findFenceViolations({ fences: [dollarFence] }, '/tmp', {
        read: () => 'export function $match() { return new Map(); }',
      })
    ).toEqual([`dollar: forbidden token "new Map(" inside $match (dollar.ts)`]);
  });

  it('recognizes arrow-function declarations with modifiers, type annotations, and flags forbidden tokens in their bodies', () => {
    const fenced = {
      id: 'arrow',
      file: 'arrow.ts',
      symbols: ['match'],
      invariant: 'no Map or Reflect allocation inside arrow handlers',
      forbidden: ['new Map(', 'Reflect.'],
    };

    const arrowForms = [
      'export const match = (path: string): string => { return path; };',
      'export const match = async (path: string): Promise<string> => { return path; };',
      'const match: (path: string) => string = (path) => { return path; };',
      'let match = path => { return path; };',
      'var match = () => { return "/"; };',
      'export const match = async <T>(x: T): Promise<T> => { return x; };',
    ];
    for (const source of arrowForms) {
      expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => source })).toEqual([]);
    }

    const badArrows = [
      'export const match = (path: string) => { const m = new Map(); return m.get(path); };',
      'export const match = async (path: string): Promise<unknown> => { return Reflect.get({}, path); };',
      'const match: (p: string) => unknown = (p) => { return new Map([[p, 1]]); };',
      'let match = p => { return Reflect.has({}, p); };',
    ];
    for (const source of badArrows) {
      expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => source })).toHaveLength(1);
    }

    const commentAndSibling = [
      'export const other = () => { return new Map(); };',
      'export const match = (p: string) => { /* new Map() Reflect. */ return p; };',
    ].join('\n');
    expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => commentAndSibling })).toEqual([]);

    const missingArrow = 'const other = (path: string) => { return path; };';
    expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => missingArrow })).toHaveLength(1);
  });

  it('recognizes arrow declarations with object/union return types, generic arrow constraints, expression bodies, compact async, and class fields', () => {
    const fenced = {
      id: 'arrow-edge',
      file: 'arrow-edge.ts',
      symbols: ['match'],
      invariant: 'no Map or Reflect allocation inside arrow handlers',
      forbidden: ['new Map(', 'Reflect.'],
    };

    const validForms = [
      'export const match = (p: string): { ok: boolean } => { return { ok: p.length > 0 }; };',
      'export const match = (p: string): string | { ok: boolean } => { return p; };',
      'export const match = <T extends () => void>(x: T) => { return x; };',
      'export const match = (p: string) => p.length;',
      'export const match = async(p: string): Promise<string> => { return p; };',
      'export const match = async<T>(x: T): Promise<T> => { return x; };',
      'export class R { match = (p: string) => { return p; }; }',
      'export class R { private readonly match = (p: string): { ok: boolean } => ({ ok: true }); }',
    ];
    for (const source of validForms) {
      expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => source })).toEqual([]);
    }

    const forbiddenForms = [
      'export const match = (p: string): { ok: boolean } => { new Map([[p, 1]]); return { ok: true }; };',
      'export const match = (p: string): string | { ok: boolean } => { return Reflect.get({}, p); };',
      'export const match = <T extends () => void>(x: T) => { const m = new Map(); return [x, m]; };',
      'export const match = (p: string) => new Map([[p, 1]]);',
      'export const match = async(p: string): Promise<unknown> => { return new Map([[p, 1]]); };',
      'export const match = async<T>(x: T): Promise<unknown> => { return Reflect.get({}, String(x)); };',
      'export class R { match = (p: string) => { return new Map([[p, 1]]); }; }',
      'export class R { public match = (p: string) => new Map([[p, 1]]); }',
    ];
    for (const source of forbiddenForms) {
      expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => source })).toHaveLength(1);
    }

    const nonClassAssignment = 'export function init() { let match: unknown; match = (p: string) => p; return match; }';
    expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => nonClassAssignment })).toHaveLength(1);
  });

  it('flags generic constructor calls, template interpolations, and inline object parameter/return types in fenced functions', () => {
    const fenced = {
      id: 'hot-hardening',
      file: 'hot-hardening.ts',
      symbols: ['match'],
      invariant: 'no allocations in hot match path',
      forbidden: ['new Map(', 'new Set(', 'JSON.stringify(', 'new Date('],
    };

    const genericCases = [
      'export function match() { return new Map<string, number>(); }',
      'export function match() { return new Map<string, Map<number, string>>(); }',
      'export function match() { return new Set<string>(); }',
      'export const match = () => new Map<string, { ok: boolean }>();',
    ];
    for (const source of genericCases) {
      expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => source })).toHaveLength(1);
    }

    const templateCases = [
      'export function match(x: unknown) { return `${JSON.stringify(x)}`; }',
      'export function match() { return `at:${new Date()}`; }',
      'export function match(x: unknown) { return `outer ${`inner ${JSON.stringify(x)}`}`; }',
      'export function match() { return `${new Map<string, number>()}`; }',
    ];
    for (const source of templateCases) {
      expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => source })).toHaveLength(1);
    }

    const safeTemplate = 'export function match() { return `new Map() JSON.stringify() new Date()`; }';
    expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => safeTemplate })).toEqual([]);

    const inlineTypeCases = [
      'export function match(opts: { a: number }): { b: string } { new Map(); return { b: String(opts.a) }; }',
      'export function match(opts: { a: number }): { b: string } | { c: number } { new Set<string>(); return { b: "" }; }',
      'export function match<T extends { a: number }>(opts: { a: T }): { b: T } { return { b: opts.a }; }',
      'export class Router { match(opts: { a: number }): { b: string } { new Map(); return { b: String(opts.a) }; } }',
    ];
    expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => inlineTypeCases[0]! })).toHaveLength(1);
    expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => inlineTypeCases[1]! })).toHaveLength(1);
    expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => inlineTypeCases[2]! })).toEqual([]);
    expect(findFenceViolations({ fences: [fenced] }, '/tmp', { read: () => inlineTypeCases[3]! })).toHaveLength(1);
  });

  it('passes V8 fast-properties shape gate and steady-state --expose-gc allocation fence on hot-path route matching', () => {
    const repoRoot = path.resolve(import.meta.dirname, '../..');
    assertFreshDistArtifacts(repoRoot, [
      'packages/router',
      { pkgDir: 'packages/runtime', entry: 'dist/core.js' },
      'packages/middleware/body-parser',
      'packages/middleware/cookies',
    ]);

    const shapeGate = path.join(repoRoot, 'apps/benchmark/suites/alloc/params-shape-gate.mjs');
    const shapeOut = execFileSync('node', ['--allow-natives-syntax', shapeGate], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(shapeOut).toContain('SHAPE GATE PASSED');

    const probe = [
      "import v8 from 'node:v8';",
      "import { createRouter } from './packages/router/dist/index.js';",
      'const router = createRouter();',
      "router.get('/users/:id', () => {});",
      "router.get('/health', () => {});",
      'const matcher = router.compileMatcher();',
      "for (let i = 0; i < 20000; i++) { matcher.match('GET', '/health'); matcher.match('GET', '/users/42'); }",
      'globalThis.gc();',
      'const beforeAlloc = v8.getHeapStatistics().total_allocated_bytes;',
      'const beforeHeap = process.memoryUsage().heapUsed;',
      'const N = 50000;',
      'let hits = 0;',
      "for (let i = 0; i < N; i++) { if (matcher.match('GET', '/health')?.route !== undefined) hits++; }",
      'const afterAlloc = v8.getHeapStatistics().total_allocated_bytes;',
      'globalThis.gc();',
      'const retained = Math.max(0, process.memoryUsage().heapUsed - beforeHeap);',
      'const bytesPerStaticMatch = (afterAlloc - beforeAlloc) / N;',
      'console.log(JSON.stringify({ hits, bytesPerStaticMatch, retained }));',
    ].join('\n');
    const allocOut = execFileSync('node', ['--expose-gc', '--input-type=module', '-e', probe], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 30_000,
    });
    const parsed = JSON.parse(allocOut.trim()) as {
      hits: number;
      bytesPerStaticMatch: number;
      retained: number;
    };
    expect(parsed.hits).toBe(50000);
    expect(parsed.bytesPerStaticMatch).toBeGreaterThanOrEqual(0);
    expect(parsed.bytesPerStaticMatch).toBeLessThan(256);
    expect(parsed.retained).toBeLessThan(65536);
  });

  it('scans pathological newline runs and unclosed generic constructors in linear time', () => {
    const manifest: FenceManifest = {
      fences: [
        {
          id: 'linear-newline',
          file: 'packages/demo/src/hot.ts',
          symbols: ['hotFn'],
          forbidden: ['new Map('],
          invariant: 'linear scan',
        },
      ],
    };
    const newlineHeavy = `${'\n'.repeat(20_000)}export function hotFn() { return 1; }\n`;
    const unclosedGenerics = `export function hotFn() { ${'new Map<'.repeat(5_000)} return x > 1; }\n`;

    const t0 = performance.now();
    expect(findFenceViolations(manifest, '/repo', { read: () => newlineHeavy })).toEqual([]);
    expect(findFenceViolations(manifest, '/repo', { read: () => unclosedGenerics })).toEqual([]);
    expect(performance.now() - t0).toBeLessThan(250);
  });
});
