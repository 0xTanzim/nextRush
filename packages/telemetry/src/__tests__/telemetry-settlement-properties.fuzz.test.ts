import { appFetch, fetchFor } from './_test-fetch';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createTelemetry, nameMiddleware } from '../index';

type RouteKind =
  | 'static'
  | 'param'
  | 'constrained'
  | 'wildcard'
  | 'autoHead'
  | 'all'
  | 'traceFalse';

type ThrowMode = 'none' | 'sync' | 'async';

interface SettlementCase {
  readonly routeKind: RouteKind;
  readonly guardBlocksAdmin: boolean;
  readonly sharedMw: boolean;
  readonly throwMode: ThrowMode;
  readonly itemId: number;
  readonly useInvalidConstraint: boolean;
}

function expectedPath(cfg: SettlementCase): { method: string; path: string; pattern: string } {
  switch (cfg.routeKind) {
    case 'static':
      return { method: 'GET', path: '/static', pattern: '/static' };
    case 'param':
      return { method: 'GET', path: `/items/${cfg.itemId}`, pattern: '/items/:id' };
    case 'constrained':
      return {
        method: 'GET',
        path: cfg.useInvalidConstraint ? '/orders/abc' : `/orders/${cfg.itemId}`,
        pattern: '/orders/:id<int>',
      };
    case 'wildcard':
      return { method: 'GET', path: `/files/a/b/${cfg.itemId}`, pattern: '/files/*' };
    case 'autoHead':
      return { method: 'HEAD', path: '/headable', pattern: '/headable' };
    case 'all':
      return { method: 'POST', path: '/any', pattern: '/any' };
    case 'traceFalse':
      return { method: 'GET', path: '/quiet', pattern: '/quiet' };
  }
}

describe('telemetry settlement property fuzz', () => {
  it('records exact 1x onRequestEnd status parity across mixed routes, guards, shared middleware, and throws', async () => {
    await fc.assert(
      fc.property(
        fc.record({
          routeKind: fc.constantFrom<RouteKind>(
            'static',
            'param',
            'constrained',
            'wildcard',
            'autoHead',
            'all',
            'traceFalse'
          ),
          guardBlocksAdmin: fc.boolean(),
          sharedMw: fc.boolean(),
          throwMode: fc.constantFrom<ThrowMode>('none', 'sync', 'async'),
          itemId: fc.integer({ min: 1, max: 999 }),
          useInvalidConstraint: fc.boolean(),
        }),
        async (cfg: SettlementCase) => {
          const ends: number[] = [];
          const matched: { pattern: string; methodId: number }[] = [];
          const tel = createTelemetry({
            serviceName: 'settlement-fuzz',
            sampling: { ratio: 1 },
          });
          const baseEnd = tel.observer.onRequestEnd.bind(tel.observer);
          tel.observer.onRequestEnd = (token, status, reqBytes, resBytes, aborted, error) => {
            ends.push(status);
            return baseEnd(token, status, reqBytes, resBytes, aborted, error);
          };
          const baseMatched = tel.observer.onRouteMatched?.bind(tel.observer);
          tel.observer.onRouteMatched = (token, routeId, pattern, methodId) => {
            matched.push({ pattern, methodId });
            baseMatched?.(token, routeId, pattern, methodId);
          };

          const app = createApp({ router: createRouter(), telemetry: tel });
          if (cfg.sharedMw) {
            app.use(
              nameMiddleware('shared-mw', async (ctx, next) => {
                ctx.state.shared = true;
                await next();
              })
            );
          }
          app.use(async (ctx, next) => {
            if (cfg.guardBlocksAdmin && ctx.path.startsWith('/admin')) {
              ctx.status = 401;
              ctx.body = { error: 'unauthorized' };
              return;
            }
            await next();
          });

          const respondOk = (ctx: {
            status: number;
            json: (v: unknown) => void;
            body?: unknown;
            method: string;
          }): void => {
            if (cfg.throwMode === 'sync') {
              throw Object.assign(new Error('fuzz-sync'), { status: 500, code: 'FUZZ_SYNC' });
            }
            ctx.status = 200;
            if (ctx.method !== 'HEAD') {
              ctx.json({ ok: true, shared: cfg.sharedMw });
            } else {
              ctx.body = '';
            }
          };

          const respondOkAsync = async (ctx: {
            status: number;
            json: (v: unknown) => void;
            body?: unknown;
            method: string;
          }): Promise<void> => {
            if (cfg.throwMode === 'async') {
              await Promise.resolve();
              throw Object.assign(new Error('fuzz-async'), { status: 500, code: 'FUZZ_ASYNC' });
            }
            if (cfg.throwMode === 'sync') {
              respondOk(ctx);
              return;
            }
            await Promise.resolve();
            respondOk(ctx);
          };

          app.get('/static', respondOkAsync);
          app.get('/items/:id', respondOkAsync);
          app.get('/orders/:id<int>', respondOkAsync);
          app.get('/files/*', respondOkAsync);
          app.get('/headable', respondOkAsync);
          app.all('/any', respondOkAsync);
          app.get('/quiet', { trace: false }, respondOkAsync);
          app.get('/admin/secret', respondOkAsync);

          app.setErrorHandler((err, ctx) => {
            ctx.status = (err as { status?: number }).status ?? 500;
            ctx.json({ err: err.message });
          });
          await app.ready();

          const target = expectedPath(cfg);
          const adminProbe = cfg.guardBlocksAdmin
            ? await appFetch(app, new Request('http://localhost/admin/secret'))
            : undefined;

          const res = await appFetch(app, 
            new Request(`http://localhost${target.path}`, { method: target.method })
          );

          if (adminProbe !== undefined) {
            expect(adminProbe.status).toBe(401);
            expect(matched.some((m) => m.pattern === '/admin/secret')).toBe(false);
          }

          expect(ends.length).toBeGreaterThanOrEqual(1);
          expect(ends[ends.length - 1]).toBe(res.status);

          const requestEnds = ends.slice(adminProbe === undefined ? 0 : 1);
          expect(requestEnds).toEqual([res.status]);

          if (cfg.routeKind === 'constrained' && cfg.useInvalidConstraint) {
            expect(res.status).toBe(404);
            expect(matched.some((m) => m.pattern === '/orders/:id<int>')).toBe(false);
          } else if (cfg.throwMode !== 'none') {
            expect(res.status).toBe(500);
            expect(matched.some((m) => m.pattern === target.pattern)).toBe(true);
          } else {
            expect(res.status).toBe(200);
            expect(matched.some((m) => m.pattern === target.pattern)).toBe(true);
            if (cfg.routeKind === 'autoHead') {
              expect(matched.some((m) => m.pattern === '/headable' && m.methodId === 5)).toBe(true);
            }
            if (cfg.routeKind === 'all') {
              expect(matched.some((m) => m.pattern === '/any' && m.methodId === 1)).toBe(true);
            }
          }

          await app.close();
        }
      ),
      { seed: 20260315, numRuns: 36 }
    );
  });

  it('settles armed fetch timeout 504 and client abort 499 exactly once under createTelemetry', async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom<'timeout' | 'abort'>('timeout', 'abort'),
        async (mode) => {
          const ends: number[] = [];
          const tel = createTelemetry({
            serviceName: 'deadline-abort-fuzz',
            sampling: { ratio: 1 },
          });
          const baseEnd = tel.observer.onRequestEnd.bind(tel.observer);
          tel.observer.onRequestEnd = (token, status, reqBytes, resBytes, aborted, error) => {
            ends.push(status);
            return baseEnd(token, status, reqBytes, resBytes, aborted, error);
          };

          if (mode === 'timeout') {
            const app = createApp({
              router: createRouter(),
              telemetry: tel,
            });
            app.get('/hang', async (ctx) => {
              await new Promise<void>((resolve) => setTimeout(resolve, 80));
              ctx.status = 200;
              ctx.body = 'late';
            });
            await app.ready();
            const res = await fetchFor(app, { timeout: 20 })(new Request('http://localhost/hang'));
            expect(res.status).toBe(504);
            expect(ends).toEqual([504]);
            await app.close();
            return;
          }

          const app = createApp({ router: createRouter(), telemetry: tel });
          let release!: () => void;
          app.get('/hang', () =>
            new Promise<void>((resolve) => {
              release = resolve;
            })
          );
          await app.ready();
          const ac = new AbortController();
          const pending = appFetch(app, new Request('http://localhost/hang', { signal: ac.signal }));
          ac.abort();
          release();
          let status = 499;
          try {
            const res = await pending;
            status = res.status;
          } catch {
            status = 499;
          }
          expect(status).toBe(499);
          expect(ends).toEqual([499]);
          await app.close();
        }
      ),
      { seed: 20260315, numRuns: 6 }
    );
  });
});
