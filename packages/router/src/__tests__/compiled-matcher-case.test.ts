import type { RouteHandler } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createRouter } from '../router';

const noop: RouteHandler = () => {};

describe('compiled matcher case-insensitive binding', () => {
  it('binds param values in client casing under a case-mismatched mount prefix', () => {
    const sub = createRouter();
    sub.get('/Users/:name', noop);
    sub.get('/Files/*', noop);
    const main = createRouter();
    main.mount('/API', sub);

    const matcher = main.compileMatcher(main.compileRoutes());

    const hit = matcher.match('GET', '/API/Users/ABC123');
    expect(hit?.route.pattern).toBe('/API/users/:name');
    expect(hit?.params).toEqual({ name: 'ABC123' });

    const wildcard = matcher.match('GET', '/API/Files/Foo/Bar.TXT');
    expect(wildcard?.params).toEqual({ '*': 'Foo/Bar.TXT' });

    const lower = matcher.match('GET', '/api/users/abc123');
    expect(lower?.params).toEqual({ name: 'abc123' });
  });

  it('keeps case-sensitive routers exact', () => {
    const router = createRouter({ caseSensitive: true });
    router.get('/Users/:name', noop);

    const matcher = router.compileMatcher(router.compileRoutes());
    expect(matcher.match('GET', '/users/ABC123')).toBeNull();
    expect(matcher.match('GET', '/Users/ABC123')?.params).toEqual({ name: 'ABC123' });
  });
});
