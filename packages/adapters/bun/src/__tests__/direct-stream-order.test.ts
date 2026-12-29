import { STREAM_SINK_KEY, stream } from '@nextrush/stream';
import { describe, expect, it, vi } from 'vitest';

describe('Bun direct stream strict FIFO ordering', () => {
  it('preserves strict FIFO order for 1000 chunks when concurrent writes arrive while pull() is draining asynchronously', async () => {
    const originalReadableStream = globalThis.ReadableStream;
    const originalBun = (globalThis as Record<string, unknown>).Bun;

    let capturedSource:
      | {
          pull?: (ctrl: {
            write: (chunk: Uint8Array) => number | Promise<number | undefined> | undefined;
            close: (err?: unknown) => void;
          }) => Promise<void>;
          cancel?: () => void;
        }
      | undefined;

    class MockDirectReadableStream {
      constructor(source: typeof capturedSource) {
        capturedSource = source;
      }
    }

    if (originalBun === undefined) (globalThis as Record<string, unknown>).Bun = {};
    globalThis.ReadableStream = MockDirectReadableStream as unknown as typeof ReadableStream;
    try {
      vi.resetModules();
      const { BunContext: FreshBunContext } = await import('../context');
      const ctx = new FreshBunContext(new Request('http://localhost/fifo'));
      const sink = (ctx as unknown as Record<symbol, () => {
        writeText(text: string): Promise<void>;
        close(): void;
      }>)[STREAM_SINK_KEY]!();

      const total = 1000;
      const received: number[] = [];
      let releaseFirstWrite!: () => void;
      const firstWriteGate = new Promise<void>((resolve) => {
        releaseFirstWrite = resolve;
      });
      let writeCallCount = 0;

      for (let i = 0; i < 50; i++) {
        void sink.writeText(`${i}\n`);
      }

      const pullPromise = capturedSource!.pull!({
        write(chunk: Uint8Array) {
          const text = new TextDecoder().decode(chunk).trim();
          const num = Number(text);
          received.push(num);
          writeCallCount += 1;
          if (writeCallCount === 1) {
            return firstWriteGate.then(() => chunk.byteLength);
          }
          if (writeCallCount % 25 === 0) {
            return Promise.resolve().then(() => chunk.byteLength);
          }
          return chunk.byteLength;
        },
        close() {
          void 0;
        },
      });

      for (let i = 50; i < 200; i++) {
        void sink.writeText(`${i}\n`);
      }
      releaseFirstWrite();
      for (let i = 200; i < total; i++) {
        await sink.writeText(`${i}\n`);
      }
      sink.close();
      await pullPromise;

      expect(received).toHaveLength(total);
      for (let i = 0; i < total; i++) {
        expect(received[i]).toBe(i);
      }
    } finally {
      globalThis.ReadableStream = originalReadableStream;
      if (originalBun === undefined) delete (globalThis as Record<string, unknown>).Bun;
      vi.resetModules();
    }
  });

  it('closes direct controller with exact error when write fails during initial drain before ctrl is exposed', async () => {
    const originalReadableStream = globalThis.ReadableStream;
    const originalBun = (globalThis as Record<string, unknown>).Bun;
    let capturedSource:
      | {
          pull?: (ctrl: {
            write: (chunk: Uint8Array) => number | Promise<number | undefined> | undefined;
            close: (err?: unknown) => void;
          }) => Promise<void>;
        }
      | undefined;

    class MockDirectReadableStream {
      constructor(source: typeof capturedSource) {
        capturedSource = source;
      }
    }

    if (originalBun === undefined) (globalThis as Record<string, unknown>).Bun = {};
    globalThis.ReadableStream = MockDirectReadableStream as unknown as typeof ReadableStream;
    try {
      vi.resetModules();
      const { BunContext: FreshBunContext } = await import('../context');
      const ctx = new FreshBunContext(new Request('http://localhost/drain-err'));
      const sink = (ctx as unknown as Record<symbol, () => {
        writeBytes(bytes: Uint8Array): Promise<void>;
        drive(run: () => Promise<void>, onCancel: () => void): Promise<void>;
      }>)[STREAM_SINK_KEY]!();

      const onCancel = vi.fn();
      const closeSpy = vi.fn();
      const boom = new Error('initial drain boom');

      void sink.drive(async () => undefined, onCancel);
      await sink.writeBytes(new Uint8Array([1]));
      await capturedSource!.pull!({
        write: () => Promise.reject(boom),
        close: closeSpy,
      });

      expect(closeSpy).toHaveBeenCalledTimes(1);
      expect(closeSpy).toHaveBeenCalledWith(boom);
      expect(onCancel).toHaveBeenCalledTimes(1);
      await expect(sink.writeBytes(new Uint8Array([2]))).rejects.toMatchObject({
        name: 'StreamAbortedError',
      });
    } finally {
      globalThis.ReadableStream = originalReadableStream;
      if (originalBun === undefined) delete (globalThis as Record<string, unknown>).Bun;
      vi.resetModules();
    }
  });

  it.skipIf(typeof (globalThis as { Bun?: unknown }).Bun === 'undefined')(
    'streams 1000 numbered chunks in strict FIFO order over live Bun.serve with interleaved async writes',
    async () => {
      const { createApp } = await import('@nextrush/core');
      const { createRouter } = await import('@nextrush/router');
      const { serve } = await import('../adapter');

      const total = 1000;
      const app = createApp({ router: createRouter() });
      app.get('/live-fifo', async (ctx) => {
        await stream(ctx, async (writer) => {
          const pending: Promise<void>[] = [];
          for (let i = 0; i < 60; i++) {
            pending.push(writer.write(`${i}\n`));
          }
          for (let i = 60; i < total; i++) {
            const p = writer.write(`${i}\n`);
            if (i % 10 === 0) {
              await p;
            } else {
              pending.push(p);
            }
          }
          await Promise.all(pending);
        });
      });

      const server = await serve(app, { port: 0, host: '127.0.0.1' });
      try {
        const res = await fetch(`http://127.0.0.1:${String(server.port)}/live-fifo`);
        expect(res.status).toBe(200);
        const text = await res.text();
        const lines = text.trimEnd().split('\n').map(Number);
        expect(lines).toHaveLength(total);
        for (let i = 0; i < total; i++) {
          expect(lines[i]).toBe(i);
        }
      } finally {
        await server.close();
      }
    }
  );
});
