import { describe, expect, it } from 'vitest';
import {
  createNodeV8Driver,
  createWatchdog,
  formatProfileMarkdown,
  summarizeCpuProfile,
  type CpuProfile,
  type MemorySample,
} from '../index';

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

describe('watchdog edge branches', () => {
  it('attaches smaps counters and merges a missing trace context', async () => {
    const watchdog = createWatchdog({
      readSmapsRollup: async () => ({ pssBytes: 10, privateDirtyBytes: 5, sharedCleanBytes: 2 }),
      getTraceContext: () => ({}),
    });
    const sampled = await watchdog.sample();
    expect(sampled?.pssBytes).toBe(10);
    expect(sampled?.privateDirtyBytes).toBe(5);
    expect(sampled?.sharedCleanBytes).toBe(2);
    expect(sampled?.traceId).toBeUndefined();
    expect(sampled?.spanId).toBeUndefined();
  });

  it('returns an empty trend for a single sample', async () => {
    const watchdog = createWatchdog({ sampleFn: async () => sample() });
    await watchdog.sample();
    expect(watchdog.heapSlopeReport().consecutiveIncreases).toBe(0);
  });
});

describe('markdown profile formatting', () => {
  const profile: CpuProfile = {
    nodes: [
      { id: 1, callFrame: { functionName: 'a|b', url: 'app.ts', lineNumber: 9, columnNumber: 0 }, hitCount: 3 },
    ],
    startTime: 0,
    endTime: 1000,
  };

  it('renders heap and event-loop sections when present', () => {
    const summary = summarizeCpuProfile(profile, {
      driver: 'node-v8',
      runtime: 'node',
      durationMs: 1000,
      heap: { heapUsed: 2 * 1024 * 1024, heapTotal: 4 * 1024 * 1024 },
      eventLoopDelayMs: { minMs: 1, maxMs: 9, meanMs: 3, p50Ms: 2, p99Ms: 8 },
    });
    const markdown = formatProfileMarkdown(summary);
    expect(markdown).toContain('MiB used');
    expect(markdown).toContain('Event Loop Delay');
    expect(markdown).toContain('a\\|b');
  });

  it('omits optional sections and renders empty frame tables', () => {
    const summary = summarizeCpuProfile(
      { nodes: [], startTime: 0, endTime: 1 },
      { driver: 'none', runtime: 'edge', durationMs: 1 },
    );
    const markdown = formatProfileMarkdown(summary);
    expect(markdown).not.toContain('MiB used');
    expect(markdown).not.toContain('Event Loop Delay');
    expect(markdown).toContain('(none)');
  });
});

describe('node v8 wait abort', () => {
  it('returns promptly when the signal aborts during the capture window', async () => {
    const posts: string[] = [];
    const session = {
      connect: () => undefined,
      disconnect: () => undefined,
      post: async (method: string) => {
        posts.push(method);
        if (method === 'Profiler.stop') return { profile: { nodes: [], startTime: 0, endTime: 1 } };
        return {};
      },
    };
    const driverInstance = createNodeV8Driver('node', {
      createSession: async () => session,
      getHeapStatistics: async () => undefined,
      monitorEventLoopDelay: async () => undefined,
    });
    const ctrl = new AbortController();
    const started = performance.now();
    const run = driverInstance.captureCpuProfile({ durationMs: 5000, signal: ctrl.signal });
    setTimeout(() => {
      ctrl.abort();
    }, 10);
    const result = await run;
    expect(result.supported).toBe(true);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(posts).toContain('Profiler.stop');
  });
});
