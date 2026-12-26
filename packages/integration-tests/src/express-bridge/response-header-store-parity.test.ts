import { createHandler } from '@nextrush/adapter-node';
import { createApp } from '@nextrush/core';
import type { Context } from '@nextrush/types';
import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { compat } from '@nextrush/express-bridge';

function sendNodeGet(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
  path: string
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.listen(0, () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      http
        .get(`http://127.0.0.1:${port}${path}`, (res) => {
          let body = '';
          res.on('data', (chunk: Buffer) => (body += chunk.toString()));
          res.on('end', () => {
            server.close();
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body });
          });
        })
        .on('error', reject);
    });
    server.on('error', reject);
  });
}

describe('express-bridge response header store parity (NR-RT-015)', () => {
  it('removeHeader suppresses recorded headers and getHeader reads recorded headers on Node', async () => {
    const app = createApp();
    let readAfterSet: unknown;
    let readAfterRemove: unknown;

    app.use(
      compat((_req, res, next) => {
        const nodeRes = res as {
          setHeader(name: string, value: string): void;
          getHeader(name: string): unknown;
          removeHeader(name: string): void;
        };
        nodeRes.setHeader('X-Secret', 'leaked');
        readAfterSet = nodeRes.getHeader('x-secret');
        nodeRes.removeHeader('X-Secret');
        readAfterRemove = nodeRes.getHeader('x-secret');
        next();
      })
    );
    app.use((ctx: Context) => {
      ctx.json({ ok: true });
    });

    const handler = createHandler(app);
    const res = await sendNodeGet(handler, '/');

    expect(res.status).toBe(200);
    expect(readAfterSet).toBe('leaked');
    expect(readAfterRemove).toBeUndefined();
    expect(res.headers['x-secret']).toBeUndefined();
  });

  it('removeHeader suppresses Content-Type and custom headers and preserves other headers on Node', async () => {
    const app = createApp();
    let readKeep: unknown;
    let readRemoved: unknown;

    app.use(
      compat((_req, res, next) => {
        const nodeRes = res as {
          setHeader(name: string, value: string): void;
          getHeader(name: string): unknown;
          removeHeader(name: string): void;
        };
        nodeRes.setHeader('X-Keep', 'yes');
        nodeRes.setHeader('X-Secret', 'leaked');
        nodeRes.removeHeader('X-Secret');
        readKeep = nodeRes.getHeader('x-keep');
        readRemoved = nodeRes.getHeader('x-secret');
        next();
      })
    );
    app.use((ctx: Context) => {
      ctx.json({ ok: true });
    });

    const handler = createHandler(app);
    const res = await sendNodeGet(handler, '/');
    expect(res.status).toBe(200);
    expect(readKeep).toBe('yes');
    expect(readRemoved).toBeUndefined();
    expect(res.headers['x-keep']).toBe('yes');
    expect(res.headers['x-secret']).toBeUndefined();
  });
});
