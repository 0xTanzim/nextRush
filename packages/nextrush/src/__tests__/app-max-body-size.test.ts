import { bodyParser } from '@nextrush/body-parser';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { request as httpRequest } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { serve, type ServerInstance } from '../index';

let activeServer: ServerInstance | undefined;

afterEach(async () => {
  await activeServer?.close();
  activeServer = undefined;
});

function postJson(port: number, body: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: '/',
        headers: {
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(body)),
        },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      }
    );
    req.on('error', reject);
    req.end(body);
  });
}

function appWithParser(appCeiling: number) {
  const app = createApp({ router: createRouter(), maxBodySize: appCeiling });
  app.use(bodyParser({ limit: 2 * 1024 * 1024 }));
  app.post('/', (ctx) => {
    ctx.json({ ok: true });
  });
  return app;
}

describe('app.maxBodySize is the ceiling for bodyParser() routes', () => {
  it('rejects a parser body above the app ceiling even when the parser limit is raised', async () => {
    activeServer = await serve(appWithParser(64), { port: 0 });

    const status = await postJson(activeServer.port, JSON.stringify({ data: 'x'.repeat(4096) }));

    expect(status).toBe(413);
  });

  it('permits a body inside both the app ceiling and the parser limit', async () => {
    activeServer = await serve(appWithParser(64 * 1024), { port: 0 });

    const status = await postJson(activeServer.port, JSON.stringify({ data: 'x'.repeat(512) }));

    expect(status).toBe(200);
  });

  it('still rejects with 413 when an earlier middleware materializes ctx.bodySource before bodyParser()', async () => {
    const app = createApp({ router: createRouter(), maxBodySize: 64 });
    app.use(async (ctx, next) => {
      expect(ctx.bodySource).toBeDefined();
      await next();
    });
    app.use(bodyParser({ limit: 2 * 1024 * 1024 }));
    app.post('/', (ctx) => {
      ctx.json({ ok: true });
    });
    activeServer = await serve(app, { port: 0 });

    const status = await postJson(activeServer.port, JSON.stringify({ data: 'x'.repeat(4096) }));

    expect(status).toBe(413);
  });
});
