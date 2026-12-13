import { describe, expect, it } from 'vitest';
import {
  STREAM_OBSERVER_KEY,
  TELEMETRY_CONTEXT_KEY,
} from '@nextrush/types';
import { DeadlineScheduler } from '../deadline-scheduler';
import { WebContextBase, type WebStreamRunnersOrLoader } from '../web-context-base';

const TELEMETRY_CARRIER_KEY = Symbol.for('nr.telemetryCarrier');
const INGRESS_TIME_KEY = Symbol.for('nr.ingressMs');

class BareWebContext extends WebContextBase {
  constructor(req: Request, runners: WebStreamRunnersOrLoader) {
    super(req, '', 'node', runners);
  }
}

describe('@nextrush/runtime Stage 2 optimization contracts', () => {
  it('WebContextBase uses <= 12 inline fields and stores telemetry lazily in _cold', () => {
    const req = new Request('http://127.0.0.1/hello');
    const runner: WebStreamRunnersOrLoader = () => Promise.resolve({} as never);
    const ctx = new BareWebContext(req, runner);
    const ownKeys = Object.getOwnPropertyNames(ctx);
    expect(ownKeys.length).toBeLessThanOrEqual(12);
    expect(ownKeys).not.toContain('_telCarrier');
    expect(ownKeys).not.toContain('_telStreamObs');
    expect(ownKeys).not.toContain('_telCtx');
    expect(ownKeys).not.toContain('_ingressMs');

    const sym = ctx as unknown as Record<symbol, unknown>;
    expect(sym[TELEMETRY_CARRIER_KEY]).toBeUndefined();
    expect(sym[TELEMETRY_CONTEXT_KEY]).toBeUndefined();
    expect(sym[STREAM_OBSERVER_KEY]).toBeUndefined();
    expect(sym[INGRESS_TIME_KEY]).toBeUndefined();

    sym[TELEMETRY_CARRIER_KEY] = { id: 1 };
    sym[TELEMETRY_CONTEXT_KEY] = { id: 2 };
    sym[STREAM_OBSERVER_KEY] = { id: 3 };
    sym[INGRESS_TIME_KEY] = 123.5;

    expect(sym[TELEMETRY_CARRIER_KEY]).toEqual({ id: 1 });
    expect(sym[TELEMETRY_CONTEXT_KEY]).toEqual({ id: 2 });
    expect(sym[STREAM_OBSERVER_KEY]).toEqual({ id: 3 });
    expect(sym[INGRESS_TIME_KEY]).toBe(123.5);
  });

  it('WebContextBase caches multiple adapter streamRunners without materializing _cold', async () => {
    const req = new Request('http://127.0.0.1/hello');
    const loaderA: WebStreamRunnersOrLoader = () => Promise.resolve({} as never);
    const loaderB: WebStreamRunnersOrLoader = () => Promise.resolve({} as never);
    const loaderC: WebStreamRunnersOrLoader = () => Promise.resolve({} as never);

    const a = new BareWebContext(req, loaderA);
    const b = new BareWebContext(req, loaderB);
    const c = new BareWebContext(req, loaderC);

    expect((a as unknown as { _cold: unknown })._cold).toBeUndefined();
    expect((b as unknown as { _cold: unknown })._cold).toBeUndefined();
    expect((c as unknown as { _cold: unknown })._cold).toBeUndefined();

    const runners = Array.from({ length: 10 }, (_, idx) => {
      const tag = `app-${String(idx)}`;
      const fn: WebStreamRunnersOrLoader = () =>
        ({
          runTextStream: async (_ctx, run) => {
            await run({ write: async () => undefined, writeLine: async () => undefined, close: async () => undefined, tag } as never);
          },
          runSSEStream: async () => undefined,
          runNDJSONStream: async () => undefined,
        }) as unknown as WebStreamRunners;
      return fn;
    });
    const contexts = runners.map((r) => new BareWebContext(req, r));
    const observedTags: string[] = [];
    for (const ctx of contexts) {
      await ctx.stream(async (w) => {
        observedTags.push((w as unknown as { tag: string }).tag);
      });
    }
    expect(observedTags).toEqual(Array.from({ length: 10 }, (_, idx) => `app-${String(idx)}`));
  });

  it('DeadlineScheduler allocates wheel arrays lazily on first registerArg', async () => {
    const sched = new DeadlineScheduler();
    const raw = sched as unknown as { _bh?: unknown; _w32?: unknown; _d?: unknown };
    expect(raw._bh).toBeUndefined();
    expect(raw._w32).toBeUndefined();
    expect(raw._d).toBeUndefined();

    sched.cancelId(123);

    let fired = false;
    await new Promise<void>((resolve) => {
      sched.registerArg(5, () => {
        fired = true;
        resolve();
      }, null);
    });
    expect(fired).toBe(true);
    expect(raw._bh).toBeDefined();
  });
});
