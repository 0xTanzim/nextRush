import { sse } from '@nextrush/stream';
import { createApp } from '@nextrush/core';
import { registerCompiler } from '@nextrush/core/compiler';
import { createRouter } from '@nextrush/router';

registerCompiler();
import { IncomingMessage, request as httpRequest, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHandler, serve, type ServerInstance } from '../adapter';
import type { NodeContext } from '../context';

let instance: ServerInstance | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  await instance?.close();
  instance = undefined;
});

describe('Node post-commit timeout enforcement', () => {
  it('aborts ctx.signal, terminates a stalled flushed-headers response, and settles telemetry exactly once', async () => {
    const telemetryEnds: { status: number; error: unknown }[] = [];
    let aborted = false;
    let releaseHandler!: () => void;
    const handlerGate = new Promise<void>((resolve) => {
      releaseHandler = resolve;
    });

    const app = createApp({ router: createRouter() });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true } }),
      onRequestEnd: (_tok, status, _bytesIn, _bytesOut, _isErr, error) => {
        telemetryEnds.push({ status, error });
      },
    });
    app.get('/stalled-flush', async (ctx) => {
      const nctx = ctx as NodeContext;
      nctx.signal.addEventListener('abort', () => {
        aborted = true;
      });
      nctx.raw.res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      nctx.raw.res.flushHeaders();
      await handlerGate;
    });

    instance = await serve(app, { port: 0, timeout: 50 });

    const outcome = await Promise.race([
      new Promise<'closed' | 'error'>((resolve) => {
        const req = httpRequest(
          { host: '127.0.0.1', port: instance!.port, path: '/stalled-flush', method: 'GET' },
          (res) => {
            res.on('data', () => undefined);
            res.on('end', () => resolve('closed'));
            res.on('close', () => resolve('closed'));
            res.on('error', () => resolve('error'));
          }
        );
        req.on('error', () => resolve('error'));
        req.end();
      }),
      new Promise<'hung'>((resolve) => setTimeout(() => resolve('hung'), 1000)),
    ]);

    expect(outcome).not.toBe('hung');
    expect(aborted).toBe(true);
    expect(telemetryEnds).toHaveLength(1);
    expect(telemetryEnds[0]!.status).toBe(200);
    expect(telemetryEnds[0]!.error).toBeInstanceOf(Error);

    releaseHandler();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(telemetryEnds).toHaveLength(1);
  });

  it('aborts active sse(ctx, ) stream on post-commit timeout and settles telemetry exactly once', async () => {
    const telemetryEnds: { status: number; bytesOut: number; aborted: boolean; error: unknown }[] = [];
    let signalAborted = false;
    let writerAborted = false;

    const app = createApp({ router: createRouter() });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: false } }),
      onRequestEnd: (_tok, status, _bytesIn, bytesOut, aborted, error) => {
        telemetryEnds.push({ status, bytesOut, aborted, error });
      },
    });
    app.get('/stalled-sse', async (ctx) => {
      ctx.signal.addEventListener('abort', () => {
        signalAborted = true;
      });
      await sse(ctx, async (writer) => {
        writer.onAbort(() => {
          writerAborted = true;
        });
        await writer.write({ data: 'first' });
        await new Promise<void>(() => undefined);
      });
    });

    instance = await serve(app, { port: 0, timeout: 50 });

    const outcome = await Promise.race([
      new Promise<string>((resolve) => {
        const req = httpRequest(
          { host: '127.0.0.1', port: instance!.port, path: '/stalled-sse', method: 'GET' },
          (res) => {
            res.on('data', () => undefined);
            res.on('end', () => resolve('ended'));
            res.on('close', () => resolve('closed'));
            res.on('error', () => resolve('error'));
          }
        );
        req.on('error', () => resolve('error'));
        req.end();
      }),
      new Promise<'hung'>((resolve) => setTimeout(() => resolve('hung'), 1000)),
    ]);

    expect(outcome).not.toBe('hung');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(signalAborted).toBe(true);
    expect(writerAborted).toBe(true);
    expect(telemetryEnds).toHaveLength(1);
    // StreamController owns telemetry for active SSE streams and settles aborts as 499.
    expect(telemetryEnds[0]!.status).toBe(499);
    expect(telemetryEnds[0]!.aborted).toBe(true);
    expect(telemetryEnds[0]!.bytesOut).toBeGreaterThan(0);
  });

  it('closes HTTP/2 stream cleanly on post-commit timeout without double-settling telemetry', async () => {
    const telemetryEnds: { status: number; error: unknown }[] = [];
    const app = createApp({ router: createRouter() });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true } }),
      onRequestEnd: (_tok, status, _bytesIn, _bytesOut, _isErr, error) => {
        telemetryEnds.push({ status, error });
      },
    });
    app.get('/h2-stalled', async (ctx) => {
      await new Promise<void>(() => undefined);
      ctx.json({ never: true });
    });
    await app.ready();

    const handler = createHandler(app, { timeout: 30 });
    const socket = new Socket();
    const req = new IncomingMessage(socket);
    req.method = 'GET';
    req.url = '/h2-stalled';
    (req as unknown as { httpVersionMajor: number }).httpVersionMajor = 2;
    const res = new ServerResponse(req);
    Object.defineProperty(res, 'headersSent', { value: true, configurable: true });
    res.statusCode = 200;
    const streamClose = vi.fn();
    (res as unknown as { stream: unknown }).stream = {
      closed: false,
      destroyed: false,
      close: streamClose,
    };

    try {
      handler(req, res);
      await new Promise((resolve) => setTimeout(resolve, 70));
      expect(streamClose).toHaveBeenCalledTimes(1);
      expect(telemetryEnds).toHaveLength(1);
      expect(telemetryEnds[0]!.status).toBe(200);
      expect(telemetryEnds[0]!.error).toBeInstanceOf(Error);
    } finally {
      handler.dispose();
    }
  });

  it('keeps an active ctx.send(NodeReadable) stream alive past timeoutMs while chunks keep flowing', async () => {
    const app = createApp({ router: createRouter() });
    app.get('/active-node-stream', async (ctx) => {
      let emitted = 0;
      const stream = new Readable({
        read() {
          if (emitted >= 12) {
            this.push(null);
            return;
          }
          const idx = emitted++;
          setTimeout(() => {
            this.push(`chunk-${idx}\n`);
          }, 25);
        },
      });
      ctx.send(stream);
      await new Promise<void>((resolve) => {
        stream.once('end', resolve);
        stream.once('close', resolve);
      });
    });
    await app.ready();

    instance = await serve(app, { port: 0, host: '127.0.0.1', timeout: 60 });
    const res = await fetch(`http://127.0.0.1:${instance.port}/active-node-stream`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toBe(
      Array.from({ length: 12 }, (_, i) => `chunk-${i}\n`).join('')
    );
  });
});
