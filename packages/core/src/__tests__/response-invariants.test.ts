import type { Context, Middleware, RouteEntry } from '@nextrush/types';
import { DISPATCH_SETTLED_SYNC, RESOLVED_PROMISE } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';

function createMethodRouter() {
  const routes: { method: string; path: string; handler: (ctx: Context) => unknown }[] = [];
  const add = (method: string, path: string, entries: RouteEntry[]): void => {
    routes.push({
      method,
      path,
      handler: entries[entries.length - 1] as unknown as (ctx: Context) => unknown,
    });
  };
  const router = {
    get(path: string, ...entries: RouteEntry[]) {
      add('GET', path, entries);
      return router;
    },
    head(path: string, ...entries: RouteEntry[]) {
      add('HEAD', path, entries);
      return router;
    },
    routes(): Middleware {
      return (ctx, _next) => {
        const exact = routes.find((route) => route.path === ctx.path && route.method === ctx.method);
        const fallback =
          ctx.method === 'HEAD'
            ? routes.find((route) => route.path === ctx.path && route.method === 'GET')
            : undefined;
        const match = exact ?? fallback;
        if (!match) {
          ctx.status = 404;
          return RESOLVED_PROMISE;
        }
        const result = match.handler(ctx);
        if (result instanceof Promise) return result as Promise<void>;
        (ctx as unknown as Record<symbol, unknown>)[DISPATCH_SETTLED_SYNC] = true;
        return RESOLVED_PROMISE;
      };
    },
  };
  return router;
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

    const getResponse = await app.fetch(req('/parity'));
    const getBody = await getResponse.text();
    const headResponse = await app.fetch(req('/parity', { method: 'HEAD' }));
    expect(headResponse.status).toBe(200);
    expect(await headResponse.text()).toBe('');
    expect(headResponse.headers.get('content-length')).toBe(
      String(new TextEncoder().encode(getBody).byteLength),
    );

    const noContent = await app.fetch(req('/no-content'));
    expect(noContent.status).toBe(204);
    expect(await noContent.text()).toBe('');

    const notModified = await app.fetch(req('/not-modified'));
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

    const response = await app.fetch(req('/crlf'));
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

    const response = await app.fetch(req('/post-commit'));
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
    const pending = Promise.resolve(app.fetch(req('/slow', { signal: controller.signal })));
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
