import type { HttpMethod, RouteHandler } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createRouter } from '../router';
import { ReferenceRouterOracle } from './reference-oracle';

const noop: RouteHandler = () => {};

const METHODS: readonly HttpMethod[] = ['GET', 'POST', 'PUT', 'DELETE'];
const STATIC_WORDS = ['users', 'posts', 'items', 'api', 'v1', 'admin', 'files', 'meta'];
const CONSTRAINTS = ['int', 'uuid', 'slug', 'alpha', 'alnum', 'prod|staging|dev'] as const;
const SAMPLE_UUID = '550e8400-e29b-41d4-a716-446655440000';
const PROBE_SEGS = [
  ...STATIC_WORDS,
  '42',
  '0',
  SAMPLE_UUID,
  'hello-world',
  'OnlyAlpha',
  'abc123',
  'prod',
  'staging',
  'weird_value',
  'hello%20world',
];

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length)]!;
}

describe('M-01a — CompiledMatcher differential fuzzing against independent ReferenceRouterOracle', () => {
  const isNightly = process.env['NIGHTLY_FUZZ'] === '1';
  const numTables = isNightly ? 2000 : 100;
  const probesPerTable = 50;

  it(`matches ReferenceRouterOracle across ${numTables * probesPerTable} differential checks`, () => {
    const rng = createRng(20261213);
    const start = performance.now();

    for (let t = 0; t < numTables; t++) {
      const caseSensitive = rng() < 0.5;
      const router = createRouter({ caseSensitive });
      const oracle = new ReferenceRouterOracle({ caseSensitive });
      const routeCount = 1 + Math.floor(rng() * 15);

      for (let rIdx = 0; rIdx < routeCount; rIdx++) {
        const method = pick(rng, METHODS);
        const segLen = 1 + Math.floor(rng() * 4);
        const parts: string[] = [];
        for (let sIdx = 0; sIdx < segLen; sIdx++) {
          const kindRoll = rng();
          if (kindRoll < 0.55) {
            parts.push(pick(rng, STATIC_WORDS));
          } else if (kindRoll < 0.78) {
            parts.push(`:p${sIdx}<${pick(rng, CONSTRAINTS)}>`);
          } else {
            parts.push(`:u${sIdx}`);
          }
        }
        if (rng() < 0.15) parts.push('*');
        const pattern = '/' + parts.join('/');

        try {
          router.route(method, pattern, noop);
          oracle.add(method, pattern);
        } catch {
          // Skip randomly generated duplicate/conflicting routes
        }
      }

      router.seal();
      const matcher = router.compileMatcher();

      for (let p = 0; p < probesPerTable; p++) {
        const method = pick(rng, METHODS);
        const pLen = 1 + Math.floor(rng() * 5);
        const segs: string[] = [];
        for (let i = 0; i < pLen; i++) segs.push(pick(rng, PROBE_SEGS));
        const path = '/' + segs.join('/');

        const expected = oracle.match(method, path);
        const actual = matcher.match(method, path);
        const legacyMatch = router.match(method, path);

        if (expected === null) {
          expect(actual, `table=${t} ${method} ${path}`).toBeNull();
          expect(legacyMatch, `legacy table=${t} ${method} ${path}`).toBeNull();
        } else {
          expect(actual, `table=${t} ${method} ${path}`).not.toBeNull();
          expect(actual!.route.pattern, `table=${t} ${method} ${path}`).toBe(expected.pattern);
          expect(actual!.params, `table=${t} ${method} ${path}`).toEqual(expected.params);
          expect(legacyMatch, `legacy table=${t} ${method} ${path}`).not.toBeNull();
          expect(legacyMatch!.routePattern, `legacy table=${t} ${method} ${path}`).toBe(expected.pattern);
          expect(legacyMatch!.params, `legacy table=${t} ${method} ${path}`).toEqual(expected.params);
        }
      }
    }

    const elapsedMs = performance.now() - start;
    if (!isNightly) {
      expect(elapsedMs).toBeLessThan(2500);
    }
  });
});

describe('M-01a — Adversarial param constraints, duplicates, and sealing', () => {
  it('enforces all 6 vetted zero-ReDoS constraints and rejects invalid values', () => {
    const router = createRouter();
    router.get('/int/:id<int>', noop);
    router.get('/uuid/:id<uuid>', noop);
    router.get('/slug/:id<slug>', noop);
    router.get('/alpha/:id<alpha>', noop);
    router.get('/alnum/:id<alnum>', noop);
    router.get('/env/:env<prod|staging|dev>', noop);
    router.seal();

    const matcher = router.compileMatcher();

    expect(matcher.match('GET', '/int/12345')?.params).toEqual({ id: '12345' });
    expect(matcher.match('GET', '/int/12345678901234567890')?.params).toEqual({
      id: '12345678901234567890',
    });
    expect(matcher.match('GET', '/int/123456789012345678901')).toBeNull();
    expect(matcher.match('GET', '/int/-5')).toBeNull();
    expect(matcher.match('GET', '/int/12a')).toBeNull();

    expect(matcher.match('GET', `/uuid/${SAMPLE_UUID}`)?.params).toEqual({ id: SAMPLE_UUID });
    expect(matcher.match('GET', '/uuid/550e8400e29b41d4a716446655440000')).toBeNull();
    expect(matcher.match('GET', '/uuid/zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz')).toBeNull();

    expect(matcher.match('GET', '/slug/hello-world-2026')?.params).toEqual({
      id: 'hello-world-2026',
    });
    expect(matcher.match('GET', '/slug/Hello-World')).toBeNull();
    expect(matcher.match('GET', '/slug/hello_world')).toBeNull();

    expect(matcher.match('GET', '/alpha/AbCdEf')?.params).toEqual({ id: 'AbCdEf' });
    expect(matcher.match('GET', '/alpha/abc1')).toBeNull();

    expect(matcher.match('GET', '/alnum/AbC123')?.params).toEqual({ id: 'AbC123' });
    expect(matcher.match('GET', '/alnum/abc-123')).toBeNull();

    expect(matcher.match('GET', '/env/staging')?.params).toEqual({ env: 'staging' });
    expect(matcher.match('GET', '/env/qa')).toBeNull();
  });

  it('supports constrained siblings at the same segment in registration order with unconstrained fallback', () => {
    const router = createRouter();
    router.get('/users/me', noop);
    router.get('/users/:id<int>', noop);
    router.get('/users/:slug<slug>', noop);
    router.get('/users/:raw', noop);
    router.seal();

    const matcher = router.compileMatcher();
    expect(matcher.match('GET', '/users/me')?.route.pattern).toBe('/users/me');
    expect(matcher.match('GET', '/users/42')?.route.pattern).toBe('/users/:id<int>');
    expect(matcher.match('GET', '/users/42')?.params).toEqual({ id: '42' });
    expect(matcher.match('GET', '/users/john-doe')?.route.pattern).toBe('/users/:slug<slug>');
    expect(matcher.match('GET', '/users/john-doe')?.params).toEqual({ slug: 'john-doe' });
    expect(matcher.match('GET', '/users/John_Doe')?.route.pattern).toBe('/users/:raw');
    expect(matcher.match('GET', '/users/John_Doe')?.params).toEqual({ raw: 'John_Doe' });
  });

  it('rejects sibling constrained params with identical constraint and conflicting param names', () => {
    const router = createRouter();
    router.get('/users/:id<int>/posts', noop);
    expect(() => router.get('/users/:uid<int>/comments', noop)).toThrowError(
      expect.objectContaining({ code: 'NR_RTR_PARAM_CONFLICT' })
    );
  });

  it('rejects intra-path duplicate param names with NR_RTR_DUPLICATE_PARAM including across mounts', () => {
    const router = createRouter();
    expect(() => router.get('/users/:id/friends/:id', noop)).toThrowError(
      expect.objectContaining({ code: 'NR_RTR_DUPLICATE_PARAM' })
    );

    const parent = createRouter();
    const child = createRouter();
    child.get('/items/:id', noop);
    expect(() => parent.mount('/tenants/:id', child)).toThrowError(
      expect.objectContaining({ code: 'NR_RTR_DUPLICATE_PARAM' })
    );
  });

  it('rejects arbitrary regex constraints and unknown constraints with NR_RTR_INVALID_CONSTRAINT', () => {
    const router = createRouter();
    expect(() => router.get('/orders/:id(\\d+)', noop)).toThrowError(
      expect.objectContaining({ code: 'NR_RTR_INVALID_CONSTRAINT' })
    );
    expect(() => router.get('/orders/:id<regex>', noop)).toThrowError(
      expect.objectContaining({ code: 'NR_RTR_INVALID_CONSTRAINT' })
    );
    expect(() => router.get('/orders/:id<>', noop)).toThrowError(
      expect.objectContaining({ code: 'NR_RTR_INVALID_CONSTRAINT' })
    );
  });

  it('executes constraint matching in O(n) linear time on 50k-char adversarial inputs (zero ReDoS)', () => {
    const router = createRouter();
    router.get('/slug/:s<slug>', noop);
    router.seal();
    const matcher = router.compileMatcher();

    const evil = '/slug/' + 'a-'.repeat(25_000) + '!';
    const t0 = performance.now();
    expect(matcher.match('GET', evil)).toBeNull();
    expect(performance.now() - t0).toBeLessThan(50);
  });

  it('throws NR_APP_SEALED when mutating a sealed router', () => {
    const router = createRouter();
    router.get('/ok', noop);
    router.seal();
    expect(router.isSealed).toBe(true);

    expect(() => router.get('/late', noop)).toThrowError(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    expect(() => router.use(async (_ctx, next) => next?.())).toThrowError(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    expect(() => router.mount('/sub', createRouter())).toThrowError(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    expect(() => router.group('/g', () => {})).toThrowError(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
  });
});
