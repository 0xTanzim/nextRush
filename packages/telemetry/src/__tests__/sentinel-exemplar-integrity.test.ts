import { appFetch, fetchFor } from './_test-fetch';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { describe, expect, it } from 'vitest';
import { createTelemetry } from '../index';

const UNTRACEABLE = '00000000000000000000000000000000';

describe('tail-promoted unsampled requests keep metrics without sentinel exemplars', () => {
  it('records count and latency for a slow unsampled request without storing an all-zero exemplar', async () => {
    const tel = createTelemetry({
      serviceName: 'sentinel-exemplar',
      sampling: { ratio: 0, slowRequestThresholdMs: 1 },
      environment: 'development',
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.get('/slow', async (ctx) => {
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
      ctx.status = 200;
      ctx.send('ok');
    });
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/slow'));
    expect(res.status).toBe(200);

    const routes = tel.snapshot().routes;
    expect(routes.length).toBeGreaterThan(0);
    const matched = routes.find((r) => r.routePattern === '/slow') ?? routes[0]!;
    expect(matched.count).toBeGreaterThanOrEqual(1);
    expect(matched.sumMs).toBeGreaterThan(0);

    const openMetrics = tel.toPrometheus({ openMetrics: true, exemplars: true });
    expect(openMetrics).toContain('nextrush_http_request_duration_ms_count');
    expect(openMetrics).not.toContain(`trace_id="${UNTRACEABLE}"`);
    await app.close();
  });

  it('records error metrics for an unsampled failing request without storing an all-zero exemplar', async () => {
    const tel = createTelemetry({
      serviceName: 'sentinel-exemplar-error',
      sampling: { ratio: 0 },
      environment: 'development',
    });
    const app = createApp({
      router: createRouter(),
      telemetry: tel,
    });
    app.get('/boom', () => {
      throw new Error('tail-promote-error');
    });
    await app.ready();

    const res = await fetchFor(app, {
      onError: () => new Response('err', { status: 500 }),
    })(new Request('http://localhost/boom'));
    expect(res.status).toBe(500);

    const routes = tel.snapshot().routes;
    expect(routes.length).toBeGreaterThan(0);
    const matched = routes.find((r) => r.routePattern === '/boom') ?? routes[0]!;
    expect(matched.count).toBeGreaterThanOrEqual(1);

    const openMetrics = tel.toPrometheus({ openMetrics: true, exemplars: true });
    expect(openMetrics).toContain('nextrush_http_request_duration_ms_count');
    expect(openMetrics).not.toContain(`trace_id="${UNTRACEABLE}"`);
    await app.close();
  });
});
