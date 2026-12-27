import type { Context, Middleware, RouteHandler } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { createRouter } from '../router';

function guard(): Middleware {
  return async (_ctx, next) => next();
}

describe('router.mount() claims the child router it copies', () => {
  it('rejects middleware added to a mounted child', () => {
    const root = createRouter();
    const child = createRouter();
    child.get('/leaf', vi.fn<RouteHandler>());
    root.mount('/api', child);

    expect(() => child.use(guard())).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    expect(child.isSealed).toBe(true);
    expect(root.isSealed).toBe(false);
  });

  it('rejects routes, groups, redirects, and nested mounts added to a mounted child', () => {
    const root = createRouter();
    const child = createRouter();
    child.get('/leaf', vi.fn<RouteHandler>());
    root.mount('/api', child);

    const handler = (ctx: Context) => ctx.json({ ok: true });
    expect(() => child.get('/late', handler)).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    expect(() => child.all('/late', handler)).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    expect(() => child.redirect('/a', '/b')).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    expect(() => child.group('/g', () => undefined)).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    expect(() => child.mount('/nested', createRouter())).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
  });

  it('keeps the copy made at mount time when the child is rejected afterwards', () => {
    const root = createRouter();
    const child = createRouter();
    const handler = vi.fn<RouteHandler>();
    child.get('/leaf', handler);
    root.mount('/api', child);

    expect(() => child.use(guard())).toThrow(/sealed/i);
    expect(root.match('GET', '/api/leaf')?.handler).toBe(handler);
  });

  it('seals each child of a multi-prefix mount exactly once', () => {
    const root = createRouter();
    const child = createRouter();
    child.get('/leaf', vi.fn<RouteHandler>());

    root.mount(['/a', '/b'], child);

    expect(child.isSealed).toBe(true);
    expect(root.match('GET', '/a/leaf')).not.toBeNull();
    expect(root.match('GET', '/b/leaf')).not.toBeNull();
  });

  it('restores mutability through the seal control that boot uses for rollback', () => {
    const root = createRouter();
    const child = createRouter();
    child.get('/leaf', vi.fn<RouteHandler>());
    root.mount('/api', child);

    const control = (child as unknown as Record<symbol, (() => { unseal: () => void }) | undefined>)[
      Symbol.for('nextrush.router.sealControl')
    ];
    expect(control).toBeDefined();
    control!.call(child).unseal();

    expect(() => child.use(guard())).not.toThrow();
    expect(child.isSealed).toBe(false);
  });

  it('seals a router mounted directly even when an app already claimed the same prefix', () => {
    const root = createRouter();
    const child = createRouter();
    child.get('/items', vi.fn<RouteHandler>());
    const control = (
      child as unknown as Record<
        symbol,
        | (() => {
            claimForMount: (p: string, op?: string, owner?: object) => void;
            unseal: (owner?: object) => void;
          })
        | undefined
      >
    )[Symbol.for('nextrush.router.sealControl')];
    expect(control).toBeDefined();
    const appOwner = {};
    control!.call(child).claimForMount('/api', 'app.route()', appOwner);

    root.mount('/api', child);

    expect(root.match('GET', '/api/items')).not.toBeNull();
    expect(child.isSealed).toBe(true);
    expect(() => child.get('/late', (ctx: Context) => ctx.json({ ok: true }))).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    control!.call(child).unseal(appOwner);
    expect(child.isSealed).toBe(true);
  });

  it('does not allow extra public Router.mount() arguments to bypass the standalone mount seal', () => {
    const root = createRouter();
    const child = createRouter();
    child.get('/items', vi.fn<RouteHandler>());

    (root.mount as unknown as (p: string, r: typeof child, bypass: boolean) => void)(
      '/api',
      child,
      true
    );

    expect(child.isSealed).toBe(true);
  });

  it('keeps an unmounted sibling router mutable', () => {
    const root = createRouter();
    const mounted = createRouter();
    const loose = createRouter();
    mounted.get('/leaf', vi.fn<RouteHandler>());
    root.mount('/api', mounted);

    expect(() => loose.use(guard())).not.toThrow();
    expect(loose.isSealed).toBe(false);
  });

  it('keeps the child router sealed when mount fails after partially copying routes onto the parent', () => {
    const root = createRouter();
    root.get('/api/users/:id', vi.fn<RouteHandler>());
    const child = createRouter();
    child.get('/ok', vi.fn<RouteHandler>());
    child.get('/users/:userId', vi.fn<RouteHandler>());

    expect(() => root.mount('/api', child)).toThrow();
    expect(root.match('GET', '/api/ok')).not.toBeNull();
    expect(child.isSealed).toBe(true);
    expect(() => child.use(guard())).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
  });

  it('leaves the child router unsealed when mount fails before copying any route', () => {
    const root = createRouter();
    const child = createRouter();
    child.get('/ok', vi.fn<RouteHandler>());
    root.seal();

    expect(() => root.mount('/api', child)).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    expect(child.isSealed).toBe(false);
    expect(() => child.use(guard())).not.toThrow();
  });

  it('does not retain an orphaned mount record when mounting an explicitly sealed child fails', async () => {
    const { INSPECT_PROVIDER } = await import('@nextrush/stage-meta');
    const root = createRouter();
    const child = createRouter();
    child.get('/ok', vi.fn<RouteHandler>());
    child.seal();

    expect(() => root.mount('/api', child)).toThrow(
      expect.objectContaining({ code: 'NR_APP_SEALED' })
    );
    const inspect = (
      root as unknown as Record<
        typeof INSPECT_PROVIDER,
        (() => { data: { mounts: readonly unknown[] } }) | undefined
      >
    )[INSPECT_PROVIDER];
    if (inspect === undefined) throw new Error('missing INSPECT_PROVIDER');
    const snapshot = inspect.call(root).data;
    expect(snapshot.mounts).toHaveLength(0);
  });

  it('leaves the child router unsealed and unmounted when copying the first route throws and avoids compileRoutes()', async () => {
    const { INSPECT_PROVIDER } = await import('@nextrush/stage-meta');
    const root = createRouter();
    root.get('/api/ok', vi.fn<RouteHandler>());
    const child = createRouter();
    child.get('/ok', vi.fn<RouteHandler>());
    const compileSpy = vi.spyOn(child, 'compileRoutes');

    expect(() => root.mount('/api', child)).toThrow(/Route conflict/);
    expect(compileSpy).not.toHaveBeenCalled();

    expect(child.isSealed).toBe(false);
    const inspect = (
      root as unknown as Record<
        typeof INSPECT_PROVIDER,
        (() => { data: { mounts: readonly unknown[] } }) | undefined
      >
    )[INSPECT_PROVIDER];
    if (inspect === undefined) throw new Error('missing INSPECT_PROVIDER');
    const snapshot = inspect.call(root).data;
    expect(snapshot.mounts).toHaveLength(0);
    expect(() => child.use(guard())).not.toThrow();
    expect(() => root.mount('/v2', child)).not.toThrow();
    expect(compileSpy).not.toHaveBeenCalled();
    compileSpy.mockRestore();
  });
});
