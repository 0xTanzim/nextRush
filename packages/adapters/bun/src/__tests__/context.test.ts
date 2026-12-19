import { STREAM_SINK_KEY } from '@nextrush/types/symbols';
import { describe, expect, it, vi } from 'vitest';
import { BunContext } from '../context';

function createMockRequest(url: string = 'http://localhost/', init?: RequestInit): Request {
  return new Request(url, init);
}

describe('BunContext — client IP resolution', () => {
  it('should use provided client IP', () => {
    const request = createMockRequest('http://localhost/');
    const ctx = new BunContext(request, '192.168.1.100');
    expect(ctx.ip).toBe('192.168.1.100');
  });

  it('should extract IP from x-forwarded-for header when proxy is a hop count', () => {
    const request = createMockRequest('http://localhost/', {
      headers: { 'x-forwarded-for': '10.0.0.1, 10.0.0.2' },
    });
    const ctx = new BunContext(request, undefined, 1);

    expect(ctx.ip).toBe('10.0.0.2');
  });

  it('ignores a client-authored x-real-ip when the hop count cannot be satisfied', () => {
    const request = createMockRequest('http://localhost/', {
      headers: { 'x-real-ip': '172.16.0.1' },
    });
    const ctx = new BunContext(request, '10.0.0.1', 1);

    expect(ctx.ip).toBe('10.0.0.1');
  });

  it('should not trust proxy headers when proxy is false', () => {
    const request = createMockRequest('http://localhost/', {
      headers: { 'x-forwarded-for': '10.0.0.1', 'x-real-ip': '172.16.0.1' },
    });
    const ctx = new BunContext(request);

    expect(ctx.ip).toBe('');
  });
});

describe('BunContext — direct stream sink backpressure', () => {
  it('awaits directCtrl.write for queued chunks and rejects pullWaiters on write failure', async () => {
    const originalReadableStream = globalThis.ReadableStream;
    const originalBun = (globalThis as Record<string, unknown>).Bun;
    let capturedSource: { pull?: (ctrl: unknown) => Promise<void> } | undefined;

    class MockDirectReadableStream {
      constructor(source: { pull?: (ctrl: unknown) => Promise<void> }) {
        capturedSource = source;
      }
    }

    (globalThis as Record<string, unknown>).Bun = {};
    globalThis.ReadableStream = MockDirectReadableStream as unknown as typeof ReadableStream;
    try {
      vi.resetModules();
      const { BunContext: FreshBunContext } = await import('../context');
      const ctx = new FreshBunContext(createMockRequest('http://localhost/stream'));
      const sink = (ctx as unknown as Record<symbol, () => { writeBytes(b: Uint8Array): Promise<void> }>)[
        STREAM_SINK_KEY
      ]!();
      expect(sink).toBeDefined();

      const firstChunk = new Uint8Array(1024 * 1024);
      const secondChunk = new Uint8Array(1024);
      await sink.writeBytes(firstChunk);
      const backpressuredWrite = sink.writeBytes(secondChunk);

      let resolveFirstWrite!: () => void;
      const writes: number[] = [];
      const mockCtrl = {
        write(chunk: Uint8Array) {
          writes.push(chunk.byteLength);
          if (writes.length === 1) {
            return new Promise<void>((resolve) => {
              resolveFirstWrite = resolve;
            });
          }
          return Promise.reject(new Error('socket reset'));
        },
        close() {},
      };

      const pullPromise = capturedSource!.pull!(mockCtrl);
      expect(writes).toEqual([1024 * 1024]);

      resolveFirstWrite();
      await expect(backpressuredWrite).rejects.toThrow('socket reset');
      await pullPromise;
      expect(writes).toEqual([1024 * 1024, 1024]);
    } finally {
      globalThis.ReadableStream = originalReadableStream;
      if (originalBun === undefined) {
        delete (globalThis as Record<string, unknown>).Bun;
      } else {
        (globalThis as Record<string, unknown>).Bun = originalBun;
      }
      vi.resetModules();
    }
  });
});
