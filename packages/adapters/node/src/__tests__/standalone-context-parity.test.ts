import { describe, expect, it } from 'vitest';
import { AbstractContextBase, EMPTY_QUERY } from '@nextrush/runtime/core';
import { WebContextBase } from '@nextrush/runtime/web';
import { OUTGOING_RESPONSE, SET_TRUSTED_HEADERS } from '@nextrush/http-codec/symbols';
import { DISPATCH_SETTLED_SYNC, STREAM_OBSERVER_KEY } from '@nextrush/stage-meta';
import { NodeContext } from '../context';
import { createMockRequest, createMockResponse } from './_shared/mock-response';

const TELEMETRY_CARRIER_KEY = Symbol.for('nr.telemetryCarrier');
const INGRESS_TIME_KEY = Symbol.for('nr.ingressMs');
const TRY_SKIP_UNCOMPRESSED = Symbol.for('nr.skipZ');

describe('WS-2 standalone NodeContext parity across 19-slot contract table', () => {
  it('decouples from WebContextBase while preserving EMPTY_QUERY singleton, setters, and internal symbols', () => {
    const { res } = createMockResponse();
    const ctx = new NodeContext(
      createMockRequest({ method: 'POST', url: '/items?a=1&b=2', headers: { 'content-length': '42' } }),
      res
    );

    expect(ctx instanceof AbstractContextBase).toBe(true);
    expect(ctx instanceof WebContextBase).toBe(false);
    expect(ctx.platform).toBeUndefined();
    expect(ctx.url).toBe('/items?a=1&b=2');
    expect(ctx.bodyLength).toBe(42);
    expect(ctx.query).toEqual({ a: '1', b: '2' });

    ctx.query = { override: 'yes' };
    expect(ctx.query).toEqual({ override: 'yes' });

    ctx.headers = { 'x-over': 'val' };
    expect(ctx.get('X-OVER')).toBe('val');

    expect(ctx.originalPath).toBe('/items');
    ctx.originalPath = '/MOUNT/items';
    expect(ctx.originalPath).toBe('/MOUNT/items');

    expect(ctx._peekState()).toBeUndefined();
    ctx.state = { user: 'alice' };
    expect(ctx._peekState()).toEqual({ user: 'alice' });

    const noQueryCtx = new NodeContext(
      createMockRequest({ method: 'GET', url: '/plain' }),
      createMockResponse().res
    );
    expect(noQueryCtx.query).toBe(EMPTY_QUERY);

    const sym = ctx as unknown as Record<symbol, unknown>;
    expect(sym[DISPATCH_SETTLED_SYNC]).toBeUndefined();
    sym[DISPATCH_SETTLED_SYNC] = true;
    expect(sym[DISPATCH_SETTLED_SYNC]).toBe(true);
    sym[DISPATCH_SETTLED_SYNC] = false;
    expect(sym[DISPATCH_SETTLED_SYNC]).toBeUndefined();

    expect(ctx._telActive).toBe(false);
    sym[TELEMETRY_CARRIER_KEY] = { c: 1 };
    sym[STREAM_OBSERVER_KEY] = { s: 2 };
    sym[INGRESS_TIME_KEY] = 100.5;
    expect(ctx._telActive).toBe(true);
    expect(sym[TELEMETRY_CARRIER_KEY]).toEqual({ c: 1 });
    expect(sym[STREAM_OBSERVER_KEY]).toEqual({ s: 2 });
    expect(sym[INGRESS_TIME_KEY]).toBe(100.5);
  });

  it('handles SET_TRUSTED_HEADERS array-bag, OutgoingResponse upgrade, html commit, and compression skip marker', () => {
    const { res, writeHead, end } = createMockResponse();
    const ctx = new NodeContext(createMockRequest({ method: 'GET', url: '/doc' }), res);

    (ctx as unknown as Record<symbol, (n: string[], v: string[], m?: number) => void>)[
      SET_TRUSTED_HEADERS
    ]?.(['X-A', 'X-B'], ['1', '2'], 0b11);

    ctx.html('<h1>hi</h1>');
    expect((ctx as unknown as Record<symbol, (t: number) => boolean>)[TRY_SKIP_UNCOMPRESSED]!(100)).toBe(true);

    const record = (ctx as unknown as Record<symbol, { getHeader(f: string): string | undefined }>)[
      OUTGOING_RESPONSE
    ]!;
    expect(record.getHeader('X-A')).toBe('1');
    expect(record.getHeader('content-type')).toBe('text/html; charset=utf-8');

    ctx.flushResponse();
    expect(writeHead).toHaveBeenCalledWith(200, expect.objectContaining({ 'X-A': '1', 'X-B': '2' }));
    expect(end).toHaveBeenCalledWith('<h1>hi</h1>');
  });
});
