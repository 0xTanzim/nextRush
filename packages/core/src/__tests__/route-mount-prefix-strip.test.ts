import type { Context, Middleware } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createPrefixMount, normalizeMountPrefix } from '../route-mount';
import { createMockContext } from './_shared/create-mock-context';
describe('mount prefix strip without a router-provided equivalence', () => {
  const observeInside = (seen: { value?: string }): Middleware =>
    ((ctx: Context, next: () => Promise<void>): Promise<void> => {
      seen.value = ctx.path;
      return next();
    }) as Middleware;

  it.each([
    ['/a b', '/a%20b/secret', '/secret'],
    ['/a%20b', '/a b/secret', '/secret'],
    ['/café', '/caf%C3%A9/secret', '/secret'],
    ['/api', '/api/secret', '/secret'],
  ])('strips prefix %s from %s down to %s', async (prefix, requestPath, expected) => {
    const seen: { value?: string } = {};
    const mount = createPrefixMount(normalizeMountPrefix(prefix), observeInside(seen));
    const ctx = createMockContext({ path: requestPath });

    await mount(ctx, () => Promise.resolve());

    expect(seen.value).toBe(expected);
    expect(ctx.path).toBe(requestPath);
  });

  it.each([
    ['/a b', '/a%20bc/secret'],
    ['/a/b', '/a%2Fb/secret'],
    ['/a%ZZb', '/a%ZZb/secret'],
    ['/a b', '/a%/secret'],
  ])('does not match or throw for prefix %s against %s', async (prefix, requestPath) => {
    const seen: { value?: string } = {};
    const mount = createPrefixMount(normalizeMountPrefix(prefix), observeInside(seen));
    const ctx = createMockContext({ path: requestPath });

    await mount(ctx, () => Promise.resolve());

    if (prefix === requestPath.slice(0, prefix.length) && requestPath.charCodeAt(prefix.length) === 47) {
      expect(seen.value).toBe('/secret');
    } else {
      expect(seen.value).toBeUndefined();
    }
  });
});
