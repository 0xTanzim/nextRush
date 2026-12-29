import { appFetch } from './_shared/test-fetch';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

function jsonApp(maxBodySize?: number) {
  return createApp({ router: createCompilableTestRouter() as never, maxBodySize });
}

function post(app: ReturnType<typeof jsonApp>, body: string): Promise<Response> {
  return Promise.resolve(
    appFetch(app, 
      new Request('http://localhost/', {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'content-length': String(body.length) },
        body,
      })
    )
  );
}

describe('createApp({ maxBodySize }) bounds every body read', () => {
  it('rejects a body above a low ceiling through app.fetch', async () => {
    const app = jsonApp(32);
    app.post('/', async (ctx) => {
      await ctx.bodySource.text();
      ctx.json({ ok: true });
    });

    const res = await post(app, 'x'.repeat(1024));

    expect(res.status).toBe(413);
  });

  it('permits a body inside a raised ceiling through app.fetch', async () => {
    const app = jsonApp(4096);
    app.post('/', async (ctx) => {
      await ctx.bodySource.text();
      ctx.json({ ok: true });
    });

    const res = await post(app, 'x'.repeat(2048));

    expect(res.status).toBe(200);
  });

  it('keeps the 1 MiB reader default when the option is omitted', async () => {
    const app = jsonApp();
    app.post('/', async (ctx) => {
      await ctx.bodySource.text();
      ctx.json({ ok: true });
    });

    const res = await post(app, 'x'.repeat((1024 * 1024) + 1));

    expect(res.status).toBe(413);
  });

  it('rejects a non-positive or non-integer ceiling at construction', () => {
    expect(() => jsonApp(0)).toThrow(/maxBodySize/);
    expect(() => jsonApp(-1)).toThrow(/maxBodySize/);
    expect(() => jsonApp(1.5)).toThrow(/maxBodySize/);
  });
});
