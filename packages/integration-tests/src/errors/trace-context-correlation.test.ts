import { appFetch } from '../_test-fetch';
import { createApp } from '@nextrush/core';
import { errorHandler, readActiveTraceId } from '@nextrush/errors';
import { createRouter } from '@nextrush/router';
import { createTelemetry } from '@nextrush/telemetry';
import { TELEMETRY_CARRIER_KEY } from '@nextrush/stage-meta';
import { describe, expect, it } from 'vitest';

const UNTRACEABLE = '00000000000000000000000000000000';
const W3C_TRACE = /^[0-9a-f]{32}$/;

describe('live createTelemetry() error-envelope trace correlation', () => {
  it('populates error-envelope traceId from the active W3C trace on sampled requests', async () => {
    const spans: { traceId: string }[] = [];
    const tel = createTelemetry({
      serviceName: 'errors-trace-correlation',
      sampling: { ratio: 1 },
      sinks: [{ onSpan: (s: { traceId: string }) => spans.push(s) }],
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.use(errorHandler({ isProduction: false, logger: () => {} }));
    app.get('/boom', () => {
      throw new Error('sampled-boom');
    });
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/boom'));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { traceId?: string };
    expect(body.traceId).toMatch(W3C_TRACE);
    expect(body.traceId).not.toBe(UNTRACEABLE);
    expect(spans[0]?.traceId).toMatch(W3C_TRACE);
    expect(body.traceId).toBe(spans[0]?.traceId);
    await app.close();
  });

  it('never emits the all-zero untraceable sentinel on unsampled requests', async () => {
    const tel = createTelemetry({
      serviceName: 'errors-unsampled-trace',
      sampling: { ratio: 0 },
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.use(errorHandler({ isProduction: false, logger: () => {} }));
    app.get('/boom', () => {
      throw new Error('unsampled-boom');
    });
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/boom'));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { traceId?: string };
    expect(body.traceId).not.toBe(UNTRACEABLE);
    if (body.traceId !== undefined) {
      expect(body.traceId).toMatch(W3C_TRACE);
    }
    await app.close();
  });

  it('reads carrier.token.traceCtx.traceId and skips the all-zero sentinel', () => {
    const sampled = {
      [TELEMETRY_CARRIER_KEY]: {
        token: { traceCtx: { traceId: '4bf92f3577b34da6a3ce929d0e0e4736', sampled: true } },
      },
    };
    expect(readActiveTraceId(sampled)).toBe('4bf92f3577b34da6a3ce929d0e0e4736');

    const sentinel = {
      [TELEMETRY_CARRIER_KEY]: {
        token: { traceCtx: { traceId: UNTRACEABLE, sampled: false } },
      },
    };
    expect(readActiveTraceId(sentinel)).toBeUndefined();
  });

  it('materializes lazy active trace contexts before reading the trace id', () => {
    const traceCtx = {
      traceId: undefined,
      materialize: () => ({ traceId: '4bf92f3577b34da6a3ce929d0e0e4736' }),
    };
    const ctx = { [TELEMETRY_CARRIER_KEY]: { token: { traceCtx } } };

    expect(readActiveTraceId(ctx)).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
  });
});
