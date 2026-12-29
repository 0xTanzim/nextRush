import { describe, expect, it, vi } from 'vitest';
import { NextRushError } from '@nextrush/errors';
import * as streamApi from '../index';
import { STREAM_SINK_KEY } from '../symbols';
import type { StreamCapableContext } from '../run';

type StandaloneStreamFn = (
  ctx: StreamCapableContext,
  fn: (writer: never) => void | Promise<void>,
  opts?: Record<string, unknown>
) => Promise<void>;

function createSinkCapableMockCtx(): StreamCapableContext & {
  readonly headers: Record<string, string>;
  readonly [STREAM_SINK_KEY]: () => undefined;
  collected(): Promise<string>;
  abort(): void;
} {
  const ac = new AbortController();
  const headers: Record<string, string> = {};
  let collectedPromise: Promise<Uint8Array[]> = Promise.resolve([]);

  return {
    signal: ac.signal,
    headers,
    set(field, value) {
      headers[field] = String(value);
    },
    sendStream(rs) {
      collectedPromise = (async () => {
        const reader = rs.getReader();
        const chunks: Uint8Array[] = [];
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
        }
        return chunks;
      })();
      return collectedPromise.then(() => undefined);
    },
    [STREAM_SINK_KEY]() {
      return undefined;
    },
    async collected() {
      const chunks = await collectedPromise;
      const decoder = new TextDecoder();
      let out = '';
      for (const chunk of chunks) out += decoder.decode(chunk, { stream: true });
      return out + decoder.decode();
    },
    abort() {
      ac.abort();
    },
  };
}

describe('standalone pure @nextrush/stream helpers', () => {
  it('exports stream, sse, and ndjson standalone functions', () => {
    const api = streamApi as Record<string, unknown>;
    expect(typeof api.stream).toBe('function');
    expect(typeof api.sse).toBe('function');
    expect(typeof api.ndjson).toBe('function');
  });

  it('stream(ctx, fn), sse(ctx, fn), and ndjson(ctx, fn) deliver ordered chunks, SSE events, and NDJSON lines', async () => {
    const api = streamApi as unknown as {
      stream: StandaloneStreamFn;
      sse: StandaloneStreamFn;
      ndjson: StandaloneStreamFn;
    };

    const textCtx = createSinkCapableMockCtx();
    await api.stream(textCtx, async (w: { write(chunk: string): Promise<void> }) => {
      await w.write('alpha-');
      await w.write('beta');
    });
    expect(await textCtx.collected()).toBe('alpha-beta');
    expect(textCtx.headers['Content-Type']).toBe('text/plain; charset=utf-8');

    const sseCtx = createSinkCapableMockCtx();
    await api.sse(sseCtx, async (w: { write(ev: { event?: string; data: unknown }): Promise<void> }) => {
      await w.write({ event: 'token', data: 'hi' });
      await w.write({ data: { n: 2 } });
    });
    expect(await sseCtx.collected()).toBe('event: token\ndata: hi\n\ndata: {"n":2}\n\n');
    expect(sseCtx.headers['Content-Type']).toBe('text/event-stream; charset=utf-8');

    const ndjsonCtx = createSinkCapableMockCtx();
    await api.ndjson(ndjsonCtx, async (w: { write(value: unknown): Promise<void> }) => {
      await w.write({ id: 1 });
      await w.write({ id: 2 });
    });
    expect(await ndjsonCtx.collected()).toBe('{"id":1}\n{"id":2}\n');
    expect(ndjsonCtx.headers['Content-Type']).toBe('application/x-ndjson; charset=utf-8');
  });

  it('cleans up cleanly on ctx.signal abort across stream/sse/ndjson', async () => {
    const api = streamApi as unknown as {
      sse: StandaloneStreamFn;
    };
    const ctx = createSinkCapableMockCtx();
    const onAbort = vi.fn();
    let sawAbortedWrite = false;

    await api.sse(ctx, async (w: { onAbort(fn: () => void): void; write(ev: { data: string }): Promise<void> }) => {
      w.onAbort(onAbort);
      await w.write({ data: 'first' });
      ctx.abort();
      try {
        await w.write({ data: 'after-abort' });
      } catch (err) {
        if (err instanceof streamApi.StreamAbortedError) {
          sawAbortedWrite = true;
        }
        throw err;
      }
    });

    expect(onAbort).toHaveBeenCalledTimes(1);
    expect(sawAbortedWrite).toBe(true);
    expect(await ctx.collected()).toBe('data: first\n\n');
  });

  it('throws a structured NextRushError when invoked on a context lacking STREAM_SINK_KEY', async () => {
    const api = streamApi as unknown as {
      stream: StandaloneStreamFn;
      sse: StandaloneStreamFn;
      ndjson: StandaloneStreamFn;
    };

    const bareCtx: StreamCapableContext = {
      signal: new AbortController().signal,
      set: () => undefined,
      sendStream: async () => undefined,
    };

    for (const fn of [api.stream, api.sse, api.ndjson]) {
      let caught: unknown;
      try {
        await fn(bareCtx, async () => undefined);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(NextRushError);
      expect((caught as NextRushError).code).toBe('NR_STREAM_SINK_MISSING');
    }
  });
});
