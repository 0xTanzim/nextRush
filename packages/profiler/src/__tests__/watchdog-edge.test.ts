import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  analyzeHeapDiff,
  createProfiler,
  createWatchdog,
  parseSmapsRollup,
  selectProfilerDriver,
  type MemorySample,
  type ProfilerDriver,
} from '../index';

afterEach(() => {
  vi.restoreAllMocks();
});

function sample(overrides: Partial<MemorySample> = {}): MemorySample {
  return {
    timestampMs: 1,
    rss: 1000,
    heapTotal: 500,
    heapUsed: 200,
    external: 0,
    arrayBuffers: 0,
    ...overrides,
  };
}

describe('parseSmapsRollup', () => {
  it('reads the three rollup keys and ignores other lines', () => {
    const raw = [
      'Rss: 100 kB',
      'Pss: 200 kB',
      'Private_Dirty: 50 kB',
      'Shared_Clean: 25 kB',
      'garbage line',
    ].join('\n');
    expect(parseSmapsRollup(raw)).toEqual({
      pssBytes: 200 * 1024,
      privateDirtyBytes: 50 * 1024,
      sharedCleanBytes: 25 * 1024,
    });
  });

  it('defaults missing keys to zero', () => {
    expect(parseSmapsRollup('Pss: 10 kB')).toEqual({
      pssBytes: 10 * 1024,
      privateDirtyBytes: 0,
      sharedCleanBytes: 0,
    });
    expect(parseSmapsRollup('nothing here')).toBeUndefined();
  });
});

describe('watchdog slope and health checks', () => {
  it('flags a managed heap leak and triggers profiling once', async () => {
    const onProfileTrigger = vi.fn();
    let value = 0;
    const watchdog = createWatchdog({
      consecutiveSlopeThreshold: 3,
      minSlopeBytesPerSample: 1,
      onProfileTrigger,
      sampleFn: async () => {
        value += 10;
        return sample({ heapUsed: value });
      },
    });
    for (let i = 0; i < 5; i++) await watchdog.sample();
    const report = watchdog.heapSlopeReport();
    expect(report.healthy).toBe(false);
    expect(report.diagnosis).toBe('managed-heap-leak');
    expect(onProfileTrigger).toHaveBeenCalledTimes(1);

    const healthy = createWatchdog({
      consecutiveSlopeThreshold: 3,
      minSlopeBytesPerSample: 1,
      sampleFn: async () => sample({ heapUsed: 100 }),
    });
    await healthy.sample();
    await healthy.sample();
    expect(healthy.heapSlopeReport().healthy).toBe(true);
    expect(healthy.healthCheck()()).toBe(true);
  });

  it('flags native allocator growth when the managed heap is flat', async () => {
    let dirty = 0;
    const watchdog = createWatchdog({
      consecutiveSlopeThreshold: 2,
      minSlopeBytesPerSample: 1,
      sampleFn: async () => {
        dirty += 100;
        return sample({ heapUsed: 100, privateDirtyBytes: dirty });
      },
    });
    for (let i = 0; i < 4; i++) await watchdog.sample();
    expect(watchdog.heapSlopeReport().diagnosis).toBe('native-allocator-fragmentation');
  });

  it('drops empty samples and trims to maxSamples', async () => {
    let calls = 0;
    const watchdog = createWatchdog({
      consecutiveSlopeThreshold: 0,
      maxSamples: 4,
      sampleFn: async () => {
        calls += 1;
        return calls === 1 ? undefined : sample();
      },
    });
    expect(await watchdog.sample()).toBeUndefined();
    for (let i = 0; i < 6; i++) await watchdog.sample();
    expect(watchdog.getSamples()).toHaveLength(4);
  });

  it('merges trace context into samples', async () => {
    const watchdog = createWatchdog({
      getTraceContext: () => ({ traceId: 'trace', spanId: 'span' }),
      sampleFn: async () => sample(),
    });
    const merged = await watchdog.sample();
    expect(merged?.traceId).toBe('trace');
    expect(merged?.spanId).toBe('span');

    const withTrace = createWatchdog({
      getTraceContext: () => ({ traceId: 'ctx-trace' }),
      sampleFn: async () => sample({ traceId: 'own-trace' }),
    });
    const own = await withTrace.sample();
    expect(own?.traceId).toBe('own-trace');
  });

  it('reports unhealthy when the abort signal fired', async () => {
    const watchdog = createWatchdog({ sampleFn: async () => sample() });
    await watchdog.sample();
    const ctrl = new AbortController();
    ctrl.abort();
    expect(watchdog.healthCheck()(ctrl.signal)).toBe(false);
  });
});

describe('analyzeHeapDiff', () => {
  it('reports only persistently growing types, sorted by growth', () => {
    const report = analyzeHeapDiff(
      { Keep: 1, Flat: 5, Mixed: 1 },
      { Keep: 3, Flat: 5, Mixed: 4 },
      { Keep: 6, Flat: 5, Mixed: 3 },
    );
    expect(report.totalPersistentTypes).toBe(1);
    expect(report.entries[0]?.name).toBe('Keep');
    expect(report.summary).toContain('Keep');
  });

  it('reports a clean summary when nothing grows', () => {
    const report = analyzeHeapDiff({ A: 1 }, { A: 1 }, { A: 1 });
    expect(report.totalPersistentTypes).toBe(0);
    expect(report.summary).toContain('No object types');
  });
});

describe('createProfiler wiring', () => {
  it('defaults to the edge stub driver', async () => {
    const profiler = createProfiler({ runtime: 'edge' });
    expect(profiler.driver.id).toBe('none');
    const result = await profiler.capture({ durationMs: 1 });
    expect(result.supported).toBe(false);
    expect(selectProfilerDriver({ runtime: 'edge' }).id).toBe('none');
    profiler.shutdown();
  });

  it('maps driver heap stats into watchdog samples', async () => {
    const driver: ProfilerDriver = {
      id: 'node-v8',
      supported: true,
      captureCpuProfile: async () => ({ supported: false, reason: 'PROFILER_UNAVAILABLE', runtime: 'node', driver: 'none', recommendation: '' }),
      sampleHeapStats: async () => ({ heapUsed: 10, heapTotal: 20, external: 3, arrayBuffers: 4 }),
    };
    const profiler = createProfiler({ driver, watchdog: { autoStart: false } });
    const sampled = await profiler.watchdog.sample();
    expect(sampled?.rss).toBe(20);
    expect(sampled?.heapUsed).toBe(10);
    expect(sampled?.arrayBuffers).toBe(4);
    expect(typeof profiler.handler()).toBe('function');
    expect(profiler.heapSlopeReport().healthy).toBe(true);
    profiler.shutdown();
  });

  it('uses an explicit watchdog sampleFn and tolerates a driver with no heap stats', async () => {
    const profiler = createProfiler({ watchdog: { sampleFn: async () => sample({ rss: 7 }) } });
    expect((await profiler.watchdog.sample())?.rss).toBe(7);

    const noStats: ProfilerDriver = {
      id: 'none',
      supported: false,
      captureCpuProfile: async () => ({ supported: false, reason: 'EPHEMERAL_EDGE_ISOLATE', runtime: 'edge', driver: 'none', recommendation: '' }),
      sampleHeapStats: async () => undefined,
    };
    const empty = createProfiler({ driver: noStats });
    expect(await empty.watchdog.sample()).toBeUndefined();
    empty.shutdown();
  });
});
