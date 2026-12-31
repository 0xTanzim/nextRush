import { NextRushError } from '@nextrush/errors';
import { describe, expect, it } from 'vitest';
import { createTelemetry, getTelemetryInternal } from '../core/telemetry';

describe('telemetry toOperatorErrorRecord wiring', () => {
  it('attaches canonical operator record attributes on captured errors without breaking err_ fingerprint', () => {
    const tel = createTelemetry({ serviceName: 'op-test', environment: 'production' });
    const internal = getTelemetryInternal(tel);
    expect(internal).toBeDefined();
    const err = new NextRushError('Database down', {
      code: 'DB_CONN_LOST',
      status: 503,
      fix: 'Check Postgres pool connectivity.',
      docs: 'https://nextrush.dev/errors/DB_CONN_LOST',
      retryable: true,
    });
    const fp = internal!.captureError(err);
    expect(fp).toMatch(/^err_[0-9a-f]{8}$/);
    const traces = internal!.getRecentTraces(5);
    const errorSpan = traces.flatMap((t) => t.spans).find((s) => s.error);
    expect(errorSpan).toBeDefined();
    expect(errorSpan?.attributes?.['nextrush.error.code']).toBe('DB_CONN_LOST');
    expect(errorSpan?.attributes?.['nextrush.error.fix']).toBe('Check Postgres pool connectivity.');
    expect(errorSpan?.attributes?.['nextrush.error.docs']).toBe('https://nextrush.dev/errors/DB_CONN_LOST');
    expect(errorSpan?.attributes?.['nextrush.error.retryable']).toBe(true);
    expect(errorSpan?.attributes?.['nextrush.error.operator_fingerprint']).toMatch(/^[0-9a-f]{8}$/);
  });
});
