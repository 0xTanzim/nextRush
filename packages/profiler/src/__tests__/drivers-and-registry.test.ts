import { capabilitiesFor } from '@nextrush/runtime';
import { describe, expect, it, vi } from 'vitest';

import {
  createBunJscDriver,
  createDenoV8Driver,
  createEdgeStubDriver,
  createNodeV8Driver,
  createProfiler,
  selectProfilerDriver,
  type CpuProfile,
  type NodeInspectorSessionLike,
} from '../index';

const sampleProfile: CpuProfile = {
  startTime: 1000,
  endTime: 20_000,
  nodes: [
    {
      id: 1,
      callFrame: { functionName: '(root)', url: '', lineNumber: 0, columnNumber: 0 },
      children: [2],
    },
    {
      id: 2,
      callFrame: { functionName: 'hotHandler', url: 'app.ts', lineNumber: 9, columnNumber: 4 },
      children: [],
    },
  ],
  samples: [2, 2, 2],
};

describe('selectProfilerDriver (capability-based selection)', () => {
  it('selects node-v8 for Node capabilities', () => {
    const driver = selectProfilerDriver({
      capabilities: capabilitiesFor('node'),
      runtime: 'node',
    });
    expect(driver.id).toBe('node-v8');
    expect(driver.supported).toBe(true);
  });

  it('selects bun-jsc for Bun capabilities', () => {
    const driver = selectProfilerDriver({
      capabilities: capabilitiesFor('bun'),
      runtime: 'bun',
    });
    expect(driver.id).toBe('bun-jsc');
    expect(driver.supported).toBe(true);
  });

  it('selects deno-v8 for Deno capabilities', () => {
    const driver = selectProfilerDriver({
      capabilities: capabilitiesFor('deno'),
      runtime: 'deno',
    });
    expect(driver.id).toBe('deno-v8');
    expect(driver.supported).toBe(true);
  });

  it('selects edge-stub for Cloudflare Workers, Vercel Edge, Deno Deploy, and unknown runtimes', () => {
    for (const rt of ['cloudflare-workers', 'vercel-edge', 'edge', 'deno-deploy'] as const) {
      const driver = selectProfilerDriver({
        capabilities: capabilitiesFor(rt),
        runtime: rt,
      });
      expect(driver.id).toBe('none');
      expect(driver.supported).toBe(false);
    }
  });
});

describe('edge-stub driver', () => {
  it('returns deterministic EPHEMERAL_EDGE_ISOLATE response', async () => {
    const driver = createEdgeStubDriver('cloudflare-workers');
    const result = await driver.captureCpuProfile();
    expect(result.supported).toBe(false);
    if (!result.supported) {
      expect(result.reason).toBe('EPHEMERAL_EDGE_ISOLATE');
      expect(result.runtime).toBe('cloudflare-workers');
      expect(result.driver).toBe('none');
      expect(result.recommendation).toContain('@nextrush/telemetry');
    }
    expect(await driver.sampleHeapStats()).toBeUndefined();
  });
});

describe('node-v8 driver', () => {
  it('captures a real short CPU profile and heap/ELD stats in Node', async () => {
    const driver = createNodeV8Driver('node');
    const heap = await driver.sampleHeapStats();
    expect(heap?.heapUsed).toBeGreaterThan(0);
    expect(heap?.heapTotal).toBeGreaterThan(0);

    const result = await driver.captureCpuProfile({ durationMs: 25, format: 'markdown' });
    expect(result.supported).toBe(true);
    if (result.supported) {
      expect(result.driver).toBe('node-v8');
      expect(result.format).toBe('markdown');
      expect(result.markdown).toContain('# NextRush CPU Profile (node-v8)');
      expect(result.summary.schemaVersion).toBe('1.0');
    }
  });

  it('always disconnects inspector session even if Profiler.start throws and supports AbortSignal', async () => {
    const disconnect = vi.fn();
    const post = vi.fn(async (method: string) => {
      if (method === 'Profiler.start') {
        throw new Error('inspector failed');
      }
      return {};
    });
    const session: NodeInspectorSessionLike = {
      connect: vi.fn(),
      disconnect,
      post,
    };

    const driver = createNodeV8Driver('node', {
      createSession: async () => session,
    });

    await expect(driver.captureCpuProfile({ durationMs: 50 })).rejects.toThrow('inspector failed');
    expect(disconnect).toHaveBeenCalledTimes(1);

    const ac = new AbortController();
    ac.abort();
    const okSession: NodeInspectorSessionLike = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      post: vi.fn(async (method: string) => (method === 'Profiler.stop' ? { profile: sampleProfile } : {})),
    };
    const abortDriver = createNodeV8Driver('node', {
      createSession: async () => okSession,
      getHeapStatistics: async () => ({ heapUsed: 100, heapTotal: 200 }),
      monitorEventLoopDelay: async () => ({ minMs: 0, maxMs: 1, meanMs: 0.5, p50Ms: 0.5, p99Ms: 1 }),
    });
    const abortedRes = await abortDriver.captureCpuProfile({ durationMs: 5000, signal: ac.signal });
    expect(abortedRes.supported).toBe(true);
    expect(okSession.disconnect).toHaveBeenCalledTimes(1);
  });

  it('returns PROFILER_UNAVAILABLE when session creation fails', async () => {
    const driver = createNodeV8Driver('node', {
      createSession: async () => {
        throw new Error('no inspector');
      },
    });
    const res = await driver.captureCpuProfile();
    expect(res.supported).toBe(false);
    if (!res.supported) {
      expect(res.reason).toBe('PROFILER_UNAVAILABLE');
    }
  });
});

describe('bun-jsc driver', () => {
  it('calls heapStats() ONLY on periodic watchdog sample or single-flight capture, never during scrapes', async () => {
    const heapStatsSpy = vi.fn(() => ({
      heapSize: 4_000_000,
      heapCapacity: 8_000_000,
      extraMemorySize: 128_000,
      objectCount: 4200,
    }));
    const startSamplingProfiler = vi.fn();
    const samplingProfilerStackTraces = vi.fn(() => ['handleRequest\nrouterDispatch', 'handleRequest']);

    const driver = createBunJscDriver('bun', {
      loadJsc: async () => ({
        heapStats: heapStatsSpy,
        startSamplingProfiler,
        samplingProfilerStackTraces,
      }),
    });

    const profiler = createProfiler({ driver });

    // Simulate 100 /_nextrush/metrics scrapes reading healthCheck/heapSlopeReport
    for (let i = 0; i < 100; i++) {
      profiler.heapSlopeReport();
      await profiler.healthCheck()();
    }
    expect(heapStatsSpy).toHaveBeenCalledTimes(0);

    // Periodic watchdog sample triggers heapStats() once
    await profiler.watchdog.sample();
    expect(heapStatsSpy).toHaveBeenCalledTimes(1);

    // On-demand capture triggers sampling profiler + heapStats() once
    const res = await profiler.capture({ durationMs: 5, format: 'cpuprofile' });
    expect(heapStatsSpy).toHaveBeenCalledTimes(2);
    expect(startSamplingProfiler).toHaveBeenCalledTimes(1);
    expect(res.supported).toBe(true);
    if (res.supported) {
      expect(res.driver).toBe('bun-jsc');
      expect(res.summary.topSelfFrames[0]?.functionName).toBe('handleRequest');
      expect(res.profile?.samples?.length).toBe(2);
    }
  });

  it('returns PROFILER_UNAVAILABLE when bun:jsc cannot be loaded', async () => {
    const driver = createBunJscDriver('bun', { loadJsc: async () => undefined });
    expect(await driver.sampleHeapStats()).toBeUndefined();
    const res = await driver.captureCpuProfile();
    expect(res.supported).toBe(false);
    if (!res.supported) {
      expect(res.reason).toBe('PROFILER_UNAVAILABLE');
    }
  });
});

describe('deno-v8 driver', () => {
  it('safely probes Deno.memoryUsage() and inspector session', async () => {
    const throwingDriver = createDenoV8Driver('deno', {
      getDeno: () => ({
        memoryUsage: () => {
          throw new Error('PermissionDenied');
        },
      }),
      createInspectorSession: async () => undefined,
    });
    expect(await throwingDriver.sampleHeapStats()).toBeUndefined();
    const unavail = await throwingDriver.captureCpuProfile();
    expect(unavail.supported).toBe(false);
    if (!unavail.supported) {
      expect(unavail.reason).toBe('PROFILER_UNAVAILABLE');
    }

    const okDriver = createDenoV8Driver('deno', {
      getDeno: () => ({
        memoryUsage: () => ({ rss: 1000, heapTotal: 500, heapUsed: 300, external: 50 }),
      }),
      createInspectorSession: async () => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
        post: vi.fn(async (m: string) => (m === 'Profiler.stop' ? { profile: sampleProfile } : {})),
      }),
    });

    const heap = await okDriver.sampleHeapStats();
    expect(heap).toEqual({ rss: 1000, heapTotal: 500, heapUsed: 300, external: 50 });

    const res = await okDriver.captureCpuProfile({ durationMs: 5, format: 'summary-json' });
    expect(res.supported).toBe(true);
    if (res.supported) {
      expect(res.driver).toBe('deno-v8');
      expect(res.heap?.rss).toBe(1000);
    }
  });
});
