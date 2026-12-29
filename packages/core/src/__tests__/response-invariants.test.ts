import { appFetch } from './_shared/test-fetch';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

function createMethodRouter() {
  return createCompilableTestRouter();
}

function req(urlOrPath: string, init?: RequestInit): Request {
  const url = urlOrPath.startsWith('http') ? urlOrPath : `http://localhost${urlOrPath}`;
  return new Request(url, init);
}

describe('core response invariants', () => {
  it('suppresses HEAD/204/304 bodies and preserves HEAD Content-Length parity', async () => {
    const app = createApp({ router: createMethodRouter() as never });
    app.get('/parity', (ctx) => {
      ctx.json({ hello: 'world' });
    });
    app.get('/no-content', (ctx) => {
      ctx.status = 204;
      ctx.json({ ignored: true });
    });
    app.get('/not-modified', (ctx) => {
      ctx.status = 304;
      ctx.send('ignored');
    });

    const getResponse = await appFetch(app, req('/parity'));
    const getBody = await getResponse.text();
    const headResponse = await appFetch(app, req('/parity', { method: 'HEAD' }));
    expect(headResponse.status).toBe(200);
    expect(await headResponse.text()).toBe('');
    expect(headResponse.headers.get('content-length')).toBe(
      String(new TextEncoder().encode(getBody).byteLength),
    );

    const noContent = await appFetch(app, req('/no-content'));
    expect(noContent.status).toBe(204);
    expect(await noContent.text()).toBe('');

    const notModified = await appFetch(app, req('/not-modified'));
    expect(notModified.status).toBe(304);
    expect(await notModified.text()).toBe('');

    await app.close();
  });

  it('rejects CRLF header injection before the response commits', async () => {
    const app = createApp({ router: createMethodRouter() as never });
    app.get('/crlf', (ctx) => {
      try {
        ctx.set('X-Test', 'value\r\nInjected: 1');
        ctx.json({ escaped: true });
      } catch (err) {
        ctx.status = 400;
        ctx.json({ code: (err as { code?: string }).code });
      }
    });

    const response = await appFetch(app, req('/crlf'));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ code: 'HEADER_VALIDATION_ERROR' });
    await app.close();
  });

  it('contains a throw after the response is committed without a double send', async () => {
    const app = createApp({ router: createMethodRouter() as never });
    app.get('/post-commit', (ctx) => {
      ctx.json({ ok: true });
      throw new Error('after commit');
    });

    const response = await appFetch(app, req('/post-commit'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    await app.close();
  });

  it('settles an aborted in-flight request and closes cleanly', async () => {
    const app = createApp({ router: createMethodRouter() as never });
    app.get('/slow', async (ctx) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (!ctx.signal.aborted) ctx.json({ done: true });
    });

    const controller = new AbortController();
    const pending = Promise.resolve(appFetch(app, req('/slow', { signal: controller.signal })));
    controller.abort();

    const settled = await Promise.race([
      pending.then(
        () => 'response',
        () => 'rejected',
      ),
      new Promise<string>((resolve) => {
        setTimeout(() => {
          resolve('timeout');
        }, 500);
      }),
    ]);
    expect(settled).not.toBe('timeout');
    await expect(app.close()).resolves.toEqual([]);
  });
});
