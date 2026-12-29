import { appFetch } from './_test-fetch';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { OTEL_SINK_FACTORY_KEY } from '@nextrush/otel';
import { getTelemetryInternal } from '@nextrush/telemetry';
import { createProfileHandler, type ProfilerInstance } from '../profiler';
import { observe } from '../index';

function expectErrorEnvelope(body: unknown, status: number, code: string): void {
  expect(body).toMatchObject({
    schema: 'nextrush.error.v1',
    status,
    code,
    error: expect.any(String),
    message: expect.any(String),
  });
}

function createStubProfiler(): ProfilerInstance {
  return {
    driver: { id: 'node-v8', runtime: 'node', capture: async () => ({ supported: true, driver: 'node-v8', runtime: 'node', durationMs: 1, format: 'summary-json' }) } as unknown as ProfilerInstance['driver'],
    watchdog: {} as ProfilerInstance['watchdog'],
    capture: async () => ({
      supported: true,
      driver: 'node-v8',
      runtime: 'node',
      durationMs: 1,
      format: 'summary-json',
      summary: {
        schemaVersion: '1.0',
        driver: 'node-v8',
        runtime: 'node',
        durationMs: 1,
        totalSamples: 1,
        topSelfFrames: [],
        topTotalFrames: [],
      },
    }),
    healthCheck: () => () => true,
    heapSlopeReport: () => ({
      healthy: true,
      diagnosis: 'healthy',
      consecutiveIncreases: 0,
      requiredConsecutive: 3,
      slopeBytesPerSample: 0,
      sampleCount: 0,
    }),
    handler(opts) {
      return createProfileHandler(this, { ...opts, cooldownMs: 0 });
    },
    shutdown() {},
  };
}

describe('observe /_nextrush/* CSRF and fetch-metadata protection', () => {
  const endpoints: readonly { readonly method: 'GET' | 'POST'; readonly path: string; readonly body?: string }[] = [
    { method: 'GET', path: '/_nextrush/capabilities' },
    { method: 'GET', path: '/_nextrush/agent-report' },
    { method: 'GET', path: '/_nextrush/logs/stream' },
    { method: 'GET', path: '/_nextrush/metrics' },
    { method: 'POST', path: '/_nextrush/control', body: JSON.stringify({ sample: 0.5 }) },
    { method: 'POST', path: '/_nextrush/profile', body: JSON.stringify({ durationMs: 10, format: 'summary-json' }) },
  ];

  it('rejects Sec-Fetch-Site: cross-site with 403 envelope on every mounted endpoint', async () => {
    const obs = observe({
      service: 'csrf-fetch-site',
      sample: 1,
      endpoints: 'dev',
      profiler: createStubProfiler(),
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();

    try {
      for (const ep of endpoints) {
        const res = await appFetch(app, 
          new Request(`http://localhost:3000${ep.path}`, {
            method: ep.method,
            headers: {
              host: 'localhost:3000',
              'sec-fetch-site': 'cross-site',
              ...(ep.body !== undefined ? { 'content-type': 'application/json' } : {}),
            },
            ...(ep.body !== undefined ? { body: ep.body } : {}),
          }),
        );
        expect(res.status, `${ep.method} ${ep.path}`).toBe(403);
        expect(res.headers.get('x-content-type-options')).toBe('nosniff');
        expectErrorEnvelope(await res.json(), 403, 'TELEMETRY_CROSS_ORIGIN_FORBIDDEN');
      }
    } finally {
      await app.close();
    }
  });

  it('rejects mismatched Origin header with 403 envelope on every mounted endpoint', async () => {
    const obs = observe({
      service: 'csrf-origin',
      sample: 1,
      endpoints: 'dev',
      profiler: createStubProfiler(),
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();

    try {
      for (const ep of endpoints) {
        const res = await appFetch(app, 
          new Request(`http://localhost:3000${ep.path}`, {
            method: ep.method,
            headers: {
              host: 'localhost:3000',
              origin: 'https://evil.example',
              ...(ep.body !== undefined ? { 'content-type': 'application/json' } : {}),
            },
            ...(ep.body !== undefined ? { body: ep.body } : {}),
          }),
        );
        expect(res.status, `${ep.method} ${ep.path}`).toBe(403);
        expect(res.headers.get('x-content-type-options')).toBe('nosniff');
        expectErrorEnvelope(await res.json(), 403, 'TELEMETRY_CROSS_ORIGIN_FORBIDDEN');
      }
    } finally {
      await app.close();
    }
  });

  it('rejects Origin: null on observe endpoints', async () => {
    const obs = observe({
      service: 'csrf-null-origin',
      sample: 1,
      endpoints: 'dev',
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();

    try {
      const res = await appFetch(app, 
        new Request('http://localhost:3000/_nextrush/capabilities', {
          headers: { host: 'localhost:3000', origin: 'null' },
        }),
      );
      expect(res.status).toBe(403);
      expectErrorEnvelope(await res.json(), 403, 'TELEMETRY_CROSS_ORIGIN_FORBIDDEN');
    } finally {
      await app.close();
    }
  });

  it('rejects non-JSON Content-Type and missing Content-Type with body on POST /_nextrush/control with 415 without pausing', async () => {
    const obs = observe({
      service: 'csrf-control-ct',
      sample: 1,
      endpoints: 'dev',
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

    try {
      const cases = [
        { contentType: 'text/plain', body: '{"paused":true}' },
        { contentType: 'application/x-www-form-urlencoded', body: '{"paused":true}' },
        { contentType: 'multipart/form-data; boundary=abc', body: '--abc--' },
      ];
      for (const c of cases) {
        const res = await appFetch(app, 
          new Request('http://localhost:3000/_nextrush/control', {
            method: 'POST',
            headers: {
              host: 'localhost:3000',
              'content-type': c.contentType,
            },
            body: c.body,
          }),
        );
        expect(res.status, c.contentType).toBe(415);
        expectErrorEnvelope(await res.json(), 415, 'TELEMETRY_UNSUPPORTED_MEDIA_TYPE');
      }

      const missingCtWithBody = await appFetch(app, 
        new Request('http://localhost:3000/_nextrush/control', {
          method: 'POST',
          headers: {
            host: 'localhost:3000',
            'content-length': '15',
          },
        }),
      );
      expect(missingCtWithBody.status).toBe(415);
      expectErrorEnvelope(await missingCtWithBody.json(), 415, 'TELEMETRY_UNSUPPORTED_MEDIA_TYPE');

      expect(patches).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it('allows same-origin, Sec-Fetch-Site: none, and CLI clients with JSON charset', async () => {
    const obs = observe({
      service: 'csrf-allow',
      sample: 1,
      endpoints: 'dev',
      profiler: createStubProfiler(),
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();

    try {
      const sameOrigin = await appFetch(app, 
        new Request('http://localhost:3000/_nextrush/capabilities', {
          headers: {
            host: 'localhost:3000',
            origin: 'http://localhost:3000',
            'sec-fetch-site': 'same-origin',
          },
        }),
      );
      expect(sameOrigin.status).toBe(200);

      const navNone = await appFetch(app, 
        new Request('http://localhost:3000/_nextrush/agent-report', {
          headers: {
            host: 'localhost:3000',
            'sec-fetch-site': 'none',
          },
        }),
      );
      expect(navNone.status).toBe(200);

      const cliControl = await appFetch(app, 
        new Request('http://localhost:3000/_nextrush/control', {
          method: 'POST',
          headers: {
            host: 'localhost:3000',
            'content-type': 'application/json; charset=utf-8',
          },
          body: JSON.stringify({ sample: 1 }),
        }),
      );
      expect(cliControl.status).toBe(200);
      expect(((await cliControl.json()) as { applied: boolean }).applied).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('rejects cross-origin Origin without explicit Host header, scheme/path mismatches, Sec-Fetch-Site: same-site, and text/plain POST /_nextrush/profile', async () => {
    const obs = observe({
      service: 'csrf-strict',
      sample: 1,
      endpoints: 'dev',
      profiler: createStubProfiler(),
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();

    try {
      const noHostControl = await appFetch(app, 
        new Request('http://localhost:3000/_nextrush/control', {
          method: 'POST',
          headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
          body: JSON.stringify({ paused: true }),
        }),
      );
      expect(noHostControl.status).toBe(403);

      const noHostMetrics = await appFetch(app, 
        new Request('http://localhost:3000/_nextrush/metrics', {
          headers: { origin: 'https://evil.example' },
        }),
      );
      expect(noHostMetrics.status).toBe(403);

      const noHostTraces = await appFetch(app, 
        new Request('http://localhost:3000/_nextrush/traces/recent', {
          headers: { origin: 'https://evil.example' },
        }),
      );
      expect(noHostTraces.status).toBe(403);

      const schemeMismatch = await appFetch(app, 
        new Request('http://localhost:3000/_nextrush/capabilities', {
          headers: { host: 'localhost:3000', origin: 'https://localhost:3000' },
        }),
      );
      expect(schemeMismatch.status).toBe(403);

      const pathSuffixOrigin = await appFetch(app, 
        new Request('http://localhost:3000/_nextrush/control', {
          method: 'POST',
          headers: {
            host: 'localhost:3000',
            origin: 'http://localhost:3000/evil',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ paused: true }),
        }),
      );
      expect(pathSuffixOrigin.status).toBe(403);

      const sameSite = await appFetch(app, 
        new Request('http://localhost:3000/_nextrush/capabilities', {
          headers: { host: 'localhost:3000', 'sec-fetch-site': 'same-site' },
        }),
      );
      expect(sameSite.status).toBe(403);

      const textPlainProfile = await appFetch(app, 
        new Request('http://localhost:3000/_nextrush/profile', {
          method: 'POST',
          headers: { 'content-type': 'text/plain' },
          body: '{"durationMs":10}',
        }),
      );
      expect(textPlainProfile.status).toBe(415);

      const uppercaseHost = await appFetch(app, 
        new Request('http://localhost:3000/_nextrush/traces/recent', {
          headers: { host: 'LOCALHOST:3000', origin: 'http://localhost:3000' },
        }),
      );
      expect(uppercaseHost.status).toBe(200);

      const streamedNoContentType = await appFetch(app, 
        new Request('http://localhost:3000/_nextrush/profile', {
          method: 'POST',
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"durationMs":10}'));
              controller.close();
            },
          }),
          // @ts-expect-error duplex is required by Undici/Node fetch for ReadableStream bodies
          duplex: 'half',
        }),
      );
      expect(streamedNoContentType.status).toBe(415);
      expectErrorEnvelope(await streamedNoContentType.json(), 415, 'TELEMETRY_UNSUPPORTED_MEDIA_TYPE');
    } finally {
      await app.close();
    }
  });
});

describe('observe production profiler authorization and OTLP allowPrivateTargets forwarding', () => {
  afterEach(() => {
    Reflect.deleteProperty(
      globalThis as unknown as Record<symbol, unknown>,
      OTEL_SINK_FACTORY_KEY,
    );
  });

  it('allows authorized production POST /_nextrush/profile without DISABLED_IN_PRODUCTION deadlock', async () => {
    const obs = observe({
      service: 'prod-profiler',
      environment: 'production',
      endpoints: {
        authorize: (ctx) => ctx.get('x-admin-token') === 'secret-ok',
      },
      profiler: createStubProfiler(),
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();

    try {
      const unauth = await appFetch(app, 
        new Request('http://localhost:3000/_nextrush/profile', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ durationMs: 10, format: 'summary-json' }),
        }),
      );
      expect(unauth.status).toBe(403);

      const auth = await appFetch(app, 
        new Request('http://localhost:3000/_nextrush/profile', {
          method: 'POST',
          headers: {
            'x-admin-token': 'secret-ok',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ durationMs: 10, format: 'summary-json' }),
        }),
      );
      expect(auth.status).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('keeps production profiler fail-closed when allowUnauthenticatedInProduction has no authorize guard', async () => {
    const obs = observe({
      service: 'prod-profiler-unauth',
      environment: 'production',
      endpoints: { allowUnauthenticatedInProduction: true },
      profiler: createStubProfiler(),
    });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    await app.ready();

    try {
      const res = await appFetch(app, 
        new Request('http://localhost:3000/_nextrush/profile', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ durationMs: 10, format: 'summary-json' }),
        }),
      );
      expect(res.status).toBe(403);
      expectErrorEnvelope(await res.json(), 403, 'DISABLED_IN_PRODUCTION');
    } finally {
      await app.close();
    }
  });

  it('forwards allowPrivateTargets to the OTLP sink factory and defaults fail-closed to false', async () => {
    const capturedConfigs: Record<string, unknown>[] = [];
    (globalThis as unknown as Record<symbol, unknown>)[OTEL_SINK_FACTORY_KEY] = (
      cfg: Record<string, unknown>,
    ) => {
      capturedConfigs.push(cfg);
      return { id: 'capture-sink' };
    };

    const allowed = observe({
      service: 'otlp-private-allowed',
      endpoints: false,
      exportTo: 'http://10.0.0.5:4318',
      allowPrivateTargets: true,
    });
    await allowed.flush();
    await allowed.shutdown();

    const denied = observe({
      service: 'otlp-private-default',
      endpoints: false,
      exportTo: 'http://10.0.0.5:4318',
    });
    await denied.flush();
    await denied.shutdown();

    expect(capturedConfigs).toHaveLength(2);
    expect(capturedConfigs[0]?.allowPrivateTargets).toBe(true);
    expect(capturedConfigs[1]?.allowPrivateTargets).toBe(false);
  });
});
