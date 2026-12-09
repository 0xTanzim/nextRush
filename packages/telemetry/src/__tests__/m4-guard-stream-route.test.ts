import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { describe, expect, it } from 'vitest';
import { CardinalityGuard, createTelemetry, createTraceStreamHub, responseTime } from '../index';

describe('M4 Adversarial: CardinalityGuard, TraceStreamHub Backpressure, RouteId Collision & Timing Headers', () => {
  it('bounds CardinalityGuard activeSeries strictly at maxSeries without unbounded __overflow__ growth', () => {
    const cg = new CardinalityGuard({ maxSeries: 3, environment: 'production' });
    expect(cg.resolve('m1', { a: '1' }).overflowed).toBe(false);
    expect(cg.resolve('m2', { a: '1' }).overflowed).toBe(false);
    expect(cg.resolve('m3', { a: '1' }).overflowed).toBe(false);
    expect(cg.size).toBe(3);

    for (let i = 0; i < 50; i++) {
      const ov = cg.resolve(`dyn_${String(i)}`, { a: '1' });
      expect(ov.overflowed).toBe(true);
    }
    expect(cg.size).toBeLessThanOrEqual(4);
  });

  it('drops frames cleanly on slow/stalled TraceStreamHub SSE client instead of buffering unboundedly', async () => {
    const hub = createTraceStreamHub({ ringSize: 8, maxClients: 4 });
    const app = createApp({ router: createRouter() });
    app.get('/stream', hub.handler());
    await app.ready();

    const res = await app.fetch(new Request('http://127.0.0.1/stream'));
    expect(res.status).toBe(200);

    // Default ReadableStream highWaterMark is 1 chunk; pushing 200 frames without reading
    // should trip desiredSize <= 0 and stop enqueuing without throwing or bloating queue.
    const big = { payload: 'a'.repeat(1024) };
    for (let i = 0; i < 200; i++) {
      hub.push({
        traceId: `0000000000000000000000000000${i.toString(16).padStart(4, '0')}`,
        spanId: '1122334455667788',
        name: '/slow',
        kind: 'SERVER',
        startTimeMs: i,
        durationMs: 1,
        statusCode: 200,
        attributes: big,
      });
    }
    // Stalled client is evicted or dropped once queue is full; stream cancels cleanly
    await res.body?.cancel();
    hub.closeAll();
    await app.close();
  });

  it('prevents routeId >= 128 direct/sub-router collision and protects DYNAMIC_OVERFLOW routePattern', async () => {
    const tel = createTelemetry({ serviceName: 'm4-routeid', maxRoutes: 256, sampling: { ratio: 0 } });
    const obs = tel.observer;

    const subCtx = { state: { [Symbol.for('nextrush.routePrefix')]: '/v1' }, headers: {}, params: {}, get: () => undefined } as never;
    const tSub = obs.onRequestStart(subCtx, 1_000_000);
    obs.onRouteMatched(tSub, 2, '/users', 0);
    obs.onRequestEnd(tSub, 200, 0, 10, false);

    // Direct route with router-assigned ID 128 must NOT collide with sub-router's slot
    const dirCtx = { headers: {}, params: {}, get: () => undefined } as never;
    const tDir = obs.onRequestStart(dirCtx, 1_000_000);
    obs.onRouteMatched(tDir, 128, '/direct-128', 0);
    obs.onRequestEnd(tDir, 200, 0, 10, false);

    // Overflow route must keep DYNAMIC_OVERFLOW pattern (not overwrite routeId=1 with arbitrary path)
    const ovCtx = { headers: {}, params: {}, get: () => undefined } as never;
    const tOv = obs.onRequestStart(ovCtx, 1_000_000);
    obs.onRouteMatched(tOv, 999, '/overflow-should-not-stick', 0);
    obs.onRequestEnd(tOv, 200, 0, 10, false);

    const snap = tel.snapshot();
    const patterns = snap.routes.map((r) => r.routePattern);
    expect(patterns).toContain('/v1/users');
    expect(patterns).toContain('/direct-128');
    expect(patterns).not.toContain('/overflow-should-not-stick');
    await tel.shutdown();
  });

  it('clamps negative clock deltas to 0 in responseTime middleware', async () => {
    let calls = 0;
    const mw = responseTime({
      exposeHeader: true,
      now: () => (calls++ === 0 ? 1000 : 950),
    });
    const headers: Record<string, string> = {};
    const ctx = {
      state: {},
      set: (k: string, v: string) => {
        headers[k.toLowerCase()] = v;
      },
      get: (k: string) => headers[k.toLowerCase()],
    } as never;
    await mw(ctx, async () => {});
    expect(headers['x-response-time']).toBe('0.00ms');
  });
});
