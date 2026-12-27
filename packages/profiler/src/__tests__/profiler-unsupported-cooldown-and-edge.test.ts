import { describe, expect, it } from 'vitest';
import {
  createProfiler as createEdgeProfiler,
  selectProfilerDriver as selectEdgeProfilerDriver,
} from '../edge';
import { createProfileHandler, createProfiler } from '../index';

describe('M4 Adversarial: Profiler Unsupported Cooldown & Edge Safety', () => {
  it('exposes edge profiler driver selection, healthCheck, heapSlopeReport, handler, and shutdown', async () => {
    const defaultDriver = selectEdgeProfilerDriver();
    expect(defaultDriver.id).toBe('none');
    expect(await defaultDriver.captureCpuProfile()).toMatchObject({ supported: false, runtime: 'edge' });

    const cfDriver = selectEdgeProfilerDriver({ runtime: 'cloudflare-workers' });
    expect(await cfDriver.captureCpuProfile()).toMatchObject({
      supported: false,
      runtime: 'cloudflare-workers',
    });

    const edgeProfiler = createEdgeProfiler({ allowInProduction: true });
    expect(await edgeProfiler.capture()).toMatchObject({ supported: false });
    expect(edgeProfiler.healthCheck()()).toBe(true);
    expect(edgeProfiler.heapSlopeReport().healthy).toBe(true);
    expect(typeof edgeProfiler.handler()).toBe('function');
    expect(() => edgeProfiler.shutdown()).not.toThrow();
  });

  it('does not poison cooldown window with 429 when capture() returns supported:false (501)', async () => {
    const profiler = createProfiler({
      runtime: 'edge',
      cooldownMs: 60_000,
    });
    const handler = createProfileHandler(profiler, {
      allowInProduction: true,
      cooldownMs: 60_000,
    });

    const makeCtx = () => {
      let status = 200;
      let body: unknown;
      return {
        query: {},
        headers: {},
        set: () => {},
        get status() {
          return status;
        },
        set status(v: number) {
          status = v;
        },
        json: (data: unknown, s?: number) => {
          if (s !== undefined) status = s;
          body = data;
        },
        send: (data: unknown, s?: number) => {
          if (s !== undefined) status = s;
          body = data;
        },
        get result() {
          return { status, body };
        },
      };
    };

    const c1 = makeCtx();
    await handler(c1 as never, async () => {});
    expect(c1.result.status).toBe(501);

    const c2 = makeCtx();
    await handler(c2 as never, async () => {});
    expect(c2.result.status).toBe(501);
  });
});
