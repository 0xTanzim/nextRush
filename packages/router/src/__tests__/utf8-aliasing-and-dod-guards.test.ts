import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import type { Context, RouteHandler } from '@nextrush/types';
import { createRouter } from '../router';

function makeCtx(path: string, method: 'GET' | 'POST' | 'HEAD' = 'GET'): Context {
  return {
    method,
    path,
    originalPath: path,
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
    next: async () => undefined,
    setNext: () => undefined,
    raw: { req: {} as never, res: {} as never },
  } as unknown as Context;
}

describe('Wave 1: GitHub Issue #82 — UTF-8 route & mount aliasing', () => {
  it('matches static UTF-8 routes for both raw and percent-encoded URLs without duplicate compiled routes', async () => {
    const router = createRouter();
    let hits = 0;
    router.get('/café', (() => {
      hits += 1;
    }) as RouteHandler);
    router.get('/api/日本語', (() => {
      hits += 10;
    }) as RouteHandler);

    expect(router.compileRoutes().filter((r) => !r.autoHead)).toHaveLength(2);

    const mw = router.routes() as (ctx: Context) => void | Promise<void>;
    await mw(makeCtx('/café'));
    await mw(makeCtx('/caf%C3%A9'));
    await mw(makeCtx('/caf%c3%a9'));
    await mw(makeCtx('/api/%E6%97%A5%E6%9C%AC%E8%AA%9E'));
    await mw(makeCtx('/api/日本語'));

    expect(hits).toBe(23);
    expect(router.match('GET', '/caf%C3%A9')).not.toBeNull();
    expect(router.match('HEAD', '/caf%C3%A9')).not.toBeNull();
  });

  it('matches static segments that contain spaces for both raw and percent-encoded request paths', async () => {
    const router = createRouter();
    let hits = 0;
    router.get('/a b', (() => {
      hits += 1;
    }) as RouteHandler);

    expect(router.match('GET', '/a%20b')).not.toBeNull();
    expect(router.match('GET', '/a b')).not.toBeNull();

    const mw = router.routes() as (ctx: Context) => void | Promise<void>;
    await mw(makeCtx('/a%20b'));
    await mw(makeCtx('/a b'));
    expect(hits).toBe(2);
  });

  it('matches mixed literal-space and percent-escape static routes on encode and decode request forms', async () => {
    const router = createRouter();
    let hits = 0;
    router.get('/a%20b c', (() => {
      hits += 1;
    }) as RouteHandler);

    expect(router.match('GET', '/a%20b c')).not.toBeNull();
    expect(router.match('GET', '/a%20b%20c')).not.toBeNull();
    expect(router.match('GET', '/a b c')).not.toBeNull();

    const mw = router.routes() as (ctx: Context) => void | Promise<void>;
    await mw(makeCtx('/a%20b c'));
    await mw(makeCtx('/a%20b%20c'));
    await mw(makeCtx('/a b c'));
    expect(hits).toBe(3);

    expect(router.matchesMountPrefix('/a%20b%20c/orders', '/a%20b c')).toBe('/orders');
    expect(router.matchesMountPrefix('/a b c/orders', '/a%20b c')).toBe('/orders');
  });

  it('property: mixed space and percent-escape static keys always alias encode and decode forms', async () => {
    await fc.assert(
      fc.property(fc.stringMatching(/^[a-z]{1,6}$/), (seg) => {
        const router = createRouter();
        const pattern = `/${seg}%20x y`;
        router.get(pattern, (() => {}) as RouteHandler);
        expect(router.match('GET', pattern)).not.toBeNull();
        expect(router.match('GET', `/${seg}%20x%20y`)).not.toBeNull();
        expect(router.match('GET', `/${seg} x y`)).not.toBeNull();
      }),
      { numRuns: 40 }
    );
  });

  it('matches encodeURI punctuation when a static path also has spaces or non-ASCII', async () => {
    const router = createRouter();
    let spaceHits = 0;
    let utf8Hits = 0;
    router.get('/a b{x}', (() => {
      spaceHits += 1;
    }) as RouteHandler);
    router.get('/café^y', (() => {
      utf8Hits += 1;
    }) as RouteHandler);

    expect(router.match('GET', '/a%20b%7Bx%7D')).not.toBeNull();
    expect(router.match('GET', '/caf%C3%A9%5Ey')).not.toBeNull();

    const mw = router.routes() as (ctx: Context) => void | Promise<void>;
    await mw(makeCtx('/a%20b%7Bx%7D'));
    await mw(makeCtx('/caf%C3%A9%5Ey'));
    expect(spaceHits).toBe(1);
    expect(utf8Hits).toBe(1);

    expect(router.matchesMountPrefix('/a%20b%7Bx%7D/orders', '/a b{x}')).toBe('/orders');
  });

  it('property: space-plus-encodeURI-punctuation static keys match fully encodeURI request forms', async () => {
    const punct = fc.constantFrom('{', '}', '`', '^', '"', '<', '>');
    await fc.assert(
      fc.property(fc.stringMatching(/^[a-z]{1,4}$/), punct, (seg, mark) => {
        const router = createRouter();
        const pattern = `/${seg} ${mark}z`;
        router.get(pattern, (() => {}) as RouteHandler);
        expect(router.match('GET', pattern)).not.toBeNull();
        expect(router.match('GET', encodeURI(pattern))).not.toBeNull();
      }),
      { numRuns: 40 }
    );
  });

  it('respects caseSensitive: true on non-ASCII static aliases without ASCII case folding', async () => {
    const router = createRouter({ caseSensitive: true });
    let matched = 0;
    router.get('/CafÉ', (() => {
      matched += 1;
    }) as RouteHandler);

    const mw = router.routes() as (ctx: Context) => void | Promise<void>;
    await mw(makeCtx('/Caf%C3%89'));
    await mw(makeCtx('/Caf%c3%89'));
    const lowerCtx = makeCtx('/caf%C3%89');
    await mw(lowerCtx);

    expect(matched).toBe(2);
    expect(lowerCtx.status).toBe(404);
  });

  it('matches multi-segment mixed UTF-8 + param routes and mount prefixes', async () => {
    const router = createRouter();
    let seen = '';
    router.get('/café/:drink/naïve', ((ctx) => {
      seen = ctx.params.drink ?? '';
    }) as RouteHandler);

    const mw = router.routes() as (ctx: Context) => void | Promise<void>;
    await mw(makeCtx('/caf%C3%A9/espresso/na%C3%AFve'));
    expect(seen).toBe('espresso');

    expect(router.matchesMountPrefix('/caf%C3%A9/orders/42', '/café')).toBe('/orders/42');
    expect(router.matchesMountPrefix('/caf%C3%A9', '/café')).toBe('/');
    expect(router.matchesMountPrefix('/caf%C3%A9x/orders', '/café')).toBeUndefined();
  });

  it('preserves RFC-029 security walls on encoded dot and slash escapes', async () => {
    const router = createRouter();
    router.get('/café', vi.fn<RouteHandler>());

    const mw = router.routes() as (ctx: Context) => void | Promise<void>;
    const dotCtx = makeCtx('/%2e%2e/caf%C3%A9');
    await mw(dotCtx);
    expect(dotCtx.status).toBe(400);

    const slashEscape = makeCtx('/a/%2f/b');
    await mw(slashEscape);
    expect(slashEscape.status).toBe(404);
  });
});

describe('Wave 1: Bit-5 punctuation safety & classifyAndSplit guards', () => {
  it('never collides bit-5 punctuation pairs (@/`, [/ {, \\/|, ]/}, ^/~, _) across case-insensitive routes', async () => {
    const router = createRouter();
    let hitAt = 0;
    let hitUnder = 0;
    let hitTilde = 0;

    router.get('/zone/@user/:id', (() => {
      hitAt += 1;
    }) as RouteHandler);
    router.get('/zone/user_profile/:id', (() => {
      hitUnder += 1;
    }) as RouteHandler);
    router.get('/zone/~tilde/:id', (() => {
      hitTilde += 1;
    }) as RouteHandler);

    const mw = router.routes() as (ctx: Context) => void | Promise<void>;
    await mw(makeCtx('/zone/@user/1'));
    const backtick = makeCtx('/zone/`user/1');
    await mw(backtick);
    expect(hitAt).toBe(1);
    expect(backtick.status).toBe(404);

    await mw(makeCtx('/zone/user_profile/1'));
    const caret = makeCtx('/zone/^tilde/1');
    await mw(caret);
    await mw(makeCtx('/zone/~tilde/1'));
    expect(hitUnder).toBe(1);
    expect(caret.status).toBe(404);
    expect(hitTilde).toBe(1);
  });

  it('falls back cleanly when path exceeds 32 segments', async () => {
    const router = createRouter();
    const prefix = Array.from({ length: 34 }, (_, i) => `s${i}`).join('/');
    let gotId = '';
    router.get(`/${prefix}/:id`, ((ctx) => {
      gotId = ctx.params.id ?? '';
    }) as RouteHandler);

    const mw = router.routes() as (ctx: Context) => void | Promise<void>;
    const ctx = makeCtx(`/${prefix}/deep-42`);
    await mw(ctx);
    expect(gotId).toBe('deep-42');
    expect(ctx.status).toBe(200);
  });
});

describe('Wave 1: Prefix-partitioned DOD correctness, priority, cap fallback & re-entrancy', () => {
  it('enforces static > param priority regardless of registration order', async () => {
    const router = createRouter();
    const winner: string[] = [];

    router.get('/users/:id/settings', ((ctx) => {
      winner.push(`param:${ctx.params.id}`);
    }) as RouteHandler);
    router.get('/users/special/:section', ((ctx) => {
      winner.push(`static:${ctx.params.section}`);
    }) as RouteHandler);

    const mw = router.routes() as (ctx: Context) => void | Promise<void>;
    await mw(makeCtx('/users/special/billing'));
    await mw(makeCtx('/users/42/settings'));

    expect(winner).toEqual(['static:billing', 'param:42']);
  });

  it('respects caseSensitive: true without | 0x20 folding in DOD', async () => {
    const router = createRouter({ caseSensitive: true });
    let hit = '';
    router.get('/Users/:id', ((ctx) => {
      hit = ctx.params.id ?? '';
    }) as RouteHandler);

    const mw = router.routes() as (ctx: Context) => void | Promise<void>;
    const miss = makeCtx('/users/42');
    await mw(miss);
    expect(miss.status).toBe(404);

    const ok = makeCtx('/Users/42');
    await mw(ok);
    expect(hit).toBe('42');
  });

  it('materializes ctx.params before handler invocation (nested dispatch re-entrancy isolation)', async () => {
    const router = createRouter();
    const mw = router.routes() as (ctx: Context) => void | Promise<void>;
    let outerBefore = '';
    let outerAfter = '';
    let innerSeen = '';

    router.get('/inner/:token', ((ctx) => {
      innerSeen = ctx.params.token ?? '';
    }) as RouteHandler);
    router.get('/outer/:id', (async (ctx) => {
      outerBefore = ctx.params.id ?? '';
      await mw(makeCtx('/inner/secret-9'));
      outerAfter = ctx.params.id ?? '';
    }) as RouteHandler);

    await mw(makeCtx('/outer/first-1'));
    expect(outerBefore).toBe('first-1');
    expect(innerSeen).toBe('secret-9');
    expect(outerAfter).toBe('first-1');
  });

  it('falls back seamlessly to TrieNode when a single (method, depth, prefix) bucket exceeds 32 routes', async () => {
    const router = createRouter();
    let hit = '';
    for (let i = 0; i < 40; i++) {
      router.get(`/api/:tenant/sub${i}/:id`, ((ctx) => {
        hit = `${i}:${ctx.params.tenant}:${ctx.params.id}`;
      }) as RouteHandler);
    }

    const mw = router.routes() as (ctx: Context) => void | Promise<void>;
    await mw(makeCtx('/api/acme/sub38/999'));
    expect(hit).toBe('38:acme:999');
  });

  it('preserves wildcard priority over root param routes', async () => {
    const router = createRouter();
    let winner = '';
    router.get('/:org/:repo', ((ctx) => {
      winner = `param:${ctx.params.org}:${ctx.params.repo}`;
    }) as RouteHandler);
    router.get('/files/*', ((ctx) => {
      winner = `wild:${ctx.params['*']}`;
    }) as RouteHandler);

    const mw = router.routes() as (ctx: Context) => void | Promise<void>;
    await mw(makeCtx('/files/logo.png'));
    expect(winner).toBe('wild:logo.png');
  });
});
