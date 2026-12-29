import { appFetch } from '../_test-fetch';
import { createApp } from '@nextrush/core';
import { trace } from '@nextrush/ax';
import type { Context, RouteHandler } from '@nextrush/types';
import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createRouter } from '@nextrush/router';

function flipCase(value: string, seed: number): string {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const ch = value.charAt(i);
    out += ((seed >>> (i % 31)) & 1) === 1 ? ch.toUpperCase() : ch.toLowerCase();
  }
  return out;
}

function createCtx(method: string, path: string): Context {
  let stored: () => Promise<void> = () => Promise.resolve();
  return {
    method,
    path,
    params: {},
    query: {},
    body: undefined,
    headers: {},
    status: 200,
    state: {},
    responded: false,
    json: vi.fn(),
    send: vi.fn(),
    html: vi.fn(),
    redirect: vi.fn(),
    set: vi.fn(),
    get: vi.fn(),
    setNext: (fn: () => Promise<void>) => {
      stored = fn;
    },
    next: () => stored(),
    raw: { req: {}, res: {} },
  } as unknown as Context;
}

const word = fc.stringMatching(/^[a-z]{2,6}$/);
const paramValue = fc.stringMatching(/^[A-Za-z0-9]{1,8}$/);
const exitKinds = ['sync', 'async', 'throwSync', 'throwAsync'] as const;

describe('nested baked mount prefix composition — property oracle', () => {
  it('composes 2-level and 3-level mount prefixes for dispatch stripping, compiled IR, and derived HEAD', async () => {
    await fc.assert(
      fc.property(
        word,
        word,
        word,
        word,
        paramValue,
        fc.integer({ min: 0 }),
        fc.constantFrom(...exitKinds),
        fc.constantFrom('GET', 'HEAD'),
        async (p1, p2, p3, leafSeg, rawParam, seed, exitKind, method) => {
          const leaf = createRouter();
          const seen: { path: string; id: unknown }[] = [];
          const handler: RouteHandler = ((ctx: Context) => {
            seen.push({ path: ctx.path, id: ctx.params.id });
            if (exitKind === 'throwSync') throw new Error('sync-boom');
            if (exitKind === 'throwAsync') return Promise.reject(new Error('async-boom'));
            if (exitKind === 'async') return Promise.resolve();
            return undefined;
          }) as RouteHandler;
          leaf.get(`/${leafSeg}/:id`, handler);

          const mid = createRouter();
          mid.mount(`/${p3}`, leaf);

          const outer = createRouter();
          outer.mount(`/${p2}`, mid);

          const root = createRouter();
          root.mount(`/${p1}`, outer);

          const expectedComposedPrefix = `/${p1}/${p2}/${p3}`;
          const compiled = root.compileRoutes();
          const routeGet = compiled.find((r) => r.method === 'GET');
          const routeHead = compiled.find((r) => r.method === 'HEAD');
          expect(routeGet?.mountPrefix).toBe(expectedComposedPrefix);
          expect(routeHead?.mountPrefix).toBe(expectedComposedPrefix);

          const sentParam = flipCase(rawParam, seed);
          const reqPath = `/${flipCase(p1, seed >> 1)}/${flipCase(p2, seed >> 3)}/${flipCase(p3, seed >> 5)}/${flipCase(leafSeg, seed >> 7)}/${sentParam}`;
          const expectedRestored = reqPath.toLowerCase();
          const expectedInner = `/${leafSeg}/${sentParam.toLowerCase()}`;

          const ctx = createCtx(method, reqPath);
          let caught: unknown;
          try {
            await root.routes()(ctx, async () => {});
          } catch (err) {
            caught = err;
          }

          if (exitKind === 'throwSync' || exitKind === 'throwAsync') {
            expect(caught).toBeInstanceOf(Error);
          } else {
            expect(caught).toBeUndefined();
          }

          expect(seen).toHaveLength(1);
          expect(seen[0]?.path).toBe(expectedInner);
          expect(seen[0]?.id).toBe(sentParam);
          expect(ctx.path).toBe(expectedRestored);
        }
      ),
      { numRuns: 200 }
    );
  });

  it('handles root "/" outer or middle mounts without corrupting inner prefix composition', async () => {
    await fc.assert(
      fc.property(word, word, fc.boolean(), async (seg, leafSeg, rootOuter) => {
        const leaf = createRouter();
        let seenPath = '';
        leaf.get(`/${leafSeg}`, (ctx) => {
          seenPath = ctx.path;
        });

        const mid = createRouter();
        const root = createRouter();
        if (rootOuter) {
          mid.mount(`/${seg}`, leaf);
          root.mount('/', mid);
        } else {
          mid.mount('/', leaf);
          root.mount(`/${seg}`, mid);
        }

        const compiled = root.compileRoutes();
        expect(compiled[0]?.mountPrefix).toBe(`/${seg}`);

        const ctx = createCtx('GET', `/${seg}/${leafSeg}`);
        await root.routes()(ctx, async () => {});
        expect(seenPath).toBe(`/${leafSeg}`);
        expect(ctx.path).toBe(`/${seg}/${leafSeg}`);
      }),
      { numRuns: 200 }
    );
  });

  it('app.fetch + terminal middleware + AX trace preserve composed prefix on nested baked mounts', async () => {
    const leaf = createRouter();
    leaf.get('/items/:id', (ctx) => {
      ctx.json({
        path: ctx.path,
        originalPath: ctx.originalPath,
        id: ctx.params.id,
      });
    });

    const v1 = createRouter();
    v1.mount('/v1', leaf);

    const root = createRouter();
    const app = createApp({ router: root });
    app.route('/api', v1);
    app.use((ctx) => {
      ctx.status = 418;
      ctx.send('shadowed');
    });

    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/api/v1/items/42'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      path: '/items/42',
      originalPath: '/api/v1/items/42',
      id: '42',
    });

    const headRes = await appFetch(app, new Request('http://localhost/api/v1/items/42', { method: 'HEAD' }));
    expect(headRes.status).toBe(200);

    const traced = await trace(app, '/api/v1/items/42');
    expect(traced.hops.some((h) => h.name === 'router:/api/v1')).toBe(true);

    await app.close();
  });
});
