import { appFetch } from '../_test-fetch';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { createTelemetry, type SpanExportRecord } from '@nextrush/telemetry';
import { describe, expect, it } from 'vitest';
import { Controller, Get, Module, registerModule } from '@nextrush/class';

@Controller('/late')
class LateController {
  @Get('/ping')
  ping() {
    return { pong: true };
  }
}

@Module({ controllers: [LateController] })
class LateModule {}

describe('M2 Adversarial: Class/DI Telemetry Late Rebind Parity', () => {
  it('propagates CLASS_OBSERVED_KEY on late-rebound routes so handler span is not duplicated', async () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'm2-class',
      sampling: { ratio: 1.0 },
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const app = createApp({ router: createRouter() });
    registerModule(app, LateModule);
    app.use(tel.middleware());
    await app.ready();

    const res = await appFetch(app, new Request('http://127.0.0.1/late/ping'));
    expect(res.status).toBe(200);
    await app.close();

    const handlerSpans = spans.filter((s) => s.name.includes('LateController.ping') || s.name.startsWith('handler:'));
    expect(handlerSpans.length).toBe(1);
  });
});
