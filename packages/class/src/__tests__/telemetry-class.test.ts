import { createApp } from '../../../core/src/index.js';
import { createRouter } from '../../../router/src/index.js';
import { createTelemetry, type SpanExportRecord } from '../../../telemetry/src/index.js';
import { describe, expect, it } from 'vitest';
import { Controller, Get, UseGuard, UseInterceptor } from '../decorators.js';
import { registerControllers } from '../module-bootstrap.js';
import { Metric, Span } from '../telemetry-decorators.js';

describe('Phase 2: @nextrush/class Telemetry Decorators & 11-Stage Tracing', () => {
  it('supports @Span + @Metric without collision and recompiles routes when telemetry is attached before ready()', async () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'class-test',
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });

    @Controller('/orders')
    class OrdersController {
      @Get('/:id')
      @Span('orders.getById')
      @Metric('orders_get_duration')
      @UseGuard(() => true)
      @UseInterceptor(async (_ctx, next) => next())
      getOne(): { ok: boolean } {
        return { ok: true };
      }
    }

    const app = createApp({ router: createRouter() });
    registerControllers(app, [OrdersController]);
    app.use(tel.middleware());
    await app.ready();

    const res = await app.fetch(new Request('http://localhost/orders/42'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    const names = spans.map((s) => s.name);
    expect(names.some((n) => n.startsWith('class.guard:'))).toBe(true);
    expect(names.some((n) => n.startsWith('class.interceptor.before:'))).toBe(true);
    expect(names.some((n) => n === 'handler:orders.getById')).toBe(true);
    expect(names.some((n) => n === 'handler:metric:orders_get_duration')).toBe(true);
    expect(names.some((n) => n.startsWith('class.interceptor.after:'))).toBe(true);
    await app.close();
  });
});
