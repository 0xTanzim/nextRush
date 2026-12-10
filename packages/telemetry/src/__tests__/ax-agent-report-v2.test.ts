import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { NEXTRUSH_ERROR_BRAND } from '@nextrush/types';
import { TelemetryConfigError } from '../core/errors';
import { observe } from '../core/observe';

describe('Task 4.2a: TelemetryConfigError brand & enriched AgentReportErrorGroup', () => {
  it('TelemetryConfigError carries NEXTRUSH_ERROR_BRAND', () => {
    const err = new TelemetryConfigError(
      'TELEMETRY_INVALID_CONFIG',
      'Bad sample rate',
      'Set sampleRate between 0 and 1',
    );
    expect((err as unknown as Record<symbol, unknown>)[NEXTRUSH_ERROR_BRAND]).toBe(true);
    expect(err.toJSON().schema).toBe('nextrush.error.v1');
  });

  it('agent-report.v2 enriches AgentReportErrorGroup with code, fix, docs, retryable, and replayability-tagged reproStub', async () => {
    const obs = observe({ service: 'test-svc', environment: 'development', sample: 1, endpoints: 'dev' });
    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    app.post('/orders', () => {
      throw Object.assign(new Error('connection timed out'), {
        code: 'ORDER_DB_TIMEOUT',
        fix: 'Increase DB pool timeout',
        docs: 'https://nextrush.dev/docs/errors/ORDER_DB_TIMEOUT',
        retryable: true,
      });
    });

    const res = await app.fetch(new Request('http://localhost/orders', { method: 'POST' }));
    expect(res.status).toBe(500);

    const report = obs.toAgentReport();
    expect(report.schema).toBe('nextrush.agent-report.v2');
    expect(report.errors.length).toBe(1);
    const group = report.errors[0]!;
    expect(group.code).toBe('ORDER_DB_TIMEOUT');
    expect(group.fix).toBe('Increase DB pool timeout');
    expect(group.docs).toBe('https://nextrush.dev/docs/errors/ORDER_DB_TIMEOUT');
    expect(group.retryable).toBe(true);
    expect(group.reproStub).toEqual({
      method: 'POST',
      path: '/orders',
      headerKeys: [],
      queryKeys: [],
      replayability: 'metadata-only',
    });
  });
});
