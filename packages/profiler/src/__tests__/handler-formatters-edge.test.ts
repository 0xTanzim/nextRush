import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Context } from '@nextrush/types';
import {
  createProfileHandler,
  formatProfileMarkdown,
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
        const format = (opts as { format?: 'summary-json' | 'markdown' | 'cpuprofile' } | undefined)?.format ?? 'summary-json';
        return {
          supported: true as const,
          driver: 'node-v8' as const,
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

describe('profile handler body parsing and validation', () => {
  it('rejects an unparsable body with a stable parser message', async () => {
    const handler = createProfileHandler(fakeProfiler(), { environment: 'test' });

    const withError = fakeCtx({
      readBody: async () => {
        throw new Error('bad token');
      },
    });
    await handler(withError.ctx, async () => {});
    expect(withError.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'INVALID_JSON_BODY', message: 'Invalid JSON body' }),
      400,
    );
  });

  it('rejects an array body', async () => {
    const handler = createProfileHandler(fakeProfiler(), { environment: 'test' });
    const array = fakeCtx({ body: [1, 2] });
    await handler(array.ctx, async () => {});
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
      await handler(call.ctx, async () => {});
      const [record] = call.jsonCalls;
      expect(record).toBeDefined();
      if (!record) throw new Error('expected json call record');
      expect(record.status).toBe(400);
      expect((record.payload as { message: string }).message).toContain(needle);
    }
  });
});

describe('profile handler capture responses', () => {
  it('returns markdown with the right content type', async () => {
    const handler = createProfileHandler(fakeProfiler(), { environment: 'test' });
    const { ctx, set, send } = fakeCtx({ body: { format: 'markdown', durationMs: 100 } });
    await handler(ctx, async () => {});
    expect(set).toHaveBeenCalledWith('Content-Type', 'text/markdown; charset=utf-8');
    expect(send).toHaveBeenCalledWith('# profile', 200);
  });

  it('returns a cpuprofile and a summary payload', async () => {
    const cpu = fakeCtx({ body: { format: 'cpuprofile' } });
    await createProfileHandler(fakeProfiler(), { environment: 'test' })(cpu.ctx, async () => {});
    expect(cpu.json).toHaveBeenCalledWith({ nodes: [] }, 200);

    const summary = fakeCtx({ body: { format: 'summary-json', samplingIntervalUs: 100, topN: 3 } });
    await createProfileHandler(fakeProfiler(), { environment: 'test' })(summary.ctx, async () => {});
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
    await handler(ctx, async () => {});
    expect(capture).toHaveBeenCalledWith(
      expect.objectContaining({ durationMs: 2000, format: 'summary-json' }),
    );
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

  it('sorts tied frames deterministically and renders markdown with metadata and empty tables', () => {
    const tiedProfile: CpuProfile = {
      nodes: [
        { id: 1, callFrame: { functionName: 'root', url: 'root.ts', lineNumber: 0, columnNumber: 0 }, children: [2, 3, 4, 2] },
        { id: 2, callFrame: { functionName: 'beta|fn', url: 'b.ts', lineNumber: 1, columnNumber: 0 }, children: [3] },
        { id: 3, callFrame: { functionName: 'alpha', url: 'a.ts', lineNumber: 2, columnNumber: 0 }, children: [] },
        { id: 4, callFrame: { functionName: 'alpha', url: 'a2.ts', lineNumber: 3, columnNumber: 0 }, children: [] },
      ],
      startTime: 0,
      endTime: 1000,
      samples: [2, 3, 4],
    };

    const summary = summarizeCpuProfile(tiedProfile, {
      driver: 'node-v8',
      runtime: 'node',
      durationMs: 250,
      heap: { heapUsed: 10 * 1024 * 1024, heapTotal: 20 * 1024 * 1024, rss: 30 * 1024 * 1024, external: 0, arrayBuffers: 0 },
      eventLoopDelayMs: { minMs: 0.2, meanMs: 1.8, p50Ms: 1.5, p99Ms: 4.25, maxMs: 9.5 },
      traceId: 'trace-123',
      spanId: 'span-456',
    });

    expect(summary.traceId).toBe('trace-123');
    expect(summary.spanId).toBe('span-456');
    expect(summary.topSelfFrames.map((f) => f.functionName)).toEqual(['alpha', 'alpha', 'beta|fn']);
    expect(summary.topTotalFrames[0]?.functionName).toBe('root');

    const md = formatProfileMarkdown(summary);
    expect(md).toContain('`beta\\|fn`');
    expect(md).toContain('Heap:');
    expect(md).toContain('Event Loop Delay:');

    const emptySummary = summarizeCpuProfile(
      { nodes: [], startTime: 0, endTime: 0 },
      { driver: 'none', runtime: 'edge', durationMs: 0 },
    );
    const emptyMd = formatProfileMarkdown(emptySummary);
    expect(emptyMd).toContain('| (none) | - | 0.00% | 0 | 0.00% | 0 |');
    expect(emptyMd).not.toContain('Heap:');
    expect(emptyMd).not.toContain('Event Loop Delay:');
  });
});
