import { describe, expect, it } from 'vitest';
import type { Context, HttpMethod } from '@nextrush/types';
import { createRouter } from '../router';

function makeContext(method: HttpMethod, path: string): Context {
  return {
    method,
    path,
    originalPath: path,
    status: 200,
    responded: false,
    params: Object.create(null) as Record<string, string>,
  } as unknown as Context;
}

describe('compiled matcher canonical reuse and param decode caching', () => {
  it('preserves strict trailing slash, dot-segment rejection after path mutation, and caseSensitive params', () => {
    const router = createRouter({ strict: true, caseSensitive: true, decode: true });
    router.get('/v1.0/Users/:name', () => {});
    router.get('/strict/', () => {});

    const matcher = router.compileMatcher();
    const ctx1 = makeContext('GET', '/v1.0/Users/Alice%20Smith');
    expect(matcher.publishCanonicalPath?.(ctx1)).toBe(true);
    const id1 = matcher.matchRouteId?.('GET', ctx1.path, ctx1, false);
    expect(id1).toBeGreaterThanOrEqual(2);
    expect(ctx1.params).toEqual({ name: 'Alice Smith' });

    const ctxStrictSlash = makeContext('GET', '/strict/');
    expect(matcher.publishCanonicalPath?.(ctxStrictSlash)).toBe(true);
    const idSlash = matcher.matchRouteId?.('GET', ctxStrictSlash.path, ctxStrictSlash, false);

    const ctxStrictNoSlash = makeContext('GET', '/strict');
    expect(matcher.publishCanonicalPath?.(ctxStrictNoSlash)).toBe(true);
    const idNoSlash = matcher.matchRouteId?.('GET', ctxStrictNoSlash.path, ctxStrictNoSlash, false);

    expect(idSlash).toBeGreaterThanOrEqual(2);
    expect(idNoSlash).toBe(-1);

    const ctxMutated = makeContext('GET', '/v1.0/Users/Bob');
    expect(matcher.publishCanonicalPath?.(ctxMutated)).toBe(true);
    (ctxMutated as { path: string }).path = '/v1.0/../etc/passwd';
    expect(matcher.matchRouteId?.('GET', ctxMutated.path, ctxMutated, false)).toBe(-2);
  });

  it('handles constrained param backtrack, decode=false, and malformed percent escapes consistently', () => {
    const router = createRouter({ decode: true });
    router.get('/files/:id<int>/meta', () => {});
    router.get('/files/:slug<alpha>/meta', () => {});
    router.get('/files/:any/meta', () => {});
    router.get('/files/:id<int>/download', () => {});
    router.get('/files/:any/download', () => {});

    const matcher = router.compileMatcher();

    const ctxAlpha = makeContext('GET', '/files/%61bc/meta');
    expect(matcher.publishCanonicalPath?.(ctxAlpha)).toBe(true);
    expect(matcher.matchRouteId?.('GET', ctxAlpha.path, ctxAlpha, false)).toBeGreaterThanOrEqual(2);
    expect(ctxAlpha.params).toEqual({ slug: 'abc' });

    const ctxFallback = makeContext('GET', '/files/hello%20world/meta');
    expect(matcher.publishCanonicalPath?.(ctxFallback)).toBe(true);
    expect(matcher.matchRouteId?.('GET', ctxFallback.path, ctxFallback, false)).toBeGreaterThanOrEqual(2);
    expect(ctxFallback.params).toEqual({ any: 'hello world' });

    const ctxMalformed = makeContext('GET', '/files/%ZZbad/download');
    expect(matcher.publishCanonicalPath?.(ctxMalformed)).toBe(true);
    expect(matcher.matchRouteId?.('GET', ctxMalformed.path, ctxMalformed, false)).toBeGreaterThanOrEqual(2);
    expect(ctxMalformed.params).toEqual({ any: '%ZZbad' });

    const rawRouter = createRouter({ decode: false });
    rawRouter.get('/raw/:id<int>/info', () => {});
    rawRouter.get('/raw/:any/info', () => {});
    const rawMatcher = rawRouter.compileMatcher();
    const ctxRaw = makeContext('GET', '/raw/%31%32/info');
    expect(rawMatcher.publishCanonicalPath?.(ctxRaw)).toBe(true);
    expect(rawMatcher.matchRouteId?.('GET', ctxRaw.path, ctxRaw, false)).toBeGreaterThanOrEqual(2);
    expect(ctxRaw.params).toEqual({ any: '%31%32' });
  });
});
