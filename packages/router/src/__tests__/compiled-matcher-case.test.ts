import type { Context, RouteHandler } from '@nextrush/types';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createRouter } from '../router';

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

const exitKinds = ['sync', 'async', 'throwSync', 'throwAsync'] as const;
type ExitKind = (typeof exitKinds)[number];

const word = fc.stringMatching(/^[a-z]{2,6}$/);
const paramValue = fc.stringMatching(/^[A-Za-z0-9]{1,10}$/);

describe('compiled matcher + legacy dispatch case-insensitive binding — property oracle', () => {
  it('binds client-cased params and strips the mount prefix for arbitrary case flips and handler exits', async () => {
    await fc.assert(
      fc.asyncProperty(word, word, word, paramValue, fc.integer({ min: 0 }), fc.integer({ min: 0 }), fc.constantFrom(...exitKinds), async (mountWord, staticWord, wildWord, rawParam, seedA, seedB, exitKind) => {
        const sub = createRouter();
        const seen: { path: string; name: unknown }[] = [];
        const handler: RouteHandler = ((ctx: Context) => {
          seen.push({ path: ctx.path, name: ctx.params.name });
          if (exitKind === 'throwSync') throw new Error('sync-exit');
          if (exitKind === 'throwAsync') return Promise.reject(new Error('async-exit'));
          if (exitKind === 'async') return Promise.resolve();
          return undefined;
        }) as RouteHandler;
        sub.get(`/${staticWord}/:name`, handler);
        sub.get(`/${wildWord}/*`, (() => undefined) as RouteHandler);
        const main = createRouter();
        main.mount(`/${mountWord}`, sub);

        const sentParam = flipCase(rawParam, seedB);
        const requestPath = `/${flipCase(mountWord, seedA)}/${flipCase(staticWord, seedA >> 3)}/${sentParam}`;
        const foldedFull = requestPath.toLowerCase();
        const expectedStripped = `/${staticWord}/${sentParam.toLowerCase()}`;

        const matcher = main.compileMatcher(main.compileRoutes());
        const hit = matcher.match('GET', requestPath);
        expect(hit?.route.pattern).toBe(`/${mountWord}/${staticWord}/:name`);
        expect(hit?.params.name).toBe(sentParam);

        const ctx = createCtx('GET', requestPath);
        let caught: unknown;
        try {
          await main.routes()(ctx, async () => {});
        } catch (err) {
          caught = err;
        }
        if (exitKind === 'throwSync' || exitKind === 'throwAsync') {
          expect(caught).toBeInstanceOf(Error);
          expect((caught as Error).message).toContain('exit');
        } else {
          expect(caught).toBeUndefined();
        }
        expect(seen).toHaveLength(1);
        expect(seen[0]?.name).toBe(sentParam);
        expect(seen[0]?.path).toBe(expectedStripped);
        expect(ctx.path).toBe(foldedFull);
      }),
      { numRuns: 200 }
    );
  });

  it('wildcard values keep client casing under arbitrary case flips', () => {
    fc.assert(
      fc.property(word, word, paramValue, fc.integer({ min: 0 }), (mountWord, wildWord, rawWild, seed) => {
        const sub = createRouter();
        sub.get(`/${wildWord}/*`, (() => undefined) as RouteHandler);
        sub.get('/other/:name', (() => undefined) as RouteHandler);
        const main = createRouter();
        main.mount(`/${mountWord}`, sub);

        const sentWild = flipCase(rawWild, seed);
        const requestPath = `/${flipCase(mountWord, seed >> 5)}/${flipCase(wildWord, seed >> 9)}/${sentWild}`;
        const matcher = main.compileMatcher(main.compileRoutes());
        const hit = matcher.match('GET', requestPath);
        expect(hit?.route.pattern).toBe(`/${mountWord}/${wildWord}/*`);
        expect(hit?.params['*']).toBe(sentWild);
      }),
      { numRuns: 200 }
    );
  });

  it('case-sensitive routers never fold: flipped static segments miss for arbitrary flips', () => {
    fc.assert(
      fc.property(word, paramValue, fc.integer({ min: 1 }), (staticWord, rawParam, seed) => {
        const router = createRouter({ caseSensitive: true });
        router.get(`/${staticWord}/:name`, (() => undefined) as RouteHandler);
        const flipped = `/${flipCase(staticWord, seed)}/${rawParam}`;
        const exact = `/${staticWord}/${rawParam}`;
        const matcher = router.compileMatcher(router.compileRoutes());
        if (flipped !== exact) {
          expect(matcher.match('GET', flipped)).toBeNull();
        }
        expect(matcher.match('GET', exact)?.params.name).toBe(rawParam);
      }),
      { numRuns: 200 }
    );
  });
});
