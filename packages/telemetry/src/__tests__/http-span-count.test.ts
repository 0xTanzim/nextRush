import { describe, expect, it } from 'vitest';
import { createTelemetry } from '../core/telemetry';
import type { SpanExportRecord, TelemetrySink } from '../core/types';

async function runWithChildSpans(
  spans: readonly { readonly name: string; readonly kind: 'CLIENT' | 'INTERNAL' }[]
): Promise<{ readonly httpSpanCount: unknown; readonly dbSpanCount: unknown }> {
  const exported: SpanExportRecord[] = [];
  const sink: TelemetrySink = {
    onSpan(span) {
      exported.push(span);
    },
  };

  const telemetry = createTelemetry({
    serviceName: 'test-svc',
    sampling: { ratio: 1 },
    sinks: [sink],
  });

  const ctx = {
    method: 'GET',
    path: '/orders',
    status: 200,
    headers: { get: () => null },
    get: () => undefined,
    set: () => {},
  } as never;

  const token = telemetry.observer.onRequestStart(ctx, 1_000_000);
  await telemetry.observer.runInContext?.(token, async () => {
    for (const s of spans) {
      await telemetry.withSpan(s.name, () => 'ok', { kind: s.kind });
    }
  });
  telemetry.observer.onRequestEnd(token, 200, 0, 0, false);

  const root = exported.find((s) => s.kind === 'SERVER');
  return {
    httpSpanCount: root?.attributes?.['nextrush.diag.http_span_count'],
    dbSpanCount: root?.attributes?.['nextrush.diag.db_span_count'],
  };
}

describe('telemetry httpSpanCount classification', () => {
  it('does not count db or redis CLIENT spans as HTTP spans', async () => {
    const res = await runWithChildSpans([
      { name: 'db.query SELECT 1', kind: 'CLIENT' },
      { name: 'redis.get session:1', kind: 'CLIENT' },
    ]);
    expect(res.dbSpanCount).toBe(1);
    expect(res.httpSpanCount).toBe(0);
  });

  it('counts PATCH, HEAD, and OPTIONS spans as HTTP spans', async () => {
    const res = await runWithChildSpans([
      { name: 'PATCH https://api.example.com/items/1', kind: 'INTERNAL' },
      { name: 'HEAD https://api.example.com/health', kind: 'INTERNAL' },
      { name: 'OPTIONS https://api.example.com/items', kind: 'INTERNAL' },
    ]);
    expect(res.httpSpanCount).toBe(3);
  });
});
