import type { Context, RouteHandler } from '@nextrush/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRouter, Router } from '../router';

function createMockContext(overrides: Partial<Context> = {}): Context {
  return {
    method: 'GET',
    path: '/',
    params: {},
    query: {},
    body: undefined,
    headers: {},
    status: 200,
    state: {},
    json: vi.fn(),
    send: vi.fn(),
    html: vi.fn(),
    redirect: vi.fn(),
    set: vi.fn(),
    get: vi.fn(),
    next: vi.fn(),
    raw: {
      req: {} as never,
      res: {} as never,
    },
    ...overrides,
  } as Context;
}

describe('SEC-02: case-fold path-prefix authorization bypass (P1)', () => {
  let router: Router;
  let handler: RouteHandler;

  beforeEach(() => {
    router = createRouter();
    handler = vi.fn();
    router.get('/admin/users', handler);
  });

  it('3.1: dispatches a mixed-case request while a naive raw-ctx.path prefix guard never fires', () => {
    const rawPath = '/ADMIN/users';
    const guardWouldFire = rawPath.startsWith('/admin');

    const match = router.match('GET', rawPath);

    expect(guardWouldFire).toBe(false);
    expect(match).not.toBeNull();
    expect(match?.handler).toBe(handler);
  });

  it('3.1: a trailing-slash variant also dispatches while failing a naive equality guard', () => {
    const rawPath = '/admin/users/';
    const naiveGuard = (path: string): boolean => path === '/admin/users';
    const guardWouldFire = naiveGuard(rawPath);

    const match = router.match('GET', rawPath);

    expect(guardWouldFire).toBe(false);
    expect(match).not.toBeNull();
  });

  it('3.1: a repeated-slash variant also dispatches while failing a naive equality guard', () => {
    const rawPath = '//admin//users';
    const naiveGuard = (path: string): boolean => path === '/admin/users';
    const guardWouldFire = naiveGuard(rawPath);

    const match = router.match('GET', rawPath);

    expect(guardWouldFire).toBe(false);
    expect(match).not.toBeNull();
  });
});

describe('SEC-09: no dot-segment normalization (P2)', () => {
  let router: Router;

  beforeEach(() => {
    router = createRouter();
    router.get('/api/webhooks/handler', vi.fn<RouteHandler>());
    router.get('/admin', vi.fn<RouteHandler>());
    router.get('/users/:id', vi.fn<RouteHandler>());
    router.get('/files/*', vi.fn<RouteHandler>());
  });

  it.each([
    ['/api/webhooks/../admin', 'literal dot segment'],
    ['/api/./users', 'single-dot segment'],
    ['/../..', 'leading dot segments past root'],
  ])(
    '3.2: %s (%s) is never rejected — it either 404s or resolves past its own directory, both unsafe for a canonical-path contract',
    (path) => {
      const match = router.match('GET', path);

      expect(match).toBeNull();
    }
  );

  it('3.2: a percent-encoded double-dot segment is likewise passed through as an opaque literal segment', () => {
    const match = router.match('GET', '/api/%2e%2e/admin');
    expect(match).toBeNull();
  });

  it('3.2: a two-character segment starting with a dot but not a double-dot is not flagged as a traversal segment', () => {
    router.get('/files/.x', vi.fn<RouteHandler>());
    const match = router.match('GET', '/files/.x');
    expect(match).not.toBeNull();
  });

  it('3.2: a dot as filename content (not a traversal segment) is accepted and dispatches normally', () => {
    router.get('/files/archive.tar.gz', vi.fn<RouteHandler>());
    const match = router.match('GET', '/files/archive.tar.gz');
    expect(match).not.toBeNull();
  });
});

describe('3.3: published-path contract (ctx.path / ctx.originalPath)', () => {
  it('3.3: the router publishes the canonical path onto ctx.path and preserves the raw target on ctx.originalPath', async () => {
    const router = createRouter();
    let seenPath = '';
    let seenOriginal: string | undefined;
    router.get('/admin/users', (ctx) => {
      seenPath = ctx.path;
      seenOriginal = ctx.originalPath;
    });

    const ctx = createMockContext({ path: '/ADMIN/users?x=1' });
    const middleware = router.routes();
    await middleware(ctx, async () => {});

    expect(seenPath).toBe('/admin/users');
    expect(seenOriginal).toBe('/ADMIN/users?x=1');
    expect(seenPath).not.toContain('?');
  });

  it('3.3: both ctx.path and ctx.originalPath are populated on a 404 (no route matched)', async () => {
    const router = createRouter();
    router.get('/users', () => undefined);

    const ctx = createMockContext({ path: '/USERS/999' });
    const middleware = router.routes();
    await middleware(ctx, async () => {});

    expect(ctx.status).toBe(404);
    expect(ctx.path).toBe('/users/999');
    expect((ctx as unknown as { originalPath?: string }).originalPath).toBe('/USERS/999');
  });

  it('a mocked ctx not yet touched by router dispatch has no originalPath — optional field, absent by default', () => {
    const ctx = createMockContext({ path: '/ADMIN/users' });
    expect((ctx as unknown as { originalPath?: string }).originalPath).toBeUndefined();
  });

  it('3.3: a dot-segment request rejected by dispatch sets 400 and still populates ctx.originalPath', async () => {
    const router = createRouter();
    router.get('/admin', vi.fn<RouteHandler>());

    const ctx = createMockContext({ path: '/../admin' });
    const middleware = router.routes();
    let nextCalled = false;
    await middleware(ctx, async () => {
      nextCalled = true;
    });

    expect(ctx.status).toBe(400);
    expect((ctx as unknown as { originalPath?: string }).originalPath).toBe('/../admin');
    expect(nextCalled).toBe(false);
  });
});
