import type { Context } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';

import {
  ProfilerConfigError,
  createEdgeStubDriver,
  createProfileHandler,
  createProfiler,
  formatCpuProfileJson,
  formatProfileMarkdown,
  summarizeCpuProfile,
  type CpuProfile,
  type ProfilerDriver,
} from '../index';

function createMockContext(opts: {
  query?: Record<string, string>;
  body?: unknown;
  method?: string;
} = {}): {
  ctx: Context;
  status: () => number;
  body: () => unknown;
  headers: Record<string, string>;
} {
  let statusCode = 200;
  let responseBody: unknown;
  const headers: Record<string, string> = {};

  const ctx = {
    method: opts.method ?? 'POST',
    url: '/_nextrush/profile',
    path: '/_nextrush/profile',
    query: opts.query ?? {},
    headers: {},
    ip: '127.0.0.1',
    body: opts.body,
    readBody: async () => opts.body,
    set(name: string, value: string) {
      headers[name] = value;
    },
    json(data: unknown, code = 200) {
      statusCode = code;
      responseBody = data;
    },
    send(data: unknown, code = 200) {
      statusCode = code;
      responseBody = data;
    },
  } as unknown as Context;

  return {
    ctx,
    status: () => statusCode,
    body: () => responseBody,
    headers,
  };
}

function createMockDriver(delayMs = 20): ProfilerDriver {
  const profile: CpuProfile = {
    startTime: 0,
    endTime: 1000,
    nodes: [
      { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: 0, columnNumber: 0 }, children: [2] },
      { id: 2, callFrame: { functionName: 'work|fn', url: 'work.ts', lineNumber: 4, columnNumber: 1 }, children: [2] },
    ],
    samples: [2, 2],
  };
  return {
    id: 'node-v8',
    supported: true,
    async sampleHeapStats() {
      return { heapUsed: 1024, heapTotal: 2048 };
    },
    async captureCpuProfile(captureOpts = {}) {
      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
      const summary = summarizeCpuProfile(profile, {
        driver: 'node-v8',
        runtime: 'node',
        durationMs: captureOpts.durationMs ?? 1000,
        topN: captureOpts.topN,
      });
      return {
        supported: true,
        driver: 'node-v8',
        runtime: 'node',
        durationMs: captureOpts.durationMs ?? 1000,
        format: captureOpts.format ?? 'summary-json',
        ...(captureOpts.format === 'cpuprofile' ? { profile } : {}),
        summary,
        ...(captureOpts.format === 'markdown' ? { markdown: formatProfileMarkdown(summary) } : {}),
      };
    },
  };
}

function expectErrorEnvelope(value: unknown, status: number, code: string): void {
  expect(value).toMatchObject({
    schema: 'nextrush.error.v1',
    error: expect.any(String),
    message: expect.any(String),
    code,
    status,
  });
}

describe('createProfileHandler (security, single-flight, cooldown)', () => {
  it('returns a complete envelope when the request method is not POST', async () => {
    const profiler = createProfiler({ driver: createMockDriver(0) });
    const handler = profiler.handler({ environment: 'test' });
    const mock = createMockContext({ method: 'GET' });

    await handler(mock.ctx, async () => {});

    expect(mock.status()).toBe(405);
    expectErrorEnvelope(mock.body(), 405, 'METHOD_NOT_ALLOWED');
  });

  it('throws TELEMETRY_ENDPOINT_UNPROTECTED in production when allowInProduction=true without authorize', () => {
    const profiler = createProfiler({ driver: createMockDriver(0) });
    expect(() =>
      createProfileHandler(profiler, {
        environment: 'production',
        allowInProduction: true,
      }),
    ).toThrowError(ProfilerConfigError);

    try {
      createProfileHandler(profiler, {
        environment: 'production',
        allowInProduction: true,
      });
    } catch (err) {
      expect((err as ProfilerConfigError).code).toBe('TELEMETRY_ENDPOINT_UNPROTECTED');
    }
  });

  it('returns 403 DISABLED_IN_PRODUCTION by default in production', async () => {
    const profiler = createProfiler({ driver: createMockDriver(0) });
    const handler = profiler.handler({ environment: 'production' });
    const mock = createMockContext();

    await handler(mock.ctx, async () => {});
    expect(mock.status()).toBe(403);
    expect((mock.body() as { code: string }).code).toBe('DISABLED_IN_PRODUCTION');
    expectErrorEnvelope(mock.body(), 403, 'DISABLED_IN_PRODUCTION');
  });

  it('enforces authorize guard in production and returns 403 when rejected', async () => {
    const profiler = createProfiler({ driver: createMockDriver(0) });
    const handler = profiler.handler({
      environment: 'production',
      allowInProduction: true,
      authorize: () => false,
    });
    const mock = createMockContext();

    await handler(mock.ctx, async () => {});
    expect(mock.status()).toBe(403);
    expect((mock.body() as { code: string }).code).toBe('FORBIDDEN');
    expectErrorEnvelope(mock.body(), 403, 'FORBIDDEN');
  });

  it('enforces single-flight mutex (409) and cooldown (429 Retry-After)', async () => {
    let fakeNow = 100_000;
    const profiler = createProfiler({ driver: createMockDriver(30) });
    const handler = profiler.handler({
      environment: 'development',
      cooldownMs: 60_000,
      maxCaptureDurationMs: 30_000,
      now: () => fakeNow,
    });

    const req1 = createMockContext({ body: { durationMs: 99_999, format: 'markdown' } });
    const req2 = createMockContext();

    const p1 = handler(req1.ctx, async () => {});
    const p2 = handler(req2.ctx, async () => {});
    await Promise.all([p1, p2]);

    expect(req1.status()).toBe(200);
    expect(req1.headers['Content-Type']).toBe('text/markdown; charset=utf-8');
    expect(req1.body()).toContain('work\\|fn');

    expect(req2.status()).toBe(409);
    expect((req2.body() as { code: string }).code).toBe('PROFILER_BUSY');
    expectErrorEnvelope(req2.body(), 409, 'PROFILER_BUSY');

    // Immediate repeat -> 429 Retry-After
    fakeNow += 10_000;
    const req3 = createMockContext();
    await handler(req3.ctx, async () => {});
    expect(req3.status()).toBe(429);
    expect(req3.headers['Retry-After']).toBe('50');
    expect((req3.body() as { code: string }).code).toBe('PROFILER_COOLDOWN');
    expectErrorEnvelope(req3.body(), 429, 'PROFILER_COOLDOWN');

    // After cooldown expires -> 200
    fakeNow += 60_000;
    const req4 = createMockContext({ body: { format: 'cpuprofile' } });
    await handler(req4.ctx, async () => {});
    expect(req4.status()).toBe(200);
    expect((req4.body() as CpuProfile).nodes.length).toBe(2);
  });

  it('rejects invalid durationMs with 400 and returns 501 for unsupported drivers', async () => {
    const profiler = createProfiler({ driver: createMockDriver(0) });
    const handler = profiler.handler({ environment: 'development', cooldownMs: 0 });
    const bad = createMockContext({ body: { durationMs: -5 } });
    await handler(bad.ctx, async () => {});
    expect(bad.status()).toBe(400);

    const edgeProfiler = createProfiler({ driver: createEdgeStubDriver('cloudflare-workers') });
    const edgeHandler = edgeProfiler.handler({ environment: 'development', cooldownMs: 0 });
    const edgeReq = createMockContext();
    await edgeHandler(edgeReq.ctx, async () => {});
    expect(edgeReq.status()).toBe(501);
    edgeProfiler.shutdown();
  });
});

describe('formatters', () => {
  it('handles hitCount-only nodes and empty profiles deterministically', () => {
    const profile: CpuProfile = {
      startTime: 0,
      endTime: 1000,
      nodes: [
        { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: 0, columnNumber: 0 }, hitCount: 0, children: [2] },
        { id: 2, callFrame: { functionName: '', url: '', lineNumber: 0, columnNumber: 0 }, hitCount: 4 },
      ],
    };
    expect(JSON.parse(formatCpuProfileJson(profile))).toEqual(profile);

    const summary = summarizeCpuProfile(profile, {
      driver: 'node-v8',
      runtime: 'node',
      durationMs: 10,
      heap: { heapUsed: 1024 * 1024, heapTotal: 2 * 1024 * 1024 },
      eventLoopDelayMs: { minMs: 0.1, maxMs: 2.0, meanMs: 0.5, p50Ms: 0.4, p99Ms: 1.8 },
    });
    expect(summary.totalSamples).toBe(4);
    expect(summary.topSelfFrames[0]?.functionName).toBe('(anonymous)');
    const md = formatProfileMarkdown(summary);
    expect(md).toContain('Event Loop Delay');
    expect(md).toContain('1.00 MiB used');

    const emptySummary = summarizeCpuProfile(
      { startTime: 0, endTime: 0, nodes: [] },
      { driver: 'node-v8', runtime: 'node', durationMs: 1 },
    );
    expect(formatProfileMarkdown(emptySummary)).toContain('| (none) |');
  });
});
