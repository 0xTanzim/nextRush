import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createRouter } from '../router';
import { ReferenceRouterOracle } from './reference-oracle';

const noop = () => undefined;

type SegSpec =
  | { kind: 'static'; word: string }
  | { kind: 'param' }
  | { kind: 'constrained'; constraint: string }
  | { kind: 'wildcard' };

const segArb: fc.Arbitrary<SegSpec> = fc.oneof(
  fc.constantFrom('api', 'items', 'fixed', 'users', 'v1').map((word) => ({ kind: 'static', word }) as SegSpec),
  fc.constant({ kind: 'param' } as SegSpec),
  fc
    .constantFrom('int', 'alpha', 'alnum', 'slug', 'PROD|DEV')
    .map((constraint) => ({ kind: 'constrained', constraint }) as SegSpec)
);

function segPattern(seg: SegSpec, index: number): string {
  switch (seg.kind) {
    case 'static':
      return seg.word;
    case 'param':
      return `:p${index}`;
    case 'constrained':
      return `:p${index}<${seg.constraint}>`;
    case 'wildcard':
      return '*';
  }
}

function shapeKey(method: string, segs: readonly SegSpec[]): string {
  return (
    method +
    ' ' +
    segs
      .map((s) =>
        s.kind === 'static'
          ? `s:${s.word}`
          : s.kind === 'constrained'
            ? `c:${s.constraint}`
            : s.kind
      )
      .join('/')
  );
}

const probeSeg = fc.constantFrom('42', '0', 'abc', 'ABC123', 'fixed', 'PROD', 'prod', 'DEV', 'hello-world', 'api', '%34%32');

describe('route precedence — differential property vs ReferenceRouterOracle', () => {
  it('compiled matcher and legacy dispatch agree with the oracle on generated route sets and probes', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            method: fc.constantFrom('GET', 'POST'),
            segs: fc.array(segArb, { minLength: 1, maxLength: 3 }),
            tailWildcard: fc.boolean(),
          }),
          { minLength: 1, maxLength: 6 }
        ),
        fc.array(probeSeg, { minLength: 1, maxLength: 4 }),
        (rawRoutes, probeSegs) => {
          const router = createRouter();
          const oracle = new ReferenceRouterOracle();
          const seen = new Set<string>();
          for (const spec of rawRoutes) {
            const segs = spec.tailWildcard ? [...spec.segs, { kind: 'wildcard' } as SegSpec] : spec.segs;
            const key = shapeKey(spec.method, segs);
            if (seen.has(key)) continue;
            seen.add(key);
            const pattern = '/' + segs.map((s, i) => segPattern(s, i)).join('/');
            const register = spec.method === 'GET' ? router.get.bind(router) : router.post.bind(router);
            register(pattern, noop);
            oracle.add(spec.method, pattern);
          }

          const methods = ['GET', 'POST'] as const;
          for (const method of methods) {
            const path = '/' + probeSegs.join('/');
            const expected = oracle.match(method, path);
            const matcher = router.compileMatcher(router.compileRoutes());
            const compiledHit = matcher.match(method, path);
            expect(compiledHit?.route.pattern ?? null).toBe(expected?.pattern ?? null);
            const legacyHit = router.match(method, path);
            expect(legacyHit?.routePattern ?? null).toBe(expected?.pattern ?? null);
            if (expected !== null && compiledHit !== null) {
              expect(compiledHit.params).toEqual(expected.params);
            }
          }
        }
      ),
      { numRuns: 250 }
    );
  });
});
