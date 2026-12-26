import { createApp } from '@nextrush/core';
import { connect, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { serve, type ServerInstance } from '../adapter';

let server: ServerInstance | undefined;

afterEach(async () => {
  await server?.close();
  server = undefined;
});

function statusOf(data: string): number | undefined {
  const match = /^HTTP\/1\.[01] (\d{3})/.exec(data);
  return match?.[1] ? Number(match[1]) : undefined;
}

function collectFor(socket: Socket, ms: number): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    socket.on('data', (chunk: Buffer) => chunks.push(chunk));
    setTimeout(() => resolve(Buffer.concat(chunks).toString('utf8')), ms);
  });
}

describe('Chunked-encoding trailers', () => {
  it('a trailer header sent after the final chunk is not surfaced as a request header the handler can read', async () => {
    const app = createApp();
    let sawTrailerAsHeader = false;
    app.use(async (ctx) => {
      if (ctx.get('x-trailer-secret') !== undefined) sawTrailerAsHeader = true;
      ctx.json({ ok: true });
    });
    server = await serve(app, { port: 0 });
    const port = server.port;

    const raw =
      'POST / HTTP/1.1\r\n' +
      'Host: 127.0.0.1\r\n' +
      'Transfer-Encoding: chunked\r\n' +
      'TE: trailers\r\n' +
      '\r\n' +
      '5\r\nhello\r\n' +
      '0\r\n' +
      'X-Trailer-Secret: smuggled\r\n' +
      '\r\n';

    const data = await new Promise<string>((resolve) => {
      const socket: Socket = connect({ host: '127.0.0.1', port });
      socket.on('connect', () => socket.write(raw));
      void collectFor(socket, 500).then(resolve);
    });

    expect(sawTrailerAsHeader).toBe(false);
    expect(statusOf(data)).toBe(200);
  });
});

describe('Keep-alive connection reuse', () => {
  it('a second request on a reused keep-alive socket gets its own independent context, not the first request\'s state', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      ctx.json({ path: ctx.path });
    });
    server = await serve(app, { port: 0 });
    const port = server.port;

    const data = await new Promise<string>((resolve) => {
      const socket: Socket = connect({ host: '127.0.0.1', port });
      socket.on('connect', () => {
        socket.write('GET /first HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: keep-alive\r\n\r\n');
      });
      let sentSecond = false;
      socket.on('data', () => {
        if (!sentSecond) {
          sentSecond = true;
          socket.write('GET /second HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');
        }
      });
      void collectFor(socket, 1000).then(resolve);
    });

    const responses = data.split('HTTP/1.1').filter((s) => s.length > 0);
    expect(responses.length).toBe(2);
    expect(data).toContain('"path":"/first"');
    expect(data).toContain('"path":"/second"');
  });
});

describe('Pipelined requests (response ordering)', () => {
  it('responses to two pipelined requests on one socket arrive in request order, even when the first handler is slower', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      if (ctx.path === '/slow') {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      ctx.json({ path: ctx.path });
    });
    server = await serve(app, { port: 0 });
    const port = server.port;

    const data = await new Promise<string>((resolve) => {
      const socket: Socket = connect({ host: '127.0.0.1', port });
      socket.on('connect', () => {
        socket.write(
          'GET /slow HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: keep-alive\r\n\r\n' +
            'GET /fast HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n'
        );
      });
      void collectFor(socket, 1000).then(resolve);
    });

    const firstSlowIdx = data.indexOf('"path":"/slow"');
    const firstFastIdx = data.indexOf('"path":"/fast"');
    expect(firstSlowIdx).toBeGreaterThanOrEqual(0);
    expect(firstFastIdx).toBeGreaterThanOrEqual(0);
    expect(firstSlowIdx).toBeLessThan(firstFastIdx);
  });
});
