import { describe, expect, it } from 'vitest';
import { createRouter } from '../router';
import { doctorRouter, explainRoute } from '../ax';

describe('AX Forensic Red Team — @nextrush/router (AX-15, AO-20)', () => {
  it('AX-15a: explainRoute() normalizes query strings, #fragments, and full URLs just like core explain()', () => {
    const router = createRouter();
    router.get('/users/:id', () => undefined);

    const withQuery = explainRoute(router, 'GET', '/users/42?expand=roles#profile');
    expect(withQuery.matched).toBe(true);
    expect(withQuery.path).toBe('/users/42');
    expect(withQuery.matchedRoute?.pattern).toBe('/users/:id');
    expect(withQuery.matchedRoute?.params).toEqual({ id: '42' });

    const fullUrl = explainRoute(router, 'GET', 'http://localhost:3000/users/7?ok=1#top');
    expect(fullUrl.matched).toBe(true);
    expect(fullUrl.path).toBe('/users/7');
  });

  it('AX-15b: explainRoute() detects CASE_MISMATCH on parameterized routes when caseSensitive: true', () => {
    const router = createRouter({ caseSensitive: true });
    router.get('/Users/:id/Profile', () => undefined);

    const res = explainRoute(router, 'GET', '/users/42/profile');
    expect(res.matched).toBe(false);
    expect(res.reason).toBe('CASE_MISMATCH');
    expect(res.candidates).toContain('GET /Users/:id/Profile');

    router.get('/Files/*', () => undefined);
    const wildcardParent = explainRoute(router, 'GET', '/Files');
    expect(wildcardParent.matched).toBe(false);
    expect(wildcardParent.reason).toBe('NO_ROUTE');
  });

  it('AO-20 empirical proof: segment trie prioritizes static and param routes over earlier wildcards', () => {
    const router = createRouter();
    router.get('/files/*', (ctx) => ctx.send('wildcard'));
    router.get('/files/special', (ctx) => ctx.send('static'));
    router.get('/files/:id', (ctx) => ctx.send('param'));

    const staticMatch = router.match('GET', '/files/special');
    expect(staticMatch?.routePattern).toBe('/files/special');

    const paramMatch = router.match('GET', '/files/abc');
    expect(paramMatch?.routePattern).toBe('/files/:id');

    const wildcardMatch = router.match('GET', '/files/a/b/c');
    expect(wildcardMatch?.routePattern).toBe('/files/*');

    const doc = doctorRouter(router);
    expect(doc.checks.some((c) => c.code === 'NR_RTR_SHADOWED_ROUTE')).toBe(true);
  });
});
