import { describe, expect, it, vi } from 'vitest';
import {
  DYNAMIC_OVERFLOW_ROUTE_ID,
  TELEMETRY_CARRIER_KEY,
  UNMATCHED_ROUTE_ID,
} from '@nextrush/stage-meta';
import type { Context, TelemetryObserver } from '@nextrush/types';
import { createRouter } from '../router';
import { allocRouteId, createRouteIdTable, MAX_DENSE_ROUTE_ID, resetRouteIdTable } from '../route-id';
import { methodToId } from '../compiled-trie';

function createMockContext(method: string, path: string, observer?: TelemetryObserver): Context {
  const ctx = {
    method: method as Context['method'],
    path,
    originalPath: path,
    params: {},
    status: 200,
    headers: {},
    query: {},
    state: {},
    set: vi.fn(),
    get: vi.fn(),
    json: vi.fn(),
    text: vi.fn(),
  } as unknown as Context;
  if (observer !== undefined) {
    (ctx as unknown as Record<symbol, unknown>)[TELEMETRY_CARRIER_KEY] = {
      observer,
      token: { reqId: 'req-1' },
    };
  }
  return ctx;
}

describe('routeId allocation and telemetry seam', () => {
  it('allocates dense uint16 routeIds starting at 2 and overflows to DYNAMIC_OVERFLOW_ROUTE_ID (1)', () => {
    const table = createRouteIdTable();
    expect(UNMATCHED_ROUTE_ID).toBe(0);
    expect(DYNAMIC_OVERFLOW_ROUTE_ID).toBe(1);

    expect(allocRouteId(table, 'GET', '/a')).toBe(2);
    expect(allocRouteId(table, 'POST', '/a')).toBe(3);

    table.nextId = MAX_DENSE_ROUTE_ID;
    expect(allocRouteId(table, 'GET', '/last')).toBe(MAX_DENSE_ROUTE_ID);
    expect(allocRouteId(table, 'GET', '/overflow-1')).toBe(DYNAMIC_OVERFLOW_ROUTE_ID);
    expect(allocRouteId(table, 'GET', '/overflow-2')).toBe(DYNAMIC_OVERFLOW_ROUTE_ID);

    resetRouteIdTable(table);
    expect(allocRouteId(table, 'GET', '/after-reset')).toBe(2);
  });

  it('reuses autoHead routeId when explicit HEAD replaces autoHead', () => {
    const router = createRouter();
    router.get('/users', async (ctx) => {
      ctx.status = 200;
    });

    const getMatch = router.match('GET', '/users');
    const autoHeadMatch = router.match('HEAD', '/users');
    expect(getMatch?.routeId).toBe(2);
    expect(getMatch?.routePattern).toBe('/users');
    expect(autoHeadMatch?.routeId).toBe(3);
    expect(autoHeadMatch?.routePattern).toBe('/users');

    router.head('/users', async (ctx) => {
      ctx.status = 204;
    });
    const explicitHeadMatch = router.match('HEAD', '/users');
    expect(explicitHeadMatch?.routeId).toBe(3);

    router.post('/users', async (ctx) => {
      ctx.status = 201;
    });
    const postMatch = router.match('POST', '/users');
    expect(postMatch?.routeId).toBe(4);
  });

  it('resets routeId allocation on Router.reset()', () => {
    const router = createRouter();
    router.get('/first', async (ctx) => {
      ctx.status = 200;
    });
    expect(router.match('GET', '/first')?.routeId).toBe(2);

    router.reset();
    expect(router.match('GET', '/first')).toBeNull();

    router.get('/second', async (ctx) => {
      ctx.status = 200;
    });
    expect(router.match('GET', '/second')?.routeId).toBe(2);
    expect(router.match('GET', '/second')?.routePattern).toBe('/second');
  });

  it('notifies TelemetryObserver on matched static, param, and QUERY routes, and skips on UNMATCHED', async () => {
    const router = createRouter();
    router.get('/health', async (ctx) => {
      ctx.status = 200;
    });
    router.get('/users/:id', async (ctx) => {
      ctx.status = 200;
    });
    router.query('/search', async (ctx) => {
      ctx.status = 200;
    });

    const dispatch = router.routes();
    const onRouteMatched = vi.fn();
    const observer: TelemetryObserver = {
      onRequestStart: () => undefined,
      onRouteMatched,
      onRequestEnd: () => undefined,
    };

    await (dispatch as (ctx: Context) => void | Promise<void>)(createMockContext('GET', '/health', observer));
    expect(onRouteMatched).toHaveBeenLastCalledWith(
      { reqId: 'req-1' },
      2,
      '/health',
      methodToId('GET')
    );

    await (dispatch as (ctx: Context) => void | Promise<void>)(createMockContext('GET', '/users/42', observer));
    expect(onRouteMatched).toHaveBeenLastCalledWith(
      { reqId: 'req-1' },
      4,
      '/users/:id',
      methodToId('GET')
    );

    await (dispatch as (ctx: Context) => void | Promise<void>)(createMockContext('QUERY', '/search', observer));
    expect(onRouteMatched).toHaveBeenLastCalledWith(
      { reqId: 'req-1' },
      6,
      '/search',
      methodToId('QUERY')
    );
    expect(methodToId('QUERY')).toBe(9);

    onRouteMatched.mockClear();
    const unmatchedCtx = createMockContext('GET', '/does-not-exist', observer);
    await (dispatch as (ctx: Context) => void | Promise<void>)(unmatchedCtx);
    expect(unmatchedCtx.status).toBe(404);
    expect(onRouteMatched).not.toHaveBeenCalled();
    expect(router.match('GET', '/does-not-exist')).toBeNull();
  });
});
