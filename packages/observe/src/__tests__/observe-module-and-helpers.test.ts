import { describe, expect, it, vi } from 'vitest';
import {
  OBSERVE_ASYNC_FACTORY_KEY,
  OBSERVE_MODULE_HANDLE_KEY,
} from '@nextrush/types/symbols';
import {
  ObserveModule,
  captureError,
  count,
  emitLog,
  logContext,
  observe,
  runBackground,
  setContext,
  timing,
  trace,
  tracedFetch,
  wrap,
} from '../index.js';

describe('@nextrush/observe module and top-level helper fallbacks', () => {
  it('behaves safely as no-op / pass-through when no active observe handle exists', async () => {
    expect(trace('work', (span) => {
      span.setAttribute('k', 'v');
      return 123;
    })).toBe(123);

    expect(runBackground('bg', () => 'done')).toBe('done');
    expect(captureError(new Error('standalone'))).toMatch(/^err_[a-f0-9]+$/);
    setContext({ userId: 'u1' });
    expect(logContext()).toBeUndefined();
    emitLog('INFO', 'hello', { a: 1 });
    count('hits', 2, { route: '/x' });
    timing('db.query', 4.5, { op: 'select' });

    const fn = wrap(function sum(a: number, b: number) {
      return a + b;
    });
    expect(fn(2, 3)).toBe(5);

    const obj = wrap('svc', {
      ping(x: string) {
        return `pong:${x}`;
      },
    });
    expect(obj.ping('ok')).toBe('pong:ok');

    const origFetch = globalThis.fetch;
    const mockFetch = vi.fn(async () => new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', mockFetch);
    try {
      const res = await tracedFetch('https://example.com/health');
      expect(res.status).toBe(200);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.stubGlobal('fetch', origFetch);
    }
  });

  it('wires ObserveModule.forRoot and forRootAsync with and without inject', async () => {
    const rootMod = ObserveModule.forRoot({ service: 'obs-mod-test', sample: 1 });
    const handle = rootMod[OBSERVE_MODULE_HANDLE_KEY] as ReturnType<typeof observe>;
    expect(handle).toBeDefined();
    expect(rootMod.global).toBe(true);
    await handle.shutdown();

    const asyncDirect = (await ObserveModule.forRootAsync({
      useFactory: async () => ({ service: 'obs-async-direct', sample: 1 }),
    })) as Record<PropertyKey, unknown>;
    const directHandle = asyncDirect[OBSERVE_MODULE_HANDLE_KEY] as ReturnType<typeof observe>;
    expect(directHandle).toBeDefined();
    await directHandle.shutdown();

    const token = Symbol('cfg');
    const asyncInjected = ObserveModule.forRootAsync({
      inject: [token],
      useFactory: () => ({ service: 'obs-async-inject' }),
    }) as Record<PropertyKey, unknown>;
    const asyncMeta = asyncInjected[OBSERVE_ASYNC_FACTORY_KEY] as {
      inject: unknown[];
      useFactory: () => unknown;
      createHandle: typeof observe;
    };
    expect(asyncMeta.inject).toEqual([token]);
    expect(asyncMeta.createHandle).toBe(observe);
  });

  it('routes top-level helpers through an active default observe handle', async () => {
    const origFetch = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async () => new Response('ok', { status: 200 })));
    const spans: string[] = [];
    const logs: string[] = [];
    const handle = observe({
      service: 'obs-active-test',
      sample: 1,
      sinks: [
        {
          onSpan(span) {
            spans.push(span.name);
          },
          onLog(rec) {
            logs.push(rec.body);
          },
        },
      ],
    });
    try {
      const result = trace('outer', () => {
        setContext({ tenantId: 'acme' });
        expect(logContext()).toBeUndefined();
        emitLog('WARN', 'disk-low', { pct: 90 });
        count('req.total', 1);
        timing('req.ms', 12);
        const fp = captureError(new Error('active-err'), { env: 'test' });
        expect(fp).toMatch(/^err_/);
        expect(runBackground('bg-active', () => 'bg-ok')).toBe('bg-ok');
        const singleWrapped = wrap(function innerWork(x: number) {
          return x + 1;
        });
        expect(singleWrapped(9)).toBe(10);
        const wrapped = wrap('math', {
          double(n: number) {
            return n * 2;
          },
        });
        return wrapped.double(21);
      });
      const fetched = await tracedFetch('https://example.com/active');
      expect(fetched.status).toBe(200);
      expect(result).toBe(42);
      await handle.flush();
      const snap = handle.snapshot();
      expect(snap.selfTelemetry.droppedSpans).toBe(0);
      expect(logs).toContain('disk-low');
    } finally {
      vi.stubGlobal('fetch', origFetch);
      await handle.shutdown();
    }
  });
});
