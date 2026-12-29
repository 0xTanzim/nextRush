import { appFetch } from './_test-fetch';
import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { getTelemetryInternal } from '@nextrush/telemetry';
import { observe } from '../index';

describe('observe /_nextrush/control', () => {
  it('rejects a missing JSON body instead of silently applying empty overrides', async () => {
    const obs = observe({ service: 'control-empty', sample: 1, endpoints: 'dev' });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();

    const res = await appFetch(app, 
      new Request('http://localhost/_nextrush/control', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
      }),
    );

    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe('TELEMETRY_INVALID_CONFIG');
    await app.close();
  });

  it('rejects an array JSON body with TELEMETRY_INVALID_CONFIG', async () => {
    const obs = observe({
      service: 'control-array',
      sample: 1,
      endpoints: { authorizeControl: () => true },
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    app.use(async (ctx, next) => {
      if (ctx.method === 'POST' && ctx.path === '/_nextrush/control') {
        ctx.body = [0.5];
      }
      await next();
    });
    await app.ready();

    const res = await appFetch(app, 
      new Request('http://localhost/_nextrush/control', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
      }),
    );

    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe('TELEMETRY_INVALID_CONFIG');
    await app.close();
  });

  it('reverts sampling to advanced.sampling defaults after ttlMs', async () => {
    const obs = observe({
      service: 'control-revert',
      endpoints: 'dev',
      advanced: {
        sampling: { ratio: 0.42, slowRequestThresholdMs: 777 },
      },
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();

    const internal = getTelemetryInternal(obs.telemetry);
    expect(internal).toBeDefined();
    const patches: { sample?: number; slowMs?: number; paused?: boolean }[] = [];
    const originalConfigure = internal!.configure.bind(internal);
    internal!.configure = (patch) => {
      patches.push(patch);
      originalConfigure(patch);
    };

    const applied = await appFetch(app, 
      new Request('http://localhost/_nextrush/control', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sample: 1, slowMs: 10, ttlMs: 1000 }),
      }),
    );
    expect(applied.status).toBe(200);
    expect(await applied.json()).toEqual({ applied: true, expiresInMs: 1000 });

    await new Promise<void>((resolve) => {
      setTimeout(resolve, 1100);
    });

    expect(patches.at(-1)).toEqual({
      sample: 0.42,
      slowMs: 777,
      paused: false,
    });

    await app.close();
  });
});

