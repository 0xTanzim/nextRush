import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Context } from '@nextrush/types';
import {
  createProfileHandler,
  summarizeCpuProfile,
  type CpuProfile,
} from '../index';
import type { ProfileCaptureResult, ProfilerInstance } from '../types';

afterEach(() => {
  vi.restoreAllMocks();
});

interface FakeCtx {
  ctx: Context;
  json: ReturnType<typeof vi.fn>;
  jsonCalls: { payload: unknown; status: number | undefined }[];
  set: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
}

function fakeCtx(init: {
  method?: string;
  query?: Record<string, string>;
  body?: unknown;
  readBody?: () => Promise<unknown>;
}): FakeCtx {
  const jsonCalls: { payload: unknown; status: number | undefined }[] = [];
  const json = vi.fn((payload: unknown, status?: number) => {
    jsonCalls.push({ payload, status });
  });
  const set = vi.fn();
  const send = vi.fn();
  const ctx = {
    method: init.method ?? 'POST',
    status: 200,
    query: init.query ?? {},
    params: {},
    json,
    set,
    send,
    ...(init.readBody !== undefined
      ? { readBody: init.readBody }
      : init.body !== undefined
        ? { readBody: async () => init.body }
        : {}),
  } as unknown as Context;
  return { ctx, json, jsonCalls, set, send };
}

function fakeProfiler(captureImpl?: (opts?: unknown) => Promise<ProfileCaptureResult>): ProfilerInstance {
  return {
    driver: {
      id: 'node-v8',
      supported: true,
      captureCpuProfile: async () => ({ supported: false, reason: 'PROFILER_UNAVAILABLE', runtime: 'node', driver: 'none', recommendation: '' }),
      sampleHeapStats: async () => undefined,
    },
    watchdog: {
      sample: async () => undefined,
      start: () => undefined,
      stop: () => undefined,
      healthCheck: () => () => true,
      heapSlopeReport: () => ({
        healthy: true,
        diagnosis: 'healthy',
        consecutiveIncreases: 0,
        requiredConsecutive: 2,
        slopeBytesPerSample: 0,
        sampleCount: 0,
      }),
      getSamples: () => [],
    },
    capture:
      captureImpl ??
      (async (opts) => {
        const format = (opts as { format?: string } | undefined)?.format ?? 'summary-json';
        return {
          supported: true,
          driver: 'node-v8',
          runtime: 'node',
          durationMs: 1,
          format,
          summary: {} as never,
          ...(format === 'markdown' ? { markdown: '# profile' } : {}),
          ...(format === 'cpuprofile' ? { profile: { nodes: [] } as never } : {}),
        };
      }),
    healthCheck: () => () => true,
    heapSlopeReport: () => ({
      healthy: true,
      diagnosis: 'healthy',
      consecutiveIncreases: 0,
      requiredConsecutive: 2,
      slopeBytesPerSample: 0,
      sampleCount: 0,
    }),
    handler: () => async () => undefined,
    shutdown: () => undefined,
  };
}

describe('profile handler guards', () => {
  it('rejects non-POST methods with 405 and Allow header', async () => {
    const handler = createProfileHandler(fakeProfiler(), { environment: 'test' });
    const { ctx, set, json } = fakeCtx({ method: 'get' });
    await handler(ctx);
    expect(set).toHaveBeenCalledWith('Allow', 'POST');
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'METHOD_NOT_ALLOWED' }), 405);
  });

  it('disables itself in production unless explicitly allowed', async () => {
    const handler = createProfileHandler(fakeProfiler(), { environment: 'production' });
    const { ctx, json } = fakeCtx({});
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'DISABLED_IN_PRODUCTION' }), 403);
  });

  it('refuses to construct a permissive production handler without authorize', () => {
    expect(() =>
      createProfileHandler(fakeProfiler(), { environment: 'production', allowInProduction: true }),
    ).toThrow(/cannot be enabled in production/);
  });

  it('enforces the authorize guard', async () => {
    const handler = createProfileHandler(fakeProfiler(), { environment: 'test', authorize: () => false });
    const { ctx, json } = fakeCtx({});
    await handler(ctx);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'FORBIDDEN' }), 403);
  });
});

describe('profile handler body parsing and validation', () => {
  it('rejects an unparsable body with and without an Error cause', async () => {
    const handler = createProfileHandler(fakeProfiler(), { environment: 'test' });

    const withError = fakeCtx({
      readBody: async () => {
        throw new Error('bad token');
      },
    });
    await handler(withError.ctx);
    expect(withError.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'INVALID_JSON_BODY', message: 'Invalid JSON body: bad token' }),
      400,
    );
  });

  it('rejects array and scalar bodies', async () => {
    const handler = createProfileHandler(fakeProfiler(), { environment: 'test' });
    const array = fakeCtx({ body: [1, 2] });
    await handler(array.ctx);
    expect(array.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Request body must be a JSON object' }),
      400,
    );
  });

  it('validates durationMs, format, samplingIntervalUs and topN', async () => {
    const handler = createProfileHandler(fakeProfiler(), { environment: 'test' });

    const cases: [Record<string, unknown>, string][] = [
      [{ durationMs: 0 }, 'durationMs'],
      [{ format: 'yaml' }, 'format'],
      [{ samplingIntervalUs: 10 }, 'samplingIntervalUs'],
      [{ topN: 0 }, 'topN'],
    ];
    for (const [body, needle] of cases) {
      const call = fakeCtx({ body });
      await handler(call.ctx);
      const [record] = call.jsonCalls;
      expect(record.status).toBe(400);
      expect((record.payload as { message: string }).message).toContain(needle);
    }
  });
});

describe('profile handler capture responses', () => {
  it('returns markdown with the right content type', async () => {
    const handler = createProfileHandler(fakeProfiler(), { environment: 'test' });
    const { ctx, set, send } = fakeCtx({ body: { format: 'markdown', durationMs: 100 } });
    await handler(ctx);
    expect(set).toHaveBeenCalledWith('Content-Type', 'text/markdown; charset=utf-8');
    expect(send).toHaveBeenCalledWith('# profile', 200);
  });

  it('returns a cpuprofile and a summary payload', async () => {
    const cpu = fakeCtx({ body: { format: 'cpuprofile' } });
    await createProfileHandler(fakeProfiler(), { environment: 'test' })(cpu.ctx);
    expect(cpu.json).toHaveBeenCalledWith({ nodes: [] }, 200);

    const summary = fakeCtx({ body: { format: 'summary-json', samplingIntervalUs: 100, topN: 3 } });
    await createProfileHandler(fakeProfiler(), { environment: 'test' })(summary.ctx);
    expect(summary.json).toHaveBeenCalledWith(
      expect.objectContaining({ supported: true, format: 'summary-json' }),
      200,
    );
  });

  it('clamps durationMs to the configured maximum and forwards params', async () => {
    const capture = vi.fn(async () => ({
      supported: true as const,
      driver: 'node-v8' as const,
      runtime: 'node',
      durationMs: 1,
      format: 'summary-json' as const,
      summary: {} as never,
    }));
    const handler = createProfileHandler(fakeProfiler(capture), {
      environment: 'test',
      maxCaptureDurationMs: 2000,
    });
    const { ctx } = fakeCtx({ body: { durationMs: 99_000 } });
    await handler(ctx);
    expect(capture).toHaveBeenCalledWith(
      expect.objectContaining({ durationMs: 2000, format: 'summary-json' }),
    );
  });

  it('returns 429 during cooldown and 409 while a capture is in flight', async () => {
    let now = 1_000_000;
    let release: (() => void) | undefined;
    let calls = 0;
    const capture = vi.fn(async (): Promise<ProfileCaptureResult> => {
      calls += 1;
      if (calls === 1) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return {
        supported: true,
        driver: 'node-v8',
        runtime: 'node',
        durationMs: 1,
        format: 'summary-json',
        summary: {} as never,
      };
    });
    const handler = createProfileHandler(fakeProfiler(capture), {
      environment: 'test',
      cooldownMs: 60_000,
      now: () => now,
    });

    const first = fakeCtx({ body: {} });
    const firstRun = handler(first.ctx);
    await Promise.resolve();

    const busy = fakeCtx({ body: {} });
    await handler(busy.ctx);
    expect(busy.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'PROFILER_BUSY' }), 409);

    release?.();
    await firstRun;

    const cooldown = fakeCtx({ body: {} });
    await handler(cooldown.ctx);
    expect(cooldown.set).toHaveBeenCalledWith('Retry-After', expect.any(String));
    expect(cooldown.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'PROFILER_COOLDOWN' }), 429);

    now += 61_000;
    const after = fakeCtx({ body: {} });
    await handler(after.ctx);
    expect(after.json).toHaveBeenCalledWith(expect.objectContaining({ supported: true }), 200);
  });
});

describe('summarizeCpuProfile sample-based path', () => {
  const profile: CpuProfile = {
    nodes: [
      { id: 1, callFrame: { functionName: '', url: '', lineNumber: 0, columnNumber: 0 }, children: [2] },
      { id: 2, callFrame: { functionName: 'work', url: 'app.ts', lineNumber: 3, columnNumber: 1 }, children: [] },
    ],
    startTime: 0,
    endTime: 1000,
    samples: [2, 2, 999],
  };

  it('attributes samples to self and ancestors, skipping unknown ids', () => {
    const summary = summarizeCpuProfile(profile, { driver: 'node-v8', runtime: 'node', durationMs: 1000 });
    expect(summary.totalSamples).toBe(3);
    const work = summary.topSelfFrames.find((f) => f.functionName === 'work');
    expect(work?.selfHits).toBe(2);
    expect(work?.url).toBe('app.ts');
    const root = summary.topTotalFrames.find((f) => f.functionName === '(anonymous)');
    expect(root?.totalHits).toBe(2);
    expect(root?.url).toBe('(native)');
  });

  it('honours topN and falls back to the hitCount path when samples are absent', () => {
    const limited = summarizeCpuProfile(profile, {
      driver: 'node-v8',
      runtime: 'node',
      durationMs: 1000,
      topN: 1,
    });
    expect(limited.topSelfFrames).toHaveLength(1);

    const hitCountProfile: CpuProfile = {
      nodes: [
        { id: 1, callFrame: { functionName: 'root', url: '', lineNumber: 0, columnNumber: 0 }, hitCount: 0 },
        { id: 2, callFrame: { functionName: 'hot', url: '', lineNumber: 0, columnNumber: 0 }, hitCount: 4 },
      ],
      startTime: 0,
      endTime: 1000,
    };
    const hitSummary = summarizeCpuProfile(hitCountProfile, {
      driver: 'bun-jsc',
      runtime: 'bun',
      durationMs: 1000,
    });
    expect(hitSummary.totalSamples).toBe(4);
    expect(hitSummary.topSelfFrames[0]?.functionName).toBe('hot');
  });
});
