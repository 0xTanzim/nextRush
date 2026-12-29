import { ndjson, sse, stream } from '@nextrush/stream';
import { createServer, type Server } from 'node:http';
import { connect, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeContext } from '../context';

let server: Server;
let baseUrl: string;

function serve(handler: (ctx: NodeContext) => Promise<void>): Promise<void> {
  server = createServer((req, res) => {
    const ctx = new NodeContext(req, res);
    void handler(ctx).catch(() => {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end();
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, () => {
      const { port } = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
}

afterEach(() => {
  return new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('Node streaming integration', () => {
  it('streams incremental text with chunked transfer encoding', async () => {
    await serve(async (ctx) => {
      await stream(ctx, async (writer) => {
        await writer.write('chunk-1;');
        await writer.write('chunk-2;');
        await writer.write('chunk-3;');
      });
    });

    const res = await fetch(baseUrl);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await res.text()).toBe('chunk-1;chunk-2;chunk-3;');
  });

  it('streams Server-Sent Events with correct framing and headers', async () => {
    await serve(async (ctx) => {
      await sse(ctx, async (writer) => {
        await writer.write({ data: 'hello' });
        await writer.write({ data: 'world', event: 'token', id: '1' });
      });
    });

    const res = await fetch(baseUrl);
    expect(res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(await res.text()).toBe('data: hello\n\nevent: token\nid: 1\ndata: world\n\n');
  });

  it('streams NDJSON one object per line', async () => {
    await serve(async (ctx) => {
      await ndjson(ctx, async (writer) => {
        await writer.write({ n: 1 });
        await writer.write({ n: 2 });
      });
    });

    const res = await fetch(baseUrl);
    expect(res.headers.get('content-type')).toBe('application/x-ndjson; charset=utf-8');
    expect(await res.text()).toBe('{"n":1}\n{"n":2}\n');
  });

  it('consumes an async generator (LLM-SDK-shaped source)', async () => {
    async function* tokens() {
      yield 'The ';
      yield 'quick ';
      yield 'fox';
    }
    await serve(async (ctx) => {
      await sse(ctx, async (writer) => {
        await writer.consume(tokens());
      });
    });

    const res = await fetch(baseUrl);
    expect(await res.text()).toBe('data: The \n\ndata: quick \n\ndata: fox\n\n');
  });

  it('exposes ctx.signal that aborts when the client disconnects mid-stream', async () => {
    let observedAbort = false;

    await serve(async (ctx) => {
      await stream(ctx, async (writer) => {
        writer.onAbort(() => {
          observedAbort = true;
        });
        await writer.write('start;');
        for (let i = 0; i < 50 && !writer.aborted; i++) {
          await writer.write(`tick-${i};`);
          await new Promise((r) => setTimeout(r, 20));
        }
      });
    });

    const controller = new AbortController();
    const res = await fetch(baseUrl, { signal: controller.signal });
    const reader = res.body!.getReader();
    await reader.read();
    controller.abort();
    await reader.cancel().catch(() => undefined);

    await new Promise((r) => setTimeout(r, 100));
    expect(observedAbort).toBe(true);
  });

  it('does not abort ctx.signal when the stream completes normally', async () => {
    let aborted = false;
    let handlerFinished = false;

    await serve(async (ctx) => {
      ctx.signal.addEventListener('abort', () => {
        aborted = true;
      });
      await stream(ctx, async (writer) => {
        await writer.write('complete');
      });
      handlerFinished = true;
    });

    const res = await fetch(baseUrl);
    expect(await res.text()).toBe('complete');

    await new Promise((r) => setTimeout(r, 100));
    expect(handlerFinished).toBe(true);
    expect(aborted).toBe(false);
  });

  describe('backpressured disconnect (F-01)', () => {
    function openStalledClient(path = '/'): Promise<Socket> {
      const { port } = server.address() as AddressInfo;
      return new Promise((resolve, reject) => {
        const socket = connect({ port, host: '127.0.0.1' }, () => {
          socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: keep-alive\r\n\r\n`);
          resolve(socket);
        });
        socket.on('error', reject);
        socket.pause();
      });
    }

    it('settles the handler promise quickly when the client disconnects while parked on drain', async () => {
      let finallyRan = false;
      let settleMs = -1;
      const start = Date.now();

      await serve(async (ctx) => {
        try {
          await sse(ctx, async (writer) => {
            const chunk = 'x'.repeat(64 * 1024);
            for (;;) {
              await writer.write({ data: chunk });
            }
          });
        } finally {
          finallyRan = true;
          settleMs = Date.now() - start;
        }
      });

      const socket = await openStalledClient();
      await new Promise((r) => setTimeout(r, 80));
      socket.destroy();

      const deadline = Date.now() + 2000;
      const isDone = () => finallyRan;
      while (!isDone() && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 10));
      }

      expect(finallyRan).toBe(true);
      expect(settleMs).toBeGreaterThanOrEqual(0);
      expect(settleMs).toBeLessThan(1000);
    });

    it('settles sendStream() directly (Web ReadableStream branch) on client disconnect while parked on drain', async () => {
      let settled = false;
      let settleMs = -1;
      const start = Date.now();

      await serve(async (ctx) => {
        const chunk = new TextEncoder().encode('x'.repeat(64 * 1024));
        const readable = new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.enqueue(chunk);
          },
        });
        try {
          await ctx.sendStream(readable);
        } catch {
          void 0;
        } finally {
          settled = true;
          settleMs = Date.now() - start;
        }
      });

      const socket = await openStalledClient();
      await new Promise((r) => setTimeout(r, 80));
      socket.destroy();

      const deadline = Date.now() + 2000;
      const isSettled = () => settled;
      while (!isSettled() && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 10));
      }

      expect(settled).toBe(true);
      expect(settleMs).toBeLessThan(1000);
    });
  });

  it('allows outer try/catch to catch pre-first-write errors and send 502 JSON', async () => {
    await serve(async (ctx) => {
      try {
        await sse(ctx, async () => {
          throw new Error('upstream boom');
        });
      } catch {
        ctx.status = 502;
        ctx.json({ error: 'caught' });
        ctx.flushResponse();
      }
    });

    const res = await fetch(baseUrl);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'caught' });
  });

  it('does not kill an active stream that outlives options.timeout once headers are sent', async () => {
    const { createApp } = await import('@nextrush/core');
    const { createHandler } = await import('../adapter');
    const { createServer } = await import('node:http');
    const app = createApp();
    app.use(async (ctx) => {
      await sse(ctx, async (w) => {
        for (let i = 0; i < 4; i++) {
          await w.write({ data: String(i) });
          await new Promise((r) => setTimeout(r, 35));
        }
      });
    });
    const customSrv = createServer(createHandler(app, { timeout: 60 }));
    await new Promise<void>((r) => customSrv.listen(0, '127.0.0.1', r));
    try {
      const addr = customSrv.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${addr.port}/long`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('data: 0\n\ndata: 1\n\ndata: 2\n\ndata: 3\n\n');
    } finally {
      await new Promise<void>((r) => customSrv.close(() => r()));
    }
  });
});
