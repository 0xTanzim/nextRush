import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EventLoopDelaySnapshot, HeapStatsSnapshot, ProfileCaptureResult } from '../types';
import {
  createBunJscDriver,
  createDenoV8Driver,
  createNodeV8Driver,
  selectProfilerDriver,
  type CpuProfile,
  type NodeInspectorSessionLike,
} from '../index';

afterEach(() => {
  vi.restoreAllMocks();
});

const EMPTY_PROFILE: CpuProfile = { nodes: [], startTime: 0, endTime: 1000 };

interface FakeSession extends NodeInspectorSessionLike {
  readonly posts: string[];
  connect: ReturnType<typeof vi.fn<() => void>>;
  disconnect: ReturnType<typeof vi.fn<() => void>>;
  post: ReturnType<
    typeof vi.fn<(method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>>
  >;
}

function fakeSession(postImpl?: (method: string) => Promise<Record<string, unknown>>): FakeSession {
  const posts: string[] = [];
  const post = vi.fn<(method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>>(
    async (method: string, _params?: Record<string, unknown>) => {
      posts.push(method);
      if (postImpl) return postImpl(method);
      if (method === 'Profiler.stop') return { profile: EMPTY_PROFILE };
      return {};
    },
  );
  return { posts, connect: vi.fn<() => void>(), disconnect: vi.fn<() => void>(), post };
}

describe('node v8 driver', () => {
  it('delegates heap and event-loop sampling', async () => {
    const heap = { heapUsed: 1, heapTotal: 2 };
    const eld = { minMs: 1, maxMs: 2, meanMs: 1.5, p50Ms: 1, p99Ms: 2 };
    const driver = createNodeV8Driver('node', {
      getHeapStatistics: async () => heap,
      monitorEventLoopDelay: async () => eld,
    });
    expect(await driver.sampleHeapStats()).toBe(heap);
    expect(await driver.sampleEventLoopDelay?.(5)).toBe(eld);
  });

  it('reports unsupported when the inspector session cannot be created', async () => {
    const withCode = createNodeV8Driver('node', {
      createSession: async () => {
        throw Object.assign(new Error('nope'), { code: 'ERR_INSPECTOR_NOT_AVAILABLE' });
      },
    });
    const result = await withCode.captureCpuProfile({ durationMs: 1 });
    expect(result.supported).toBe(false);
    if (!result.supported) {
      expect(result.reason).toBe('PROFILER_UNAVAILABLE');
      expect(result.errorCode).toBe('ERR_INSPECTOR_NOT_AVAILABLE');
    }

    const withoutCode = createNodeV8Driver('node', {
      createSession: async () => {
        throw new Error('nope');
      },
    });
    const bare = await withoutCode.captureCpuProfile({ durationMs: 1 });
    expect(bare.supported).toBe(false);
    if (!bare.supported) {
      expect(bare.errorCode).toBeUndefined();
    }
  });

  it('captures a summary with heap and event-loop delay', async () => {
    const session = fakeSession();
    const driver = createNodeV8Driver('node', {
      createSession: async () => session,
      getHeapStatistics: async () => ({ heapUsed: 10, heapTotal: 20 }),
      monitorEventLoopDelay: async () => ({ minMs: 1, maxMs: 2, meanMs: 1.5, p50Ms: 1, p99Ms: 2 }),
    });
    const result: ProfileCaptureResult = await driver.captureCpuProfile({ durationMs: 1, traceId: 't1', spanId: 's1' });
    expect(result.supported).toBe(true);
    if (result.supported) {
      expect(result.driver).toBe('node-v8');
      expect(result.traceId).toBe('t1');
      expect(result.spanId).toBe('s1');
      expect(result.heap?.heapUsed).toBe(10);
      expect(result.eventLoopDelayMs?.maxMs).toBe(2);
    }
    expect(session.posts).toContain('Profiler.start');
    expect(session.disconnect).toHaveBeenCalledTimes(1);
  });

  it('omits optional heap and delay data and supports markdown/cpuprofile formats', async () => {
    const session = fakeSession();
    const driver = createNodeV8Driver('node', {
      createSession: async () => session,
      getHeapStatistics: async () => undefined,
      monitorEventLoopDelay: async () => undefined,
    });
    const summary = await driver.captureCpuProfile({ durationMs: 1 });
    expect(summary.supported).toBe(true);
    if (summary.supported) {
      expect(summary.heap).toBeUndefined();
      expect(summary.eventLoopDelayMs).toBeUndefined();
    }

    const markdown = await driver.captureCpuProfile({ durationMs: 1, format: 'markdown' });
    expect(markdown.supported).toBe(true);
    if (markdown.supported) {
      expect(markdown.markdown).toContain('# NextRush CPU Profile');
      expect(markdown.markdown).toContain('(none)');
    }

    const cpuprofile = await driver.captureCpuProfile({ durationMs: 1, format: 'cpuprofile' });
    expect(cpuprofile.supported).toBe(true);
    if (cpuprofile.supported) {
      expect(cpuprofile.profile).toEqual(EMPTY_PROFILE);
    }
  });

  it('disconnects even when disabling the profiler fails', async () => {
    const session = fakeSession(async (method) => {
      if (method === 'Profiler.disable') throw new Error('disable failed');
      if (method === 'Profiler.stop') return { profile: EMPTY_PROFILE };
      return {};
    });
    const driver = createNodeV8Driver('node', {
      createSession: async () => session,
      getHeapStatistics: async () => undefined,
      monitorEventLoopDelay: async () => undefined,
    });
    const result = await driver.captureCpuProfile({ durationMs: 1 });
    expect(result.supported).toBe(true);
    expect(session.disconnect).toHaveBeenCalledTimes(1);
  });

  it('honours an already-aborted signal without waiting', async () => {
    const session = fakeSession();
    const driver = createNodeV8Driver('node', {
      createSession: async () => session,
      getHeapStatistics: async () => undefined,
      monitorEventLoopDelay: async () => undefined,
    });
    const ctrl = new AbortController();
    ctrl.abort();
    const result = await driver.captureCpuProfile({ durationMs: 10_000, signal: ctrl.signal });
    expect(result.supported).toBe(true);
  });
});

describe('bun jsc driver', () => {
  const raw = { heapSize: 100, heapCapacity: 200, extraMemorySize: 5, objectCount: 7 };

  it('returns undefined heap stats when the module is missing or throws', async () => {
    expect(await createBunJscDriver('bun', { loadJsc: async () => undefined }).sampleHeapStats()).toBeUndefined();
    expect(
      await createBunJscDriver('bun', {
        loadJsc: async () => {
          throw new Error('nope');
        },
      }).sampleHeapStats(),
    ).toBeUndefined();
    expect(
      await createBunJscDriver('bun', {
        loadJsc: async () => ({ heapStats: () => {
          throw new Error('heap failed');
        } }),
      }).sampleHeapStats(),
    ).toBeUndefined();
  });

  it('maps raw heap stats', async () => {
    const driver = createBunJscDriver('bun', { loadJsc: async () => ({ heapStats: () => raw }) });
    const stats = await driver.sampleHeapStats();
    expect(stats?.heapUsed).toBe(100);
  });

  it('reports unsupported when the module fails to load or is absent', async () => {
    const withCode = createBunJscDriver('bun', {
      loadJsc: async () => {
        throw Object.assign(new Error('no'), { code: 'ERR_MODULE_NOT_FOUND' });
      },
    });
    const withCodeRes = await withCode.captureCpuProfile({ durationMs: 1 });
    expect(withCodeRes.supported).toBe(false);
    if (!withCodeRes.supported) {
      expect(withCodeRes.errorCode).toBe('ERR_MODULE_NOT_FOUND');
    }

    const withoutCode = createBunJscDriver('bun', {
      loadJsc: async () => {
        throw new Error('no');
      },
    });
    const withoutCodeRes = await withoutCode.captureCpuProfile({ durationMs: 1 });
    expect(withoutCodeRes.supported).toBe(false);
    if (!withoutCodeRes.supported) {
      expect(withoutCodeRes.errorCode).toBeUndefined();
    }

    const absent = createBunJscDriver('bun', { loadJsc: async () => undefined });
    const result = await absent.captureCpuProfile({ durationMs: 1 });
    expect(result.supported).toBe(false);
    if (!result.supported) {
      expect(result.recommendation).toContain('bun:jsc module is unavailable');
    }
  });

  it('captures with and without optional jsc hooks', async () => {
    const full = createBunJscDriver('bun', {
      loadJsc: async () => ({
        heapStats: () => raw,
        startSamplingProfiler: vi.fn(),
        samplingProfilerStackTraces: () => [],
      }),
    });
    const summary = await full.captureCpuProfile({ durationMs: 1, traceId: 't', spanId: 's' });
    expect(summary.supported).toBe(true);
    if (summary.supported) {
      expect(summary.traceId).toBe('t');
      expect(summary.heap).toBeDefined();
    }

    const minimal = createBunJscDriver('bun', {
      loadJsc: async () => ({ heapStats: () => raw }),
    });
    const result = await minimal.captureCpuProfile({ durationMs: 1, format: 'markdown' });
    expect(result.supported).toBe(true);
    if (result.supported) {
      expect(result.markdown).toBeDefined();
    }
  });

  it('returns unsupported when capture throws', async () => {
    const driver = createBunJscDriver('bun', {
      loadJsc: async () => ({
        heapStats: () => {
          throw Object.assign(new Error('boom'), { code: 'ERR_CAPTURE' });
        },
        samplingProfilerStackTraces: () => [],
      }),
    });
    const result = await driver.captureCpuProfile({ durationMs: 1 });
    expect(result.supported).toBe(false);
    if (!result.supported) {
      expect(result.errorCode).toBe('ERR_CAPTURE');
    }
  });
});

describe('deno v8 driver', () => {
  it('reads memory usage safely', async () => {
    expect(await createDenoV8Driver('deno', { getDeno: () => undefined }).sampleHeapStats()).toBeUndefined();
    expect(
      await createDenoV8Driver('deno', {
        getDeno: () => ({
          memoryUsage: () => {
            throw new Error('denied');
          },
        }),
      }).sampleHeapStats(),
    ).toBeUndefined();
    const stats = await createDenoV8Driver('deno', {
      getDeno: () => ({ memoryUsage: () => ({ rss: 10, heapTotal: 8, heapUsed: 4, external: 2 }) }),
    }).sampleHeapStats();
    expect(stats?.heapUsed).toBe(4);
  });

  it('reports unsupported when no inspector session is available', async () => {
    const driver = createDenoV8Driver('deno', { createInspectorSession: async () => undefined });
    const result = await driver.captureCpuProfile({ durationMs: 1 });
    expect(result.supported).toBe(false);
    if (!result.supported) {
      expect(result.recommendation).toContain('--inspect');
    }
  });

  it('captures summary, markdown and cpuprofile variants', async () => {
    const session = fakeSession();
    const driver = createDenoV8Driver('deno', {
      createInspectorSession: async () => session,
      getDeno: () => ({ memoryUsage: () => ({ rss: 10, heapTotal: 8, heapUsed: 4, external: 2 }) }),
    });
    const stats: ProfileCaptureResult = await driver.captureCpuProfile({ durationMs: 1 });
    expect(stats.supported).toBe(true);
    if (stats.supported) {
      expect(stats.heap?.heapUsed).toBe(4);
    }
    const md = await driver.captureCpuProfile({ durationMs: 1, format: 'markdown' });
    expect(md.supported).toBe(true);
    if (md.supported) {
      expect(md.markdown).toBeDefined();
    }
    const cpu = await driver.captureCpuProfile({ durationMs: 1, format: 'cpuprofile' });
    expect(cpu.supported).toBe(true);
    if (cpu.supported) {
      expect(cpu.profile).toBeDefined();
    }
  });

  it('returns unsupported when the session throws and survives a failing disconnect', async () => {
    const failing = fakeSession(async (method) => {
      if (method === 'Profiler.start') throw Object.assign(new Error('start failed'), { code: 'ERR_START' });
      return {};
    });
    failing.disconnect.mockImplementation(() => {
      throw new Error('disconnect failed');
    });
    const driver = createDenoV8Driver('deno', { createInspectorSession: async () => failing });
    const result = await driver.captureCpuProfile({ durationMs: 1 });
    expect(result.supported).toBe(false);
    if (!result.supported) {
      expect(result.errorCode).toBe('ERR_START');
    }
  });
});

describe('driver registry', () => {
  it('selects a driver by capability', () => {
    expect(selectProfilerDriver({ runtime: 'deno' }).id).toBe('deno-v8');
    expect(selectProfilerDriver({ runtime: 'bun' }).id).toBe('bun-jsc');
    expect(selectProfilerDriver({ runtime: 'node' }).id).toBe('node-v8');
    expect(selectProfilerDriver({ runtime: 'edge' }).id).toBe('none');
  });
});

describe('default runtime loaders', () => {
  it('node default deps read real process memory and event-loop delay', async () => {
    const driver = createNodeV8Driver('node');
    const heap: HeapStatsSnapshot | undefined = await driver.sampleHeapStats();
    expect(heap?.heapUsed).toBeGreaterThan(0);
    expect(heap?.heapTotal).toBeGreaterThan(0);

    const eld: EventLoopDelaySnapshot | undefined = await driver.sampleEventLoopDelay?.(20);
    expect(eld?.maxMs).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(eld?.p99Ms)).toBe(true);
  });

  it('bun default loader degrades to unavailable when bun:jsc is absent', async () => {
    const driver = createBunJscDriver('bun');
    expect(await driver.sampleHeapStats()).toBeUndefined();
    const result = await driver.captureCpuProfile({ durationMs: 1 });
    expect(result.supported).toBe(false);
    if (!result.supported) {
      expect(result.recommendation).toContain('bun:jsc module is unavailable');
    }
  });

  it('deno default loader returns no heap stats without a Deno global', async () => {
    const driver = createDenoV8Driver('deno');
    expect(await driver.sampleHeapStats()).toBeUndefined();
  });

  it('deno driver returns PROFILER_UNAVAILABLE when createInspectorSession rejects', async () => {
    const denied = Object.assign(new Error('Permission denied'), { code: 'EACCES' });
    const driver = createDenoV8Driver('deno', {
      createInspectorSession: () => Promise.reject(denied),
    });

    const result = await driver.captureCpuProfile({ durationMs: 1 });

    expect(result).toMatchObject({
      supported: false,
      reason: 'PROFILER_UNAVAILABLE',
      driver: 'none',
      errorCode: 'EACCES',
    });
  });
});
