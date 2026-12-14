import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { StageKind, type CompiledRouteIR, type Context, type HttpMethod, type Middleware } from '@nextrush/types';
import { createStructuralMatcher } from '../compiler/structural-matcher.js';

function makeCtx(path: string, originalPath = path): Context {
  return {
    method: 'GET',
    path,
    originalPath,
    params: {},
    status: 200,
    responded: false,
  } as unknown as Context;
}

function makeRoute(
  id: number,
  method: HttpMethod,
  pattern: string,
  opts?: Partial<CompiledRouteIR>
): CompiledRouteIR {
  const handler = ((ctx: Context) => {
    ctx.body = pattern;
  }) as unknown as Middleware;
  return {
    id,
    method,
    pattern,
    staticSegments: opts?.staticSegments ?? [],
    params: opts?.params ?? [],
    isWildcard: opts?.isWildcard ?? pattern.endsWith('*'),
    allowHeader: opts?.allowHeader ?? method,
    caps: 0,
    executionTier: 'tier1-direct',
    stages: [{ kind: StageKind.HANDLER, name: 'h', fn: handler }],
    handler: handler as unknown as CompiledRouteIR['handler'],
    autoHead: false,
    ...opts,
  };
}

describe('createStructuralMatcher', () => {
  it('matches root, static, param, regex-suffixed derived, and wildcard routes with dot-segment guard', () => {
    const routes: CompiledRouteIR[] = [
      makeRoute(2, 'GET', '/', { staticSegments: [] }),
      makeRoute(3, 'GET', '/users/me', { staticSegments: ['users', 'me'] }),
      makeRoute(4, 'GET', '/users/:id', { staticSegments: [] }),
      makeRoute(5, 'GET', '/orders/:orderId(\\d+)/items/:itemId', { staticSegments: [] }),
      makeRoute(6, 'GET', '/files/*', { staticSegments: [], isWildcard: false }),
      makeRoute(7, 'POST', '/users/:id', { staticSegments: ['users', null], params: [{ name: 'id', segmentIndex: 1 }] }),
      makeRoute(8, 'ALL' as HttpMethod, '/any/*', { staticSegments: ['any', null] }),
      makeRoute(1, 'GET', '/overflow', { staticSegments: ['overflow'] }),
    ];
    const matcher = createStructuralMatcher(routes);
    const matchId = matcher.matchRouteId!;

    const rootCtx = makeCtx('/');
    expect(matchId('GET', '/', rootCtx)).toBe(2);
    expect(rootCtx.path).toBe('/');

    const staticCtx = makeCtx('//USERS//ME/?q=1');
    expect(matchId('GET', '//USERS//ME/?q=1', staticCtx)).toBe(3);
    expect(staticCtx.path).toBe('/users/me');
    expect(staticCtx.originalPath).toBe('//USERS//ME/?q=1');

    const headStaticCtx = makeCtx('/users/me/');
    expect(matchId('HEAD', '/users/me/', headStaticCtx)).toBe(3);

    const paramCtx = makeCtx('/Users/Alice%20Smith');
    expect(matchId('GET', '/Users/Alice%20Smith', paramCtx)).toBe(4);
    expect(Object.getPrototypeOf(paramCtx.params)).toBeNull();
    expect(paramCtx.params).toEqual({ id: 'Alice Smith' });

    const malformedCtx = makeCtx('/users/%ZZ%2F');
    expect(matchId('GET', '/users/%ZZ%2F', malformedCtx)).toBe(4);
    expect(malformedCtx.params).toEqual({ id: '%ZZ%2F' });

    const derivedCtx = makeCtx('/orders/42/items/99');
    expect(matchId('GET', '/orders/42/items/99', derivedCtx)).toBe(5);
    expect(derivedCtx.params).toEqual({ orderId: '42', itemId: '99' });

    const wcCtx = makeCtx('/files/docs/v1/guide%20final.pdf');
    expect(matchId('GET', '/files/docs/v1/guide%20final.pdf', wcCtx)).toBe(6);
    expect(wcCtx.params).toEqual({ '*': 'docs/v1/guide final.pdf' });

    const allCtx = makeCtx('/any/sub/path');
    expect(matchId('DELETE', '/any/sub/path', allCtx)).toBe(8);
    expect(allCtx.params).toEqual({ '*': 'sub/path' });

    expect(matchId('GET', '/users/../secret', makeCtx('/users/../secret'))).toBe(-2);
    expect(matchId('GET', '/users/%2e%2e/secret', makeCtx('/users/%2e%2e/secret'))).toBe(-2);
    expect(matchId('GET', '/api/%00%ff/secret', makeCtx('/api/%00%ff/secret'))).toBe(-2);
    expect(matchId('GET', '/api/%c0%ae%c0%ae/secret', makeCtx('/api/%c0%ae%c0%ae/secret'))).toBe(-2);
    expect(matchId('GET', '/api/%c1%9c/secret', makeCtx('/api/%c1%9c/secret'))).toBe(-2);
    expect(matchId('GET', '/unknown/path', makeCtx('/unknown/path'))).toBe(-1);
    expect(matchId('GET', '/overflow', makeCtx('/overflow'))).toBe(-3);

    expect(matcher.match('GET', '/users/../secret')).toBeNull();
    expect(matcher.match('GET', '/api/%00%ff/secret')).toBeNull();
    expect(matcher.match('GET', '/api/%c0%ae%c0%ae/secret')).toBeNull();
    expect(matcher.match('GET', '/api/%c1%9c/secret')).toBeNull();
    expect(matcher.match('GET', '/files/a/b')?.route.id).toBe(6);

    const allowed = matcher.findAllowed('/users/42');
    expect(allowed.allowed).toEqual(['GET', 'POST']);
    expect(allowed.allowHeader).toBe('GET, POST');
    expect(matcher.findAllowed('/users/../42')).toEqual({ allowed: [], allowHeader: '' });
  });

  it('prefers static over param over wildcard regardless of registration order', () => {
    fc.assert(
      fc.property(fc.shuffledSubarray([0, 1, 2], { minLength: 3, maxLength: 3 }), (order) => {
        const specs: CompiledRouteIR[] = [
          makeRoute(2, 'GET', '/a/*', { staticSegments: ['a', null], isWildcard: true }),
          makeRoute(3, 'GET', '/a/:id', { staticSegments: ['a', null], params: [{ name: 'id', segmentIndex: 1 }] }),
          makeRoute(4, 'GET', '/a/exact', { staticSegments: ['a', 'exact'] }),
        ];
        const ordered = order.map((idx) => specs[idx]!);
        const matcher = createStructuralMatcher(ordered);

        expect(matcher.match('GET', '/a/exact')?.route.id).toBe(4);
        expect(matcher.match('GET', '/a/other')?.route.id).toBe(3);
        expect(matcher.match('GET', '/a/one/two')?.route.id).toBe(2);
      }),
      { numRuns: 30, seed: 20261214 }
    );
  });
});
