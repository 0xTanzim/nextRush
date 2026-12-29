import { appFetch } from './_test-fetch';
import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { createNoopTracer, observe, ObserveModule, trace } from '../index';

describe('@nextrush/observe entrypoint', () => {
  it('exports observe, trace, ObserveModule, and createNoopTracer and records spans end-to-end', async () => {
    const spanNames: string[] = [];
    const obs = observe({
      service: 'nextrush-observe-entry',
      sample: 1,
      endpoints: false,
      childStageSpans: 'all',
      sinks: [{ onSpan: (s) => spanNames.push(s.name) }],
    });

    const app = createApp({ router: createRouter(), telemetry: obs.telemetry });
    app.get('/hello', (ctx) => {
      ctx.json(trace('inner.work', () => ({ ok: true })));
    });
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/hello'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await app.close();

    expect(spanNames).toContain('/hello');
    expect(spanNames).toContain('handler:/hello');
    expect(spanNames).toContain('inner.work');
    expect(ObserveModule.forRoot).toBeTypeOf('function');
    expect(createNoopTracer().logContext()).toBeUndefined();
  });
});
