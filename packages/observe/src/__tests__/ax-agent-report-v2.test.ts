import { appFetch } from './_test-fetch';
import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { NEXTRUSH_ERROR_BRAND } from '@nextrush/errors/structured';
import { TelemetryConfigError } from '@nextrush/telemetry';
import { observe } from '../index';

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

    const res = await appFetch(app, new Request('http://localhost/orders', { method: 'POST' }));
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

  it('records handled 5xx errors stamped via nr.caughtError without promoting handled 4xx errors', async () => {
    const CAUGHT_ERROR_KEY = Symbol.for('nr.caughtError');
    const obs = observe({ service: 'prod-svc', environment: 'production', sample: 1, endpoints: 'dev' });
    const app = createApp({ router: createRouter(), env: 'production', telemetry: obs.telemetry });
    app.use(async (ctx, next) => {
      try {
        await next();
      } catch (err) {
        (ctx as unknown as Record<symbol, unknown>)[CAUGHT_ERROR_KEY] = err;
        const status = (err as { status?: number }).status ?? 500;
        ctx.status = status;
        ctx.json({
          schema: 'nextrush.error.v1',
          code: (err as { code?: string }).code ?? 'INTERNAL_ERROR',
          message: status >= 500 ? 'Internal Server Error' : (err as Error).message,
          status,
        });
      }
    });
    app.get('/bad-input', () => {
      throw Object.assign(new Error('bad query'), { code: 'BAD_REQUEST', status: 400 });
    });
    app.get('/crash', () => {
      throw Object.assign(new Error('secret db credentials leaked'), {
        code: 'UPSTREAM_DB_DOWN',
        status: 500,
      });
    });

    const badRes = await appFetch(app, new Request('http://localhost/bad-input'));
    expect(badRes.status).toBe(400);

    const crashRes = await appFetch(app, new Request('http://localhost/crash'));
    expect(crashRes.status).toBe(500);
    const crashBody = (await crashRes.json()) as { message: string; code: string };
    expect(crashBody.message).toBe('Internal Server Error');
    expect(crashBody.code).toBe('UPSTREAM_DB_DOWN');

    const report = obs.toAgentReport();
    expect(report.errors.length).toBe(1);
    expect(report.errors[0]?.code).toBe('UPSTREAM_DB_DOWN');
    expect(report.errors[0]?.reproStub?.method).toBe('GET');
    expect(report.errors[0]?.reproStub?.path).toBe('/crash');
  });
});
