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

function assertFreshDistArtifacts(repoRoot: string, packageDirs: readonly string[]): void {
  for (const pkgDir of packageDirs) {
    const distEntry = path.join(repoRoot, pkgDir, 'dist/index.js');
    if (!existsSync(distEntry)) {
      throw new Error(
        `Missing built artifact ${pkgDir}/dist/index.js required by hot-path gates; run "pnpm build" before "pnpm test:scripts".`
      );
    }
    const distMtimeMs = statSync(distEntry).mtimeMs;
    const newestSrc = newestSourceMtimeMs(path.join(repoRoot, pkgDir, 'src'));
    if (newestSrc.mtimeMs > distMtimeMs) {
      const relSrc = path.relative(repoRoot, newestSrc.file).replaceAll('\\', '/');
      throw new Error(
        `Stale built artifact ${pkgDir}/dist/index.js (${relSrc} is newer than dist/index.js); run "pnpm build" before "pnpm test:scripts".`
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

  it('passes V8 fast-properties shape gate and steady-state --expose-gc allocation fence on hot-path route matching', () => {
    const repoRoot = path.resolve(import.meta.dirname, '../..');
    assertFreshDistArtifacts(repoRoot, [
      'packages/router',
      'packages/runtime',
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
});
