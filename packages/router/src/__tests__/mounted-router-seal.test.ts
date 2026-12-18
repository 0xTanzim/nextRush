import type { Context, Middleware } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { createRouter } from '../router';

function guard(): Middleware {
  return async (_ctx, next) => next();
}

describe('router.mount() claims the child router it copies', () => {
  it('rejects middleware added to a mounted child', () => {
    const root = createRouter();
    const child = createRouter();
    child.get('/leaf', vi.fn());
    root.mount('/api', child);

    expect(() => child.use(guard())).toThrowError(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    expect(child.isSealed).toBe(true);
    expect(root.isSealed).toBe(false);
  });

  it('rejects routes, groups, redirects, and nested mounts added to a mounted child', () => {
    const root = createRouter();
    const child = createRouter();
    child.get('/leaf', vi.fn());
    root.mount('/api', child);

    const handler = (ctx: Context) => ctx.json({ ok: true });
    expect(() => child.get('/late', handler)).toThrowError(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    expect(() => child.all('/late', handler)).toThrowError(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    expect(() => child.redirect('/a', '/b')).toThrowError(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    expect(() => child.group('/g', () => undefined)).toThrowError(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    expect(() => child.mount('/nested', createRouter())).toThrowError(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
  });

  it('keeps the copy made at mount time when the child is rejected afterwards', () => {
    const root = createRouter();
    const child = createRouter();
    const handler = vi.fn();
    child.get('/leaf', handler);
    root.mount('/api', child);

    expect(() => child.use(guard())).toThrowError(/sealed/i);
    expect(root.match('GET', '/api/leaf')?.handler).toBe(handler);
  });

  it('seals each child of a multi-prefix mount exactly once', () => {
    const root = createRouter();
    const child = createRouter();
    child.get('/leaf', vi.fn());

    root.mount(['/a', '/b'], child);

    expect(child.isSealed).toBe(true);
    expect(root.match('GET', '/a/leaf')).not.toBeNull();
    expect(root.match('GET', '/b/leaf')).not.toBeNull();
  });

  it('restores mutability through the seal control that boot uses for rollback', () => {
    const root = createRouter();
    const child = createRouter();
    child.get('/leaf', vi.fn());
    root.mount('/api', child);

    const control = (child as unknown as Record<symbol, () => { unseal: () => void }>)[
      Symbol.for('nextrush.router.sealControl')
    ];
    control.call(child).unseal();

    expect(() => child.use(guard())).not.toThrow();
    expect(child.isSealed).toBe(false);
  });

  it('keeps an unmounted sibling router mutable', () => {
    const root = createRouter();
    const mounted = createRouter();
    const loose = createRouter();
    mounted.get('/leaf', vi.fn());
    root.mount('/api', mounted);

    expect(() => loose.use(guard())).not.toThrow();
    expect(loose.isSealed).toBe(false);
  });
});
