import { describe, expect, it } from 'vitest';
import { drivers } from '../drivers';

describe.each(drivers)('conformance: BodySource.buffer(limit) [$name]', (driver) => {
  it('rejects a body over the caller limit with 413', async () => {
    const res = await driver.dispatch(
      (app) => {
        app.use(async (ctx) => {
          try {
            await ctx.bodySource.buffer(10);
            ctx.status = 200;
            ctx.send('accepted');
          } catch (err) {
            ctx.status = (err as { status?: number }).status ?? 500;
            ctx.send('rejected');
          }
        });
      },
      {
        method: 'POST',
        path: '/',
        headers: { 'content-type': 'text/plain', 'content-length': '100' },
        body: 'x'.repeat(100),
      }
    );
    expect(res.status).toBe(413);
  });

  it('rejects a chunked over-limit body (no Content-Length) with 413 — not a reset (BP-K)', async () => {
    const res = await driver.dispatch(
      (app) => {
        app.use(async (ctx) => {
          try {
            await ctx.bodySource.buffer(10);
            ctx.status = 200;
            ctx.send('accepted');
          } catch (err) {
            ctx.status = (err as { status?: number }).status ?? 500;
            ctx.send('rejected');
          }
        });
      },
      {
        method: 'POST',
        path: '/',
        headers: { 'content-type': 'text/plain' },
        body: 'x'.repeat(100),
      }
    );
    expect(res.status).toBe(413);
  });

  it('accepts a body within the caller limit', async () => {
    const res = await driver.dispatch(
      (app) => {
        app.use(async (ctx) => {
          const buf = await ctx.bodySource.buffer(1000);
          ctx.status = 200;
          ctx.send(String(buf.length));
        });
      },
      {
        method: 'POST',
        path: '/',
        headers: { 'content-type': 'text/plain' },
        body: 'hello',
      }
    );
    expect(res.status).toBe(200);
    expect(res.text()).toBe('5');
  });
});
