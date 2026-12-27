import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Context } from '@nextrush/types';
import { NextRushError } from '@nextrush/errors';
import { describe, expect, it } from 'vitest';

import {
  ProfilerConfigError,
  createBunJscDriver,
  createDenoV8Driver,
  createNodeV8Driver,
  createProfiler,
  createWatchdog,
  summarizeCpuProfile,
  type CpuProfile,
  type MemorySample,
  type ProfilerDriver,
} from '../index';
import * as edgeProfiler from '../edge';

function makeCtx(opts: {
  method?: string;
  query?: Record<string, string>;
  readBody?: () => Promise<unknown>;
} = {}) {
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
    readBody: opts.readBody,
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
    body: () => responseBody as Record<string, unknown>,
    headers,
  };
}

function makeOkDriver(): ProfilerDriver {
  const profile: CpuProfile = {
    startTime: 0,
    endTime: 100,
    nodes: [
      { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: 0, columnNumber: 0 }, children: [2] },
      { id: 2, callFrame: { functionName: 'fn', url: 'app.ts', lineNumber: 1, columnNumber: 1 } },
    ],
    samples: [2],
  };
  return {
    id: 'node-v8',
    supported: true,
    async sampleHeapStats() {
      return { heapUsed: 100, heapTotal: 200 };
    },
    async captureCpuProfile(opts = {}) {
      const summary = summarizeCpuProfile(profile, {
        driver: 'node-v8',
        runtime: 'node',
        durationMs: opts.durationMs ?? 10,
        topN: opts.topN,
      });
      return {
        supported: true,
        driver: 'node-v8',
        runtime: 'node',
        durationMs: opts.durationMs ?? 10,
        format: opts.format ?? 'summary-json',
        summary,
      };
    },
  };
}

describe('@nextrush/profiler W1D hardening (M0.2, A4, ERR-09, BIT-09, D1)', () => {
  it('declares workerd and edge-light conditional exports in package.json and provides edge entry', async () => {
    const pkg = JSON.parse(
      readFileSync(resolve(import.meta.dirname, '../../package.json'), 'utf8'),
    ) as {
      exports: {
        '.': {
          workerd?: { 'nextrush-source'?: string; import?: string; types?: string };
          'edge-light'?: { 'nextrush-source'?: string; import?: string; types?: string };
        };
      };
    };

    expect(pkg.exports['.'].workerd).toEqual({
      'nextrush-source': './src/edge.ts',
      types: './dist/edge.d.ts',
      import: './dist/edge.js',
    });
    expect(pkg.exports['.']['edge-light']).toEqual({
      'nextrush-source': './src/edge.ts',
      types: './dist/edge.d.ts',
      import: './dist/edge.js',
    });

    const p = edgeProfiler.createProfiler({ runtime: 'cloudflare-workers' });
    expect(p.driver.id).toBe('none');
    expect(p.driver.supported).toBe(false);
    const res = await p.capture();
    expect(res.supported).toBe(false);
    p.shutdown();

    const edgeDriver: ProfilerDriver = {
      id: 'none',
      supported: false,
      captureCpuProfile: async () => ({
        supported: false,
        reason: 'EPHEMERAL_EDGE_ISOLATE',
        runtime: 'edge',
        driver: 'none',
        recommendation: '',
      }),
      sampleHeapStats: async () => ({ heapUsed: 4, heapTotal: 8, external: 1, arrayBuffers: 2 }),
    };
    const mapped = edgeProfiler.createProfiler({ driver: edgeDriver });
    const sampled = await mapped.watchdog.sample();
    expect(sampled?.rss).toBe(8);
    expect(sampled?.heapTotal).toBe(8);
    expect(sampled?.heapUsed).toBe(4);
    expect(sampled?.external).toBe(1);
    expect(sampled?.arrayBuffers).toBe(2);
    mapped.shutdown();

    const noStats = edgeProfiler.createProfiler({ runtime: 'edge' });
    expect(await noStats.watchdog.sample()).toBeUndefined();
    noStats.shutdown();

    const explicit = edgeProfiler.createProfiler({
      watchdog: {
        sampleFn: async () => ({
          timestampMs: 1,
          rss: 3,
          heapTotal: 5,
          heapUsed: 2,
          external: 0,
          arrayBuffers: 0,
        }),
      },
    });
    expect((await explicit.watchdog.sample())?.rss).toBe(3);
    explicit.shutdown();
  });

  it('A4: rejects GET and HEAD with 405 Method Not Allowed, Allow: POST, and AX envelope', async () => {
    const profiler = createProfiler({ driver: makeOkDriver() });
    const handler = profiler.handler({ environment: 'development', cooldownMs: 0 });

    for (const method of ['GET', 'HEAD', 'PUT'] as const) {
      const req = makeCtx({ method });
      await handler(req.ctx, async () => {});
      expect(req.status()).toBe(405);
      expect(req.headers['Allow']).toBe('POST');
      expect(req.body()).toMatchObject({
        schema: 'nextrush.error.v1',
        code: 'METHOD_NOT_ALLOWED',
        retryable: false,
      });
      expect(typeof req.body().fix).toBe('string');
    }
  });

  it('ERR-09: fails closed on non-development/non-test environments', async () => {
    const profiler = createProfiler({ driver: makeOkDriver() });
    const stagingHandler = profiler.handler({ environment: 'staging' });
    const req = makeCtx({ method: 'POST' });
    await stagingHandler(req.ctx, async () => {});
    expect(req.status()).toBe(403);
    expect(req.body().code).toBe('DISABLED_IN_PRODUCTION');
  });

  it('ERR-09: returns 400 INVALID_JSON_BODY on malformed JSON and 400 INVALID_PROFILE_PARAM on invalid params', async () => {
    const profiler = createProfiler({ driver: makeOkDriver() });
    const handler = profiler.handler({ environment: 'development', cooldownMs: 0 });

    const badJson = makeCtx({
      readBody: async () => {
        throw new SyntaxError('Unexpected token');
      },
    });
    await handler(badJson.ctx, async () => {});
    expect(badJson.status()).toBe(400);
    expect(badJson.body()).toMatchObject({
      schema: 'nextrush.error.v1',
      code: 'INVALID_JSON_BODY',
      retryable: false,
    });

    const badFormat = makeCtx({ readBody: async () => ({ format: 'xml' }) });
    await handler(badFormat.ctx, async () => {});
    expect(badFormat.status()).toBe(400);
    expect(badFormat.body().code).toBe('INVALID_PROFILE_PARAM');

    const badTopN = makeCtx({ readBody: async () => ({ topN: 0 }) });
    await handler(badTopN.ctx, async () => {});
    expect(badTopN.status()).toBe(400);
    expect(badTopN.body().code).toBe('INVALID_PROFILE_PARAM');

    const badInterval = makeCtx({ readBody: async () => ({ samplingIntervalUs: 10 }) });
    await handler(badInterval.ctx, async () => {});
    expect(badInterval.status()).toBe(400);
    expect(badInterval.body().code).toBe('INVALID_PROFILE_PARAM');

    const badDuration = makeCtx({ readBody: async () => ({ durationMs: -1 }) });
    await handler(badDuration.ctx, async () => {});
    expect(badDuration.status()).toBe(400);
    expect(badDuration.body().code).toBe('INVALID_PROFILE_PARAM');
  });

  it('ERR-09: ProfilerConfigError exposes AX fields and toJSON()', () => {
    const err = new ProfilerConfigError(
      'TELEMETRY_ENDPOINT_UNPROTECTED',
      'Missing authorize',
      'Pass authorize(ctx)',
    );
    expect(err).toBeInstanceOf(NextRushError);
    expect(err.schema).toBe('nextrush.error.v1');
    expect(err.severity).toBe('fatal');
    expect(err.retryable).toBe(false);
    expect(typeof err.docs).toBe('string');
    expect(err.toJSON()).toMatchObject({
      schema: 'nextrush.error.v1',
      code: 'TELEMETRY_ENDPOINT_UNPROTECTED',
      severity: 'fatal',
      retryable: false,
      fix: 'Pass authorize(ctx)',
    });
  });

  it('ERR-09: drivers preserve error causes/codes and bun-jsc wraps calls in try/catch', async () => {
    const nodeErr = Object.assign(new Error('inspector disabled'), {
      code: 'ERR_INSPECTOR_NOT_AVAILABLE',
    });
    const nodeDriver = createNodeV8Driver('node', {
      createSession: async () => {
        throw nodeErr;
      },
    });
    const nodeRes = await nodeDriver.captureCpuProfile();
    expect(nodeRes.supported).toBe(false);
    if (!nodeRes.supported) {
      expect(nodeRes.cause).toBe(nodeErr);
      expect(nodeRes.errorCode).toBe('ERR_INSPECTOR_NOT_AVAILABLE');
    }

    const denoErr = Object.assign(new Error('permission denied'), { code: 'ERR_DENIED' });
    const denoDriver = createDenoV8Driver('deno', {
      createInspectorSession: async () => ({
        connect: () => {},
        disconnect: () => {},
        post: async () => {
          throw denoErr;
        },
      }),
    });
    const denoRes = await denoDriver.captureCpuProfile();
    expect(denoRes.supported).toBe(false);
    if (!denoRes.supported) {
      expect(denoRes.cause).toBe(denoErr);
      expect(denoRes.errorCode).toBe('ERR_DENIED');
    }

    const bunErr = Object.assign(new Error('jsc profiler failed'), { code: 'ERR_JSC_FAIL' });
    const bunDriver = createBunJscDriver('bun', {
      loadJsc: async () => ({
        heapStats: () => {
          throw bunErr;
        },
        startSamplingProfiler: () => {
          throw bunErr;
        },
      }),
    });
    expect(await bunDriver.sampleHeapStats()).toBeUndefined();
    const bunRes = await bunDriver.captureCpuProfile({ durationMs: 5 });
    expect(bunRes.supported).toBe(false);
    if (!bunRes.supported) {
      expect(bunRes.reason).toBe('PROFILER_UNAVAILABLE');
      expect(bunRes.cause).toBe(bunErr);
      expect(bunRes.errorCode).toBe('ERR_JSC_FAIL');
    }
  });

  it('ERR-09 + D1: watchdog catches interval sample rejections and fires onProfileTrigger with trace context', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      const wdErr = createWatchdog({
        sampleIntervalMs: 5,
        autoStart: true,
        sampleFn: async () => {
          throw new Error('sample boom');
        },
      });
      await new Promise((r) => setTimeout(r, 30));
      wdErr.stop();
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }

    const triggers: unknown[] = [];
    let tick = 0;
    const wd = createWatchdog({
      consecutiveSlopeThreshold: 2,
      minSlopeBytesPerSample: 1000,
      getTraceContext: () => ({ traceId: 'trace-abc', spanId: 'span-123' }),
      onProfileTrigger: (report) => {
        triggers.push(report);
      },
      sampleFn: (): MemorySample => {
        tick++;
        return {
          timestampMs: tick * 1000,
          rss: 10_000_000 + tick * 50_000,
          heapTotal: 5_000_000,
          heapUsed: 1_000_000 + tick * 50_000,
          external: 0,
          arrayBuffers: 0,
        };
      },
    });

    await wd.sample();
    await wd.sample();
    await wd.sample();

    expect(triggers).toHaveLength(1);
    const samples = wd.getSamples();
    expect(samples[0]?.traceId).toBe('trace-abc');
    expect(samples[0]?.spanId).toBe('span-123');
  });

  it('BIT-09: summarizeCpuProfile handles cycles accurately using Int32Array epoch stamps', () => {
    const profile: CpuProfile = {
      startTime: 0,
      endTime: 1000,
      nodes: [
        { id: 10, callFrame: { functionName: 'a', url: 'a.ts', lineNumber: 1, columnNumber: 0 }, children: [20] },
        { id: 20, callFrame: { functionName: 'b', url: 'b.ts', lineNumber: 2, columnNumber: 0 }, children: [10] },
      ],
      samples: [20, 20, 10],
    };
    const summary = summarizeCpuProfile(profile, {
      driver: 'node-v8',
      runtime: 'node',
      durationMs: 10,
    });
    expect(summary.totalSamples).toBe(3);
    const aFrame = summary.topTotalFrames.find((f) => f.functionName === 'a');
    const bFrame = summary.topTotalFrames.find((f) => f.functionName === 'b');
    expect(aFrame?.totalHits).toBe(3);
    expect(aFrame?.selfHits).toBe(1);
    expect(bFrame?.totalHits).toBe(3);
    expect(bFrame?.selfHits).toBe(2);
  });
});
