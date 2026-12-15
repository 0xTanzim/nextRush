import { afterEach, describe, expect, it } from 'vitest';
import {
  enrichAmbientDenoSpan,
  isDenoNativeOtelEnabled,
  loadOtelApi,
  resetOtelApiCacheForTests,
  resolveDenoOtelMode,
  withOtelApiContext,
  type OtelApiLike,
  type OtelSpanLike,
} from '../index';

afterEach(() => {
  resetOtelApiCacheForTests();
});

function fakeApi(span: OtelSpanLike | undefined): OtelApiLike {
  return {
    context: {
      active: () => ({ active: true }) as Record<symbol, unknown>,
      with: <T>(_ctx: Record<symbol, unknown>, fn: () => T): T => fn(),
    },
    trace: {
      getActiveSpan: () => span,
      setSpanContext: (ctx) => ctx,
    },
  };
}

describe('otel api bridge', () => {
  it('loads the optional peer dependency or caches a null result', async () => {
    const first = await loadOtelApi();
    expect(first === null || typeof first === 'object').toBe(true);
    const second = await loadOtelApi();
    expect(second).toBe(first);
  });

  it('passes through when the api or context is unavailable', () => {
    let calls = 0;
    const run = (): string => {
      calls += 1;
      return 'value';
    };
    expect(withOtelApiContext(null, undefined, run)).toBe('value');
    expect(withOtelApiContext(fakeApi(undefined), undefined, run)).toBe('value');
    const noSetter: OtelApiLike = {
      context: { active: () => ({}), with: (_c, fn) => fn() },
      trace: {},
    };
    expect(withOtelApiContext(noSetter, { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), traceFlags: 1, sampled: true }, run)).toBe('value');
    expect(calls).toBe(3);
  });

  it('runs inside an otel context bound to the trace context', () => {
    let bound: unknown;
    const api: OtelApiLike = {
      context: {
        active: () => ({ active: true }) as Record<symbol, unknown>,
        with: <T>(_ctx: Record<symbol, unknown>, fn: () => T): T => fn(),
      },
      trace: {
        getActiveSpan: () => undefined,
        setSpanContext: (ctx, spanContext) => {
          bound = spanContext;
          return ctx;
        },
      },
    };
    const result = withOtelApiContext(
      api,
      { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), traceFlags: 1, sampled: false },
      () => 'inside',
    );
    expect(result).toBe('inside');
    expect(bound).toEqual({
      traceId: 'a'.repeat(32),
      spanId: 'b'.repeat(16),
      traceFlags: 0,
      isRemote: false,
    });
  });
});

describe('deno otel interop', () => {
  it('detects native otel from env values and capability flags', () => {
    expect(isDenoNativeOtelEnabled({ env: { OTEL_DENO: 'true' } })).toBe(true);
    expect(isDenoNativeOtelEnabled({ env: { OTEL_DENO: '1' } })).toBe(true);
    expect(isDenoNativeOtelEnabled({ env: { OTEL_DENO: 'no' } })).toBe(false);
    expect(isDenoNativeOtelEnabled({ env: { OTEL_DENO: 'true' }, nativeOtelEnvCapable: false })).toBe(false);
    expect(
      isDenoNativeOtelEnabled({
        env: { OTEL_DENO: 'true' },
        capabilities: { nativeOtelEnv: false },
      }),
    ).toBe(false);
  });

  it('reads env through a Deno-style getter and tolerates a throwing getter', () => {
    expect(
      isDenoNativeOtelEnabled({
        env: {
          get: (key: string) => (key === 'OTEL_DENO' ? '1' : undefined),
        },
      }),
    ).toBe(true);
    expect(
      isDenoNativeOtelEnabled({
        env: {
          get: () => {
            throw new Error('env unavailable');
          },
        },
      }),
    ).toBe(false);

    const g = globalThis as { Deno?: { env: { get(key: string): string | undefined } } };
    try {
      g.Deno = { env: { get: (key: string) => (key === 'OTEL_DENO' ? 'true' : undefined) } };
      expect(isDenoNativeOtelEnabled()).toBe(true);
      g.Deno = {
        env: {
          get: () => {
            throw new Error('deno env unavailable');
          },
        },
      };
      expect(isDenoNativeOtelEnabled()).toBe(false);
    } finally {
      delete g.Deno;
    }
  });

  it('resolves the requested mode against detection', () => {
    expect(resolveDenoOtelMode('off', { env: { OTEL_DENO: 'true' } })).toBe('off');
    expect(resolveDenoOtelMode('enrich', { env: { OTEL_DENO: 'false' } })).toBe('off');
    expect(resolveDenoOtelMode('duplicate', { env: { OTEL_DENO: 'true' } })).toBe('duplicate');
  });

  it('enriches the active span with attributes when available', () => {
    const added: Record<string, unknown>[] = [];
    const span: OtelSpanLike = {
      setAttributes: (attrs) => {
        added.push({ ...attrs });
      },
    };
    const attrs = { 'http.route': '/x', 'retry.count': 2 };
    expect(enrichAmbientDenoSpan(attrs, fakeApi(span), 'enrich', { env: { OTEL_DENO: 'true' } })).toEqual({
      enriched: true,
      suppressDuplicateRootSpan: true,
    });
    expect(added).toHaveLength(1);

    expect(enrichAmbientDenoSpan(attrs, fakeApi(span), 'duplicate', { env: { OTEL_DENO: 'true' } })).toEqual({
      enriched: true,
      suppressDuplicateRootSpan: false,
    });

    const setCalls: string[] = [];
    const perKey: OtelSpanLike = {
      setAttribute: (key) => {
        setCalls.push(key);
      },
    };
    enrichAmbientDenoSpan(attrs, fakeApi(perKey), 'enrich', { env: { OTEL_DENO: 'true' } });
    expect(setCalls).toEqual(['http.route', 'retry.count']);
  });

  it('does nothing when the mode is off, the api is missing or no span is active', () => {
    const off = { env: { OTEL_DENO: 'true' } };
    expect(enrichAmbientDenoSpan({}, null, 'enrich', off)).toEqual({
      enriched: false,
      suppressDuplicateRootSpan: false,
    });
    expect(enrichAmbientDenoSpan({}, fakeApi(undefined), 'enrich', off)).toEqual({
      enriched: false,
      suppressDuplicateRootSpan: false,
    });
    expect(enrichAmbientDenoSpan({}, fakeApi({}), 'off', off)).toEqual({
      enriched: false,
      suppressDuplicateRootSpan: false,
    });
  });
});
