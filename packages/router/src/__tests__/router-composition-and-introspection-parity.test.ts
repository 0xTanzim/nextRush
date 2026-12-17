import { describe, expect, it } from 'vitest';

import { inspectRouter } from '../ax';
import { createRouter } from '../router';

describe('Router composition, introspection, wildcard Unicode, and reset parity', () => {
  it('preserves strict: true trailing slashes on mounted child routes', () => {
    const parent = createRouter({ strict: true });
    const child = createRouter({ strict: true });

    child.get('/users/', (ctx) => ctx.json({ trailing: true }));
    parent.mountRouter('/api', child);

    const hitTrailing = parent.match('GET', '/api/users/');
    const missNoTrailing = parent.match('GET', '/api/users');

    expect(hitTrailing).not.toBeNull();
    expect(missNoTrailing).toBeNull();
  });

  it('deduplicates router.all() entries to a single { method: "*" } route in inspectRouter()', () => {
    const router = createRouter();
    router.all('/health', (ctx) => ctx.json({ ok: true }));

    const inspection = inspectRouter(router);
    expect(inspection.routes).toHaveLength(1);
    expect(inspection.routes[0]!.method).toBe('*');
    expect(inspection.routes[0]!.path).toBe('/health');
  });

  it('does not corrupt prefix-wildcard capture when case-insensitive Unicode folding changes string length', () => {
    const router = createRouter({ caseSensitive: false });
    router.get('/i\u0307/*', (ctx) => ctx.json({ rest: ctx.params['*'] }));

    const matcher = router.compileMatcher();
    const ctx = { params: {} } as never;
    const id = matcher.matchRouteId('GET', '/\u0130/a/b.txt', ctx);
    expect(id).toBeGreaterThanOrEqual(2);
    expect((ctx as { params: Record<string, string> }).params['*']).toBe('a/b.txt');
  });

  it('resets hasUnsafeStaticKey on Router.reset()', () => {
    const router = createRouter();
    router.get('/unsafe%2Fkey', (ctx) => ctx.json({ ok: true }));
    expect(router.compileMatcher().hasUnsafeStaticKey).toBe(true);

    router.reset();
    router.get('/clean', (ctx) => ctx.json({ ok: true }));
    expect(router.compileMatcher().hasUnsafeStaticKey).toBe(false);
  });
});
