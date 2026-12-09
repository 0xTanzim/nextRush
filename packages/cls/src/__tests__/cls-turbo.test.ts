import { describe, it, expect } from 'vitest';
import assert from 'node:assert/strict';
import {
  ClsContextNotActiveError,
  ClsError,
  ClsUnsupportedRuntimeError,
  clsMiddleware,
  createClsDecorator,
  createClsStore,
  type ClsStore,
} from '../index.js';
import {
  Controller,
  Get,
  registerControllers,
  type AppLike,
  type HttpMethod,
  type RouteContext,
  type RouteHandler,
} from '@nextrush/class';

function mockCtx(headers: Record<string, string> = {}): {
  ctx: { headers: Record<string, string>; get: (k: string) => string | undefined };
} {
  const lower: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    lower[k.toLowerCase()] = v;
  }
  return {
    ctx: {
      headers: lower,
      get: (k: string) => lower[k.toLowerCase()],
    },
  };
}

describe('@nextrush/cls Turbo & Adversarial Suite', () => {
  describe('1. Prototype-key immunity, caller immutability & explicit undefined parity', () => {
    it.each(['dynamic', 'slotted'] as const)(
      'keeps prototype keys isolated and safe in %s mode',
      (mode) => {
        const keys = ['__proto__', 'constructor', 'prototype', 'toString', 'req'] as const;
        const store =
          mode === 'slotted'
            ? createClsStore<Record<string, unknown>>({ keys })
            : createClsStore<Record<string, unknown>>();

        const sym = Symbol('secret-sym');

        store.run({ req: 'r1' }, () => {
          expect(store.has('constructor')).toBe(false);
          expect(store.has('toString')).toBe(false);
          expect(store.has('hasOwnProperty')).toBe(false);
          expect(store.has('prototype')).toBe(false);
          expect(store.has('__proto__')).toBe(false);

          expect(store.get('constructor')).toBeUndefined();
          expect(store.get('toString')).toBeUndefined();
          expect(store.get('prototype')).toBeUndefined();

          store.set('constructor', 'safe-ctor');
          store.set('__proto__', 'safe-proto-val');
          store.set('prototype', 123);
          store.set(sym as unknown as string, 'sym-val');

          expect(store.has('constructor')).toBe(true);
          expect(store.has('__proto__')).toBe(true);
          expect(store.has('prototype')).toBe(true);
          expect(store.has(sym as unknown as string)).toBe(true);

          expect(store.get('constructor')).toBe('safe-ctor');
          expect(store.get('__proto__')).toBe('safe-proto-val');
          expect(store.get('prototype')).toBe(123);
          expect(store.get(sym as unknown as string)).toBe('sym-val');

          const snap = store.all() as Record<PropertyKey, unknown>;
          expect(Object.prototype).not.toHaveProperty('polluted');
          expect(snap['constructor']).toBe('safe-ctor');
          expect(Object.getOwnPropertyDescriptor(snap, '__proto__')?.value).toBe('safe-proto-val');
          expect(snap[sym]).toBe('sym-val');
        });

        const parsed = JSON.parse('{"__proto__":{"polluted":true},"req":"r2"}') as Record<
          string,
          unknown
        >;
        store.run(parsed, () => {
          expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
          expect(store.has('__proto__')).toBe(true);
          expect(store.get('__proto__')).toEqual({ polluted: true });
          expect(store.get('req')).toBe('r2');
        });
      },
    );

    it.each(['dynamic', 'slotted'] as const)(
      'distinguishes explicit undefined from unset in has() (%s)',
      (mode) => {
        const store =
          mode === 'slotted'
            ? createClsStore<{ present?: string; unset?: string; later?: string }>({
                keys: ['present', 'unset', 'later'],
              })
            : createClsStore<{ present?: string; unset?: string; later?: string }>();

        store.run({ present: undefined }, () => {
          expect(store.has('present')).toBe(true);
          expect(store.get('present')).toBeUndefined();
          expect(store.has('unset')).toBe(false);
          expect(store.has('later')).toBe(false);

          store.set('later', undefined);
          expect(store.has('later')).toBe(true);
          expect(() => store.getOrThrow('later')).toThrow(ClsError);

          try {
            store.getOrThrow('later');
            assert.fail('expected error');
          } catch (err) {
            expect(err).toBeInstanceOf(ClsError);
            expect((err as ClsError).code).toBe('CLS_KEY_NOT_FOUND');
          }
        });
      },
    );

    it.each(['dynamic', 'slotted'] as const)(
      'never mutates caller initial object and isolates later caller writes (%s)',
      (mode) => {
        const store =
          mode === 'slotted'
            ? createClsStore<{ a: number; b?: number }>({ keys: ['a', 'b'] })
            : createClsStore<{ a: number; b?: number }>();

        const initial: { a: number; b?: number } = { a: 1 };
        store.run(initial, () => {
          store.set('a', 99);
          store.set('b', 42);
          initial.a = -1;
          expect(store.get('a')).toBe(99);
          expect(store.get('b')).toBe(42);
        });
        expect(initial).toEqual({ a: -1 });
      },
    );
  });

  describe('2. Slotted mode: >32 keys, overflow keys, nesting & 60-way concurrency', () => {
    it('supports >32 slotted keys, undeclared overflow keys, and non-Error unwinds', async () => {
      const keys = Array.from({ length: 40 }, (_, i) => `k${i}`);
      const store = createClsStore<Record<string, unknown>>({ keys });
      const dynSym = Symbol('dyn');

      store.run({ k0: 'outer0', k39: 'outer39' }, () => {
        try {
          store.run({ k0: 'inner0' }, () => {
            store.set('k35', 'inner35');
            store.set('overflowKey', 777);
            store.set(dynSym as unknown as string, 'sym-ok');
            expect(store.get('k0')).toBe('inner0');
            expect(store.get('k35')).toBe('inner35');
            expect(store.get('overflowKey')).toBe(777);
            expect(store.all()).toMatchObject({
              k0: 'inner0',
              k35: 'inner35',
              overflowKey: 777,
            });
            throw 'raw-non-error';
          });
        } catch (err) {
          expect(err).toBe('raw-non-error');
        }

        expect(store.get('k0')).toBe('outer0');
        expect(store.get('k39')).toBe('outer39');
        expect(store.has('k35')).toBe(false);
        expect(store.has('overflowKey')).toBe(false);
        expect(store.has(dynSym as unknown as string)).toBe(false);
      });

      const results = await Promise.all(
        Array.from({ length: 60 }, (_, idx) =>
          store.run({ k0: `req-${idx}`, k38: idx }, async () => {
            await new Promise((r) => setTimeout(r, (60 - idx) % 13));
            store.set('k39', idx * 10);
            store.set(`dyn-${idx % 3}`, idx);
            await new Promise((r) => setTimeout(r, idx % 7));
            return {
              k0: store.get('k0'),
              k38: store.get('k38'),
              k39: store.get('k39'),
              dyn: store.get(`dyn-${idx % 3}`),
            };
          }),
        ),
      );

      for (let i = 0; i < 60; i++) {
        expect(results[i]).toEqual({
          k0: `req-${i}`,
          k38: i,
          k39: i * 10,
          dyn: i,
        });
      }
    });
  });

  describe('3. store.accessor() and store.current() bound handles', () => {
    it.each(['dynamic', 'slotted'] as const)(
      'binds accessor() and current() accurately across active and inactive scopes (%s)',
      async (mode) => {
        const store =
          mode === 'slotted'
            ? createClsStore<{ requestId: string; userId?: string; count: number }>({
                keys: ['requestId', 'userId', 'count'],
              })
            : createClsStore<{ requestId: string; userId?: string; count: number }>();

        const reqAcc = store.accessor('requestId');
        const userAcc = store.accessor('userId');
        const extraAcc = store.accessor('extra' as keyof { requestId: string; count: number });

        expect(reqAcc.get()).toBeUndefined();
        expect(reqAcc.has()).toBe(false);
        expect(() => reqAcc.set('x')).toThrow(ClsContextNotActiveError);
        expect(() => reqAcc.getOrThrow()).toThrow(ClsContextNotActiveError);
        expect(store.current()).toBeUndefined();

        await store.run({ requestId: 'r-100', count: 0 }, async () => {
          const view = store.current();
          expect(view).toBeDefined();
          expect(reqAcc.has()).toBe(true);
          expect(reqAcc.get()).toBe('r-100');
          expect(reqAcc.getOrThrow()).toBe('r-100');
          expect(userAcc.has()).toBe(false);

          userAcc.set(undefined);
          expect(userAcc.has()).toBe(true);
          expect(store.has('userId')).toBe(true);
          expect(() => userAcc.getOrThrow()).toThrow(ClsError);

          view!.set('count', 5);
          expect(store.get('count')).toBe(5);
          extraAcc.set('dyn-100' as never);
          expect(extraAcc.get()).toBe('dyn-100');
          expect(view!.get('extra' as never)).toBe('dyn-100');
          expect(view!.all()).toMatchObject({ requestId: 'r-100', count: 5, extra: 'dyn-100' });
        });

        expect(store.current()).toBeUndefined();
      },
    );
  });

  describe('4. Specialized clsMiddleware (no-setup, skip, zero-arg next, slotted)', () => {
    it('supports skip(ctx) without entering ALS store and passes zero args to next', async () => {
      const store = createClsStore<{ requestId: string; trace?: string }>({
        keys: ['requestId', 'trace'],
      });
      const mw = clsMiddleware(
        store,
        (ctx: { headers: Record<string, string> }) => ({
          requestId: ctx.headers['x-request-id'] ?? 'auto',
        }),
        {
          skip: (ctx) => ctx.headers['x-skip'] === '1',
        },
      );

      let capturedArgsLength = -1;
      let capturedReqId: string | undefined;
      let capturedActive = false;

      const { ctx: normalCtx } = mockCtx({ 'x-request-id': 'req-42' });
      await mw(normalCtx, function nextFn(...args: unknown[]) {
        capturedArgsLength = args.length;
        capturedActive = store.isActive();
        capturedReqId = store.get('requestId');
        return 'ok';
      });
      expect(capturedArgsLength).toBe(0);
      expect(capturedActive).toBe(true);
      expect(capturedReqId).toBe('req-42');

      let skipActive = true;
      let skipCurrent: unknown = 'non-empty';
      const { ctx: skipCtx } = mockCtx({ 'x-skip': '1', 'x-request-id': 'ignored' });
      await mw(skipCtx, () => {
        skipActive = store.isActive();
        skipCurrent = store.current();
        return 'skipped';
      });
      expect(skipActive).toBe(false);
      expect(skipCurrent).toBeUndefined();

      const emptyMw = clsMiddleware(store);
      let activeInsideEmpty = false;
      emptyMw(normalCtx, () => {
        activeInsideEmpty = store.isActive();
        store.set('trace', 'tr-1');
        expect(store.get('trace')).toBe('tr-1');
      });
      expect(activeInsideEmpty).toBe(true);
    });

    it('supports clsMiddleware.slotted zero-intermediate-object setup + skip', () => {
      const store = createClsStore<{ requestId: string; userId: string }>({
        keys: ['requestId', 'userId'],
      });
      const mw = clsMiddleware.slotted(
        store,
        (ctx: { headers: Record<string, string> }, scope) => {
          scope.set('requestId', ctx.headers['x-request-id'] ?? 'gen');
          scope.set('userId', ctx.headers['x-user-id'] ?? 'anon');
        },
        { skip: (ctx) => ctx.headers['x-health'] === '1' },
      );

      const { ctx } = mockCtx({ 'x-request-id': 'slotted-1', 'x-user-id': 'u-9' });
      mw(ctx, () => {
        expect(store.get('requestId')).toBe('slotted-1');
        expect(store.get('userId')).toBe('u-9');
      });

      const { ctx: healthCtx } = mockCtx({ 'x-health': '1' });
      mw(healthCtx, () => {
        expect(store.isActive()).toBe(false);
      });
    });
  });

  describe('5. Optional @nextrush/class createClsDecorator(store)', () => {
    it('extracts typed keys and full snapshots on @Controller methods', async () => {
      const store = createClsStore<{ requestId: string; tenant: string }>({
        keys: ['requestId', 'tenant'],
      });
      const Cls = createClsDecorator(store);

      @Controller('/cls-demo')
      class ClsDemoController {
        @Get('/key')
        byKey(@Cls('requestId') reqId: string) {
          return { reqId };
        }

        @Get('/all')
        allValues(@Cls() all: { requestId?: string; tenant?: string }) {
          return all;
        }
      }

      const routes = new Map<string, RouteHandler>();
      const app: AppLike = {
        route(method: HttpMethod, path: string, handler: RouteHandler) {
          routes.set(`${method} ${path}`, handler);
        },
      };
      registerControllers(app, [ClsDemoController]);

      const makeCtx = (): { ctx: RouteContext; body: () => unknown } => {
        let result: unknown;
        const ctx: RouteContext = {
          method: 'GET',
          path: '/cls-demo/key',
          params: {},
          query: {},
          headers: {},
          state: {},
          req: {} as RouteContext['req'],
          res: {} as RouteContext['res'],
          get: () => undefined,
          body: async () => undefined,
          status() {
            return this;
          },
          setHeader() {
            return this;
          },
          json(v: unknown) {
            result = v;
            return new Response(JSON.stringify(v));
          },
          text(v: string) {
            result = v;
            return new Response(v);
          },
          send(v: unknown) {
            result = v;
            return new Response(String(v));
          },
          redirect() {
            return new Response(null, { status: 302 });
          },
        };
        return { ctx, body: () => result };
      };

      const h1 = makeCtx();
      await store.run({ requestId: 'cls-req-1', tenant: 'acme' }, () =>
        routes.get('GET /cls-demo/key')!(h1.ctx),
      );
      expect(h1.body()).toEqual({ reqId: 'cls-req-1' });

      const h2 = makeCtx();
      await store.run({ requestId: 'cls-req-2', tenant: 'beta' }, () =>
        routes.get('GET /cls-demo/all')!(h2.ctx),
      );
      expect(h2.body()).toEqual({ requestId: 'cls-req-2', tenant: 'beta' });
    });

    it('throws CLS_CLASS_UNAVAILABLE when @nextrush/class decorator factory is missing and covers view/fallback paths', () => {
      const store = createClsStore<{ requestId: string; opt?: string }>({
        keys: ['requestId'],
      });
      const dynStore = createClsStore<{ requestId: string; opt?: string }>();

      expect(() => createClsStore({ storage: null })).toThrow(ClsUnsupportedRuntimeError);

      store.run({ requestId: 'v-1' }, () => {
        const v = store.current()!;
        expect(v.has('requestId')).toBe(true);
        expect(v.has('opt')).toBe(false);
        expect(v.getOrThrow('requestId')).toBe('v-1');
        expect(() => v.getOrThrow('opt')).toThrow(ClsError);
        v.set('opt', 'val');
        expect(v.get('opt')).toBe('val');
      });

      dynStore.run({ requestId: 'd-1' }, () => {
        const v = dynStore.current()!;
        expect(v.has('requestId')).toBe(true);
        expect(v.getOrThrow('requestId')).toBe('d-1');
        expect(() => v.getOrThrow('opt')).toThrow(ClsError);
      });

      const dynAcc = dynStore.accessor('opt');
      expect(dynAcc.get()).toBeUndefined();
      expect(dynAcc.has()).toBe(false);
      expect(() => dynAcc.getOrThrow()).toThrow(ClsContextNotActiveError);
      expect(() => dynAcc.set('x')).toThrow(ClsContextNotActiveError);

      let backing: Record<string, unknown> | undefined;
      const customStore: ClsStore<Record<string, unknown>> = {
        run(init, fn) {
          const prev = backing;
          backing = { ...init };
          try {
            return fn();
          } finally {
            backing = prev;
          }
        },
        get: (k) => backing?.[k as string],
        getOrThrow: (k) => backing![k as string] as NonNullable<unknown>,
        set: (k, v) => {
          backing![k as string] = v;
        },
        has: (k) => backing !== undefined && k in backing,
        all: () => backing,
        isActive: () => backing !== undefined,
        accessor: () => {
          throw new Error('unused');
        },
        current: () => undefined,
      };

      const customEmpty = clsMiddleware(customStore);
      customEmpty(mockCtx().ctx, () => {
        expect(customStore.isActive()).toBe(true);
      });
      const customSkip = clsMiddleware(customStore, (c: { headers: Record<string, string> }) => ({ a: c.headers['a'] }), {
        skip: (c) => c.headers['skip'] === '1',
      });
      customSkip(mockCtx({ skip: '1' }).ctx, () => expect(customStore.isActive()).toBe(false));
      customSkip(mockCtx({ a: 'yes' }).ctx, () => expect(customStore.get('a')).toBe('yes'));

      const customSlottedSkip = clsMiddleware.slotted(
        customStore,
        (c: { headers: Record<string, string> }, scope) => scope.set('a', c.headers['a']),
        { skip: (c) => c.headers['skip'] === '1' },
      );
      customSlottedSkip(mockCtx({ skip: '1' }).ctx, () => expect(customStore.isActive()).toBe(false));
      customSlottedSkip(mockCtx({ a: 'slot-custom' }).ctx, () =>
        expect(customStore.get('a')).toBe('slot-custom'),
      );

      const sym = Symbol.for('@nextrush/class/createParamDecorator');
      const prevFactory = (globalThis as Record<PropertyKey, unknown>)[sym];
      (globalThis as Record<PropertyKey, unknown>)[sym] = undefined;
      try {
        const Cls = createClsDecorator(store);
        expect(() => {
          Cls('requestId')({}, 'handle', 0);
        }).toThrow(ClsError);
      } finally {
        (globalThis as Record<PropertyKey, unknown>)[sym] = prevFactory;
      }
    });
  });
});
