import { createApp } from '@nextrush/core';
import { createHandler } from '@nextrush/adapter-node';
import type { Context } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import morgan from 'morgan';
import responseTime from 'response-time';
import passport from 'passport';
import onHeaders from 'on-headers';
import { compat } from '../../compat';

function request(handler: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const http = require('node:http') as typeof import('node:http');
    const server = http.createServer(handler);
    server.listen(0, () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      http
        .get(`http://127.0.0.1:${port}/me`, (res) => {
          let body = '';
          res.on('data', (chunk: Buffer) => (body += chunk.toString()));
          res.on('end', () => {
            server.close();
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers as Record<string, string | string[] | undefined>,
              body,
            });
          });
        })
        .on('error', reject);
    });
    server.on('error', reject);
  });
}

describe('real package: morgan', () => {
  it('runs morgan("tiny") as compat middleware and still reaches the handler', async () => {
    const logs: string[] = [];
    const app = createApp();
    app.use(compat(morgan('tiny', { stream: { write: (m: string) => logs.push(m) } })));
    app.use((ctx: Context) => {
      ctx.json({ ok: true });
    });

    const result = await request(createHandler(app));
    expect(result.status).toBe(200);
    expect(result.body).toContain('"ok":true');
    expect(logs.length).toBe(1);
  });
});

describe('real package: response-time (Full registry cell)', () => {
  it('runs response-time() as compat middleware and emits the X-Response-Time header', async () => {
    const app = createApp();
    app.use(compat(responseTime({ digits: 3 }) as never));
    app.use((ctx: Context) => {
      ctx.json({ ok: true });
    });

    const result = await request(createHandler(app));
    expect(result.status).toBe(200);
    expect(result.body).toContain('"ok":true');
    expect(typeof result.headers['x-response-time']).toBe('string');
  });
});

describe('real package: on-headers (surface fixture)', () => {
  it('onHeaders listener fires once on res.end without stack overflow', async () => {
    const app = createApp();
    app.use(
      compat((_req, res, next) => {
        onHeaders(res as never, () => {
          (res as { setHeader: (n: string, v: string) => void }).setHeader('X-Time', '1');
        });
        (next as () => void)();
      })
    );
    app.use((ctx: Context) => ctx.json({ ok: true }));

    const result = await request(createHandler(app));
    expect(result.status).toBe(200);
    expect(result.headers['x-time']).toBe('1');
  });
});

describe('real package: passport (session-less)', () => {
  it('passport.initialize() exposes req.user as ctx.state.user downstream', async () => {
    const app = createApp();
    app.use(compat(passport.initialize()));
    app.use(
      compat((req: { user?: unknown }, _res: unknown, next: () => void) => {
        (req as { user: unknown }).user = { id: 'u1' };
        next();
      })
    );
    app.use((ctx: Context) => {
      ctx.json({ user: ctx.state.user ?? null });
    });

    const result = await request(createHandler(app));
    expect(result.status).toBe(200);
    expect(result.body).toContain('"id":"u1"');
  });
});
