import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import {
  createLambdaStreamingHandler,
  type AwsLambdaStreaming,
  type LambdaResponseStream,
  type LambdaStreamMetadata,
} from '../index';
import type { ApiGatewayV2Event } from '../index';

const globalRef = globalThis as unknown as { awslambda?: AwsLambdaStreaming };

afterEach(() => {
  delete globalRef.awslambda;
});

function v2(path: string): ApiGatewayV2Event {
  return { version: '2.0', rawPath: path, requestContext: { http: { method: 'GET' } } };
}

describe('createLambdaStreamingHandler (5a.1 true streaming)', () => {
  it('streams chunks incrementally and sets metadata via HttpResponseStream', async () => {
    const chunks: string[] = [];
    let meta: LambdaStreamMetadata | undefined;
    let streamifyUsed = false;
    let ended = false;

    const responseStream: LambdaResponseStream = {
      write: (c) => { chunks.push(typeof c === 'string' ? c : new TextDecoder().decode(c)); return true; },
      end: () => { ended = true; },
    };

    globalRef.awslambda = {
      streamifyResponse: <H>(h: H): H => { streamifyUsed = true; return h; },
      HttpResponseStream: {
        from: (stream: LambdaResponseStream, metadata: LambdaStreamMetadata) => {
          meta = metadata;
          return stream;
        },
      },
    };

    const app = createApp();
    app.use(async (ctx) => {
      ctx.set('content-type', 'text/plain');
      const enc = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(enc.encode('alpha'));
          controller.enqueue(enc.encode('beta'));
          controller.close();
        },
      });
      await ctx.sendStream(stream);
    });

    const handler = createLambdaStreamingHandler(app);
    await handler(v2('/stream'), responseStream);

    expect(streamifyUsed).toBe(true);
    expect(meta?.statusCode).toBe(200);
    expect(meta?.headers?.['content-type']).toContain('text/plain');
    expect(chunks).toEqual(['alpha', 'beta']);
    expect(ended).toBe(true);
  });

  it('passes platform sourceIp through to ctx.ip and resists spoofed proxy headers', async () => {
    const chunks: string[] = [];
    const responseStream: LambdaResponseStream = {
      write: (c) => { chunks.push(typeof c === 'string' ? c : new TextDecoder().decode(c)); return true; },
      end: () => {},
    };

    const app = createApp({ proxy: false });
    app.use((ctx) => {
      ctx.json({ ip: ctx.ip });
    });

    const handler = createLambdaStreamingHandler(app);
    await handler(
      {
        version: '2.0',
        rawPath: '/ip',
        headers: {
          'x-forwarded-for': '203.0.113.9',
          'cf-connecting-ip': '203.0.113.9',
        },
        requestContext: { http: { method: 'GET', sourceIp: '198.51.100.42' } },
      },
      responseStream
    );

    expect(JSON.parse(chunks.join(''))).toEqual({ ip: '198.51.100.42' });
  });

  it('works without the awslambda global (local/dev): writes straight to the stream', async () => {
    const chunks: string[] = [];
    const responseStream: LambdaResponseStream = {
      write: (c) => { chunks.push(typeof c === 'string' ? c : new TextDecoder().decode(c)); return true; },
      end: () => undefined,
    };

    const app = createApp();
    app.use(async (ctx) => {
      const enc = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(enc.encode('x'));
          controller.close();
        },
      });
      await ctx.sendStream(stream);
    });

    const handler = createLambdaStreamingHandler(app);
    await handler(v2('/s'), responseStream);
    expect(chunks).toEqual(['x']);
  });

  it('flushes metadata and streamed chunks before waitUntil resolves and awaits waitUntil before returning', async () => {
    const timeline: string[] = [];
    let resolveDeferred!: () => void;
    const deferred = new Promise<void>((resolve) => {
      resolveDeferred = resolve;
    });

    const responseStream: LambdaResponseStream = {
      write: (c) => {
        timeline.push(`chunk:${typeof c === 'string' ? c : new TextDecoder().decode(c)}`);
        return true;
      },
      end: () => {
        timeline.push('end');
      },
    };

    globalRef.awslambda = {
      streamifyResponse: <H>(h: H): H => h,
      HttpResponseStream: {
        from: (stream: LambdaResponseStream, metadata: LambdaStreamMetadata) => {
          timeline.push(`meta:${metadata.statusCode}`);
          return stream;
        },
      },
    };

    const app = createApp();
    app.use(async (ctx) => {
      (ctx as unknown as { waitUntil: (p: Promise<unknown>) => void }).waitUntil(
        deferred.then(() => {
          timeline.push('waitUntil:done');
        })
      );
      const enc = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(enc.encode('first'));
          controller.enqueue(enc.encode('second'));
          controller.close();
        },
      });
      await ctx.sendStream(stream);
    });

    const handler = createLambdaStreamingHandler(app);
    let handlerSettled = false;
    const pending = handler(v2('/ttfb'), responseStream).then(() => {
      handlerSettled = true;
      timeline.push('handler:done');
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(timeline).toEqual(['meta:200', 'chunk:first', 'chunk:second', 'end']);
    expect(handlerSettled).toBe(false);

    resolveDeferred();
    await pending;
    expect(handlerSettled).toBe(true);
    expect(timeline).toEqual([
      'meta:200',
      'chunk:first',
      'chunk:second',
      'end',
      'waitUntil:done',
      'handler:done',
    ]);
  });

  it('bounds waitUntil drain using waitUntilTimeout after flushing the stream', async () => {
    const chunks: string[] = [];
    let ended = false;
    const responseStream: LambdaResponseStream = {
      write: (c) => {
        chunks.push(typeof c === 'string' ? c : new TextDecoder().decode(c));
        return true;
      },
      end: () => {
        ended = true;
      },
    };

    const app = createApp();
    app.use(async (ctx) => {
      (ctx as unknown as { waitUntil: (p: Promise<unknown>) => void }).waitUntil(
        new Promise(() => {})
      );
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('ok'));
          controller.close();
        },
      });
      await ctx.sendStream(stream);
    });

    const handler = createLambdaStreamingHandler(app, { waitUntilTimeout: 30 });
    const t0 = performance.now();
    await handler(v2('/bounded'), responseStream);
    const elapsed = performance.now() - t0;

    expect(chunks).toEqual(['ok']);
    expect(ended).toBe(true);
    expect(elapsed).toBeLessThan(1000);
  });

  it('cancels the response stream reader if responseStream emits close while parked on drain', async () => {
    const listeners = new Map<string, Set<() => void>>();
    const responseStream: LambdaResponseStream = {
      write: () => false,
      end: () => undefined,
      once: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev)!.add(fn);
      },
      off: (ev, fn) => {
        listeners.get(ev)?.delete(fn);
      },
    };

    let cancelled = false;
    const app = createApp();
    app.use(async (ctx) => {
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new Uint8Array([1, 2]));
        },
        cancel() {
          cancelled = true;
        },
      });
      await ctx.sendStream(stream);
    });

    const handler = createLambdaStreamingHandler(app);
    const pending = handler(v2('/s'), responseStream);
    await new Promise((r) => setTimeout(r, 15));
    for (const fn of listeners.get('close') ?? []) fn();
    await pending;
    expect(cancelled).toBe(true);
  });

  it('drains waitUntil cleanly even when waitUntil rejects or the response stream errors mid-flight', async () => {
    let settledAfterError = false;
    const responseStream: LambdaResponseStream = {
      write: () => true,
      end: () => undefined,
    };

    const app = createApp();
    app.use(async (ctx) => {
      (ctx as unknown as { waitUntil: (p: Promise<unknown>) => void }).waitUntil(
        Promise.reject(new Error('bg-task-failed'))
      );
      (ctx as unknown as { waitUntil: (p: Promise<unknown>) => void }).waitUntil(
        new Promise<void>((resolve) => {
          setTimeout(() => {
            settledAfterError = true;
            resolve();
          }, 15);
        })
      );
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.error(new Error('mid-stream-boom'));
        },
      });
      await ctx.sendStream(stream);
    });

    const handler = createLambdaStreamingHandler(app, { waitUntilTimeout: 200 });
    await expect(handler(v2('/err-stream'), responseStream)).rejects.toThrow('mid-stream-boom');
    expect(settledAfterError).toBe(true);
  });
});
