import { describe, expect, it, vi } from 'vitest';
import { createBunJscDriver } from '../drivers/bun-jsc';

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined';

describe('bun-jsc driver trace parsing and cleanup', () => {
  it('parses Bun 1.5 { interval, traces, sources } objects into a full call tree', async () => {
    const samplingProfilerStackTraces = vi.fn(() => ({
      interval: 0.001,
      sources: [{ sourceID: 2, url: '/app/server.ts' }],
      traces: [
        {
          timestamp: 100.1,
          frames: [
            {
              sourceID: 2,
              name: 'inner',
              sourceURL: '/app/server.ts',
              line: 12,
              column: 5,
            },
            {
              sourceID: 2,
              name: 'outer',
              line: 24,
              column: 2,
            },
            {
              sourceID: 2,
              name: '',
            },
          ],
        },
        {
          timestamp: 101.2,
          frames: [
            {
              sourceID: 2,
              name: 'inner',
              sourceURL: '/app/server.ts',
              line: 12,
              column: 5,
            },
            {
              sourceID: 2,
              name: 'outer',
              line: 24,
              column: 2,
            },
            {
              sourceID: 2,
              name: '',
            },
          ],
        },
      ],
    }));

    const driver = createBunJscDriver('bun', {
      loadJsc: async () => ({
        heapStats: () => ({ heapSize: 1024, heapCapacity: 2048 }),
        startSamplingProfiler: vi.fn(),
        samplingProfilerStackTraces: samplingProfilerStackTraces as never,
      }),
    });

    const result = await driver.captureCpuProfile({ durationMs: 1, format: 'cpuprofile' });
    expect(result.supported).toBe(true);
    if (!result.supported) return;

    expect(result.profile?.samples).toHaveLength(2);
    expect(result.summary.totalSamples).toBe(2);
    expect(result.summary.topSelfFrames[0]).toMatchObject({
      functionName: 'inner',
      url: '/app/server.ts',
      lineNumber: 11,
      columnNumber: 4,
      selfHits: 2,
      totalHits: 2,
    });
    expect(
      result.summary.topTotalFrames.find((frame) => frame.functionName === 'outer'),
    ).toMatchObject({
      functionName: 'outer',
      url: '/app/server.ts',
      lineNumber: 23,
      columnNumber: 1,
      selfHits: 0,
      totalHits: 2,
    });
  });

  it('returns an empty valid profile for empty {} and { traces: [] } objects without crashing', async () => {
    for (const payload of [{}, { interval: 0.001, traces: [], sources: [] }]) {
      const driver = createBunJscDriver('bun', {
        loadJsc: async () => ({
          heapStats: () => ({ heapSize: 10, heapCapacity: 20 }),
          startSamplingProfiler: vi.fn(),
          samplingProfilerStackTraces: () => payload as never,
        }),
      });

      const result = await driver.captureCpuProfile({ durationMs: 1, format: 'cpuprofile' });
      expect(result.supported).toBe(true);
      if (result.supported) {
        expect(result.profile?.samples).toEqual([]);
        expect(result.summary.totalSamples).toBe(0);
      }
    }
  });

  it('continues parsing legacy string[] traces', async () => {
    const driver = createBunJscDriver('bun', {
      loadJsc: async () => ({
        heapStats: () => ({ heapSize: 10, heapCapacity: 20 }),
        startSamplingProfiler: vi.fn(),
        samplingProfilerStackTraces: () => ['handleReq\nouter', 'handleReq'],
      }),
    });

    const result = await driver.captureCpuProfile({ durationMs: 1, format: 'cpuprofile' });
    expect(result.supported).toBe(true);
    if (result.supported) {
      expect(result.profile?.samples).toHaveLength(2);
      expect(result.summary.topSelfFrames[0]?.functionName).toBe('handleReq');
    }
  });

  it('returns PROFILER_UNAVAILABLE for malformed non-iterable trace payloads', async () => {
    for (const malformed of [null, 42, 'bad', { traces: 'not-an-array' }]) {
      const driver = createBunJscDriver('bun', {
        loadJsc: async () => ({
          heapStats: () => ({ heapSize: 10, heapCapacity: 20 }),
          startSamplingProfiler: vi.fn(),
          samplingProfilerStackTraces: () => malformed as never,
        }),
      });

      const result = await driver.captureCpuProfile({ durationMs: 1 });
      expect(result.supported).toBe(false);
      if (!result.supported) {
        expect(result.reason).toBe('PROFILER_UNAVAILABLE');
        expect(result.recommendation).toContain('bun:jsc');
      }
    }
  });

  it('drains buffered traces when aborted or when heapStats throws after profiler start', async () => {
    const ac = new AbortController();
    ac.abort();
    const drainSpy = vi.fn(() => ({ interval: 0.001, traces: [], sources: [] }));
    const abortedDriver = createBunJscDriver('bun', {
      loadJsc: async () => ({
        heapStats: () => ({ heapSize: 10, heapCapacity: 20 }),
        startSamplingProfiler: vi.fn(),
        samplingProfilerStackTraces: drainSpy as never,
      }),
    });

    const abortedResult = await abortedDriver.captureCpuProfile({
      durationMs: 5000,
      signal: ac.signal,
    });
    expect(abortedResult.supported).toBe(true);
    expect(drainSpy).toHaveBeenCalledTimes(1);

    const errorDrainSpy = vi.fn(() => ({ interval: 0.001, traces: [], sources: [] }));
    let traceCalls = 0;
    const errorDriver = createBunJscDriver('bun', {
      loadJsc: async () => ({
        heapStats: () => ({ heapSize: 10, heapCapacity: 20 }),
        startSamplingProfiler: vi.fn(),
        samplingProfilerStackTraces: (() => {
          traceCalls++;
          if (traceCalls === 1) {
            throw Object.assign(new Error('trace boom'), { code: 'ERR_TRACE' });
          }
          return errorDrainSpy();
        }) as never,
      }),
    });

    const errResult = await errorDriver.captureCpuProfile({ durationMs: 1 });
    expect(errResult.supported).toBe(false);
    expect(errorDrainSpy).toHaveBeenCalledTimes(1);
  });

  it.skipIf(!isBun)('captures a live CPU profile on Bun without throwing', async () => {
    const driver = createBunJscDriver('bun');
    const pending = driver.captureCpuProfile({ durationMs: 30, format: 'cpuprofile' });
    let sink = 0;
    const end = Date.now() + 25;
    while (Date.now() < end) {
      for (let i = 0; i < 10_000; i++) {
        sink += i;
      }
    }
    const result = await pending;
    expect(sink).toBeGreaterThan(0);
    expect(result.supported).toBe(true);
    if (result.supported) {
      expect(result.driver).toBe('bun-jsc');
      expect(result.profile?.nodes.length).toBeGreaterThanOrEqual(1);
    }
  });
});
