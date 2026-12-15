import { describe, expect, it, vi } from 'vitest';

import {
  analyzeHeapDiff,
  createWatchdog,
  parseSmapsRollup,
  type CheckFn,
  type MemorySample,
} from '../index';

describe('parseSmapsRollup', () => {
  it('parses Linux /proc/self/smaps_rollup kB counters into bytes', () => {
    const raw = [
      '7f1234000000-7f1235000000 ---p 00000000 00:00 0 [rollup]',
      'Rss:               51200 kB',
      'Pss:               24576 kB',
      'Shared_Clean:      20480 kB',
      'Private_Dirty:     10240 kB',
    ].join('\n');

    expect(parseSmapsRollup(raw)).toEqual({
      pssBytes: 24_576 * 1024,
      privateDirtyBytes: 10_240 * 1024,
      sharedCleanBytes: 20_480 * 1024,
    });

    expect(parseSmapsRollup('unrelated text')).toBeUndefined();
  });
});

describe('createWatchdog', () => {
  it('exposes exact @nextrush/health CheckFn returning boolean and detects managed heap leaks', async () => {
    let tick = 0;
    const wd = createWatchdog({
      consecutiveSlopeThreshold: 4,
      minSlopeBytesPerSample: 1024 * 100,
      sampleFn: (): MemorySample => {
        tick++;
        return {
          timestampMs: tick * 1000,
          rss: 50_000_000 + tick * 200_000,
          heapTotal: 30_000_000 + tick * 200_000,
          heapUsed: 10_000_000 + tick * 200_000,
          external: 1_000_000,
          arrayBuffers: 500_000,
        };
      },
    });

    const check: CheckFn = wd.healthCheck();
    expect(await check()).toBe(true);

    for (let i = 0; i < 4; i++) {
      await wd.sample();
    }
    expect(await check()).toBe(true);

    await wd.sample();
    expect(await check()).toBe(false);

    const report = wd.heapSlopeReport();
    expect(report.healthy).toBe(false);
    expect(report.diagnosis).toBe('managed-heap-leak');
    expect(report.consecutiveIncreases).toBe(4);
    expect(report.recommendation).toContain('analyzeHeapDiff');

    const ac = new AbortController();
    ac.abort();
    expect(await check(ac.signal)).toBe(false);
  });

  it('distinguishes native allocator fragmentation when RSS/USS grows while heapUsed is flat', async () => {
    let tick = 0;
    const wd = createWatchdog({
      consecutiveSlopeThreshold: 3,
      minSlopeBytesPerSample: 100_000,
      sampleFn: (): MemorySample => {
        tick++;
        return {
          timestampMs: tick * 1000,
          rss: 40_000_000 + tick * 500_000,
          heapTotal: 20_000_000,
          heapUsed: 15_000_000,
          external: 5_000_000,
          arrayBuffers: 1_000_000,
          privateDirtyBytes: 30_000_000 + tick * 500_000,
        };
      },
    });

    for (let i = 0; i < 4; i++) {
      await wd.sample();
    }

    const report = wd.heapSlopeReport();
    expect(report.healthy).toBe(false);
    expect(report.diagnosis).toBe('native-allocator-fragmentation');
    expect(report.recommendation).toContain('libmimalloc.so');
    expect(await wd.healthCheck()()).toBe(false);
  });

  it('bounds retained sample history and keeps one sampling timer across start/stop', async () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');
    try {
      const wd = createWatchdog({
        sampleIntervalMs: 10_000,
        maxSamples: 5,
        autoStart: true,
      });
      wd.start();
      wd.start();
      expect(setIntervalSpy).toHaveBeenCalledTimes(1);
      for (let i = 0; i < 10; i++) {
        await wd.sample();
      }
      expect(wd.getSamples()).toHaveLength(7);
      wd.stop();
      wd.stop();
      expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
    } finally {
      setIntervalSpy.mockRestore();
      clearIntervalSpy.mockRestore();
    }
  });
});

describe('analyzeHeapDiff (3-Snapshot Heap Diff)', () => {
  it('isolates persistent monotonic growth and filters transient allocations', () => {
    const snap1 = { UserSession: 100, TransientBuffer: 50, StaticConfig: 10 };
    const snap2 = { UserSession: 250, TransientBuffer: 5000, StaticConfig: 10, LeakNode: 40 };
    const snap3 = { UserSession: 420, TransientBuffer: 60, StaticConfig: 10, LeakNode: 90 };

    const report = analyzeHeapDiff(snap1, snap2, snap3);
    expect(report.totalPersistentTypes).toBe(2);
    expect(report.entries.map((e) => e.name)).toEqual(['UserSession', 'LeakNode']);
    expect(report.entries[0]?.persistentGrowth).toBe(320);
    expect(report.entries[1]?.persistentGrowth).toBe(90);
    expect(report.summary).toContain('UserSession (+320)');

    const empty = analyzeHeapDiff({ A: 10 }, { A: 20 }, { A: 5 });
    expect(empty.totalPersistentTypes).toBe(0);
    expect(empty.summary).toContain('No object types');
  });
});
