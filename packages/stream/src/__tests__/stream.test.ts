import { describe, expect, it, vi } from 'vitest';
import { StreamAbortedError } from '../errors';
import {
  runNDJSONStream,
  runSSEStream,
  runTextStream,
  type StreamCapableContext,
} from '../run';
import { formatSSE, formatSSEComment } from '../sse-format';
import { StreamController } from '../stream-controller';

function createMockCtx(): StreamCapableContext & {
  readonly headers: Record<string, string>;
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

describe('formatSSE', () => {
  it.each([
    { event: { data: 'hello' }, want: 'data: hello\n\n' },
    { event: { data: { a: 1 } }, want: 'data: {"a":1}\n\n' },
    { event: { data: 'x', event: 'token', id: '7', retry: 1000 }, want: 'event: token\nid: 7\nretry: 1000\ndata: x\n\n' },
    { event: { data: 'a\nb' }, want: 'data: a\ndata: b\n\n' },
    { event: { data: 'x', event: 'a\nb', id: 'c\rd' }, want: 'event: ab\nid: cd\ndata: x\n\n' },
    { event: { data: 'x', retry: 1500.9 }, want: 'retry: 1500\ndata: x\n\n' },
  ])('formats $event', ({ event, want }) => {
    expect(formatSSE(event as never)).toBe(want);
  });
});

describe('StreamController.normalize', () => {
  it('uses an AsyncIterable directly', async () => {
    const controller = new StreamController(new AbortController().signal);
    async function* gen() {
      yield 1;
      yield 2;
    }
    const it = controller.normalize(gen());
    expect((await it.next()).value).toBe(1);
    expect((await it.next()).value).toBe(2);
    expect((await it.next()).done).toBe(true);
  });
});

describe('ctx.stream() — text', () => {
  it('writes text chunks in order', async () => {
    const ctx = createMockCtx();
    await runTextStream(ctx, async (w) => {
      await w.write('Hello, ');
      await w.write('World');
    });
    expect(await ctx.collected()).toBe('Hello, World');
    expect(ctx.headers['Content-Type']).toBe('text/plain; charset=utf-8');
  });

  it('writes raw bytes', async () => {
    const ctx = createMockCtx();
    await runTextStream(ctx, async (w) => {
      await w.write(new Uint8Array([0x68, 0x69]));
    });
    expect(await ctx.collected()).toBe('hi');
  });

  it('consumes an async iterable', async () => {
    const ctx = createMockCtx();
    async function* gen() {
      yield 'a';
      yield 'b';
      yield 'c';
    }
    await runTextStream(ctx, async (w) => {
      await w.consume(gen());
    });
    expect(await ctx.collected()).toBe('abc');
  });

  it('consumes a Web ReadableStream', async () => {
    const ctx = createMockCtx();
    const src = new ReadableStream<string>({
      start(c) {
        c.enqueue('x');
        c.enqueue('y');
        c.close();
      },
    });
    await runTextStream(ctx, async (w) => {
      await w.consume(src);
    });
    expect(await ctx.collected()).toBe('xy');
  });
});

describe('ctx.sse() — Server-Sent Events', () => {
  it('frames events and sets the event-stream content type', async () => {
    const ctx = createMockCtx();
    await runSSEStream(ctx, async (w) => {
      await w.write({ data: 'one' });
      await w.write({ data: 'two', event: 'token' });
    });
    expect(await ctx.collected()).toBe('data: one\n\nevent: token\ndata: two\n\n');
    expect(ctx.headers['Content-Type']).toBe('text/event-stream; charset=utf-8');
    expect(ctx.headers['Cache-Control']).toBe('no-cache, no-transform');
  });

  it('wraps consumed chunks as data events', async () => {
    const ctx = createMockCtx();
    async function* tokens() {
      yield 'a';
      yield 'b';
    }
    await runSSEStream(ctx, async (w) => {
      await w.consume(tokens());
    });
    expect(await ctx.collected()).toBe('data: a\n\ndata: b\n\n');
  });
});

describe('ctx.ndjson() — newline-delimited JSON', () => {
  it('emits one JSON object per line', async () => {
    const ctx = createMockCtx();
    await runNDJSONStream(ctx, async (w) => {
      await w.write({ step: 1 });
      await w.write({ step: 2 });
    });
    expect(await ctx.collected()).toBe('{"step":1}\n{"step":2}\n');
    expect(ctx.headers['Content-Type']).toBe('application/x-ndjson; charset=utf-8');
  });
});

describe('cancellation', () => {
  it('write after abort throws StreamAbortedError, swallowed by the run boundary', async () => {
    const ctx = createMockCtx();
    let caught: unknown;
    const onAbortSpy = vi.fn();

    await runTextStream(ctx, async (w) => {
      w.onAbort(onAbortSpy);
      await w.write('before');
      ctx.abort();
      try {
        await w.write('after');
      } catch (err) {
        caught = err;
        throw err;
      }
    });

    expect(caught).toBeInstanceOf(StreamAbortedError);
    expect(onAbortSpy).toHaveBeenCalledTimes(1);
  });

  it('onAbort fires immediately if already aborted', () => {
    const ac = new AbortController();
    ac.abort();
    const controller = new StreamController(ac.signal);
    const spy = vi.fn();
    controller.onAbort(spy);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(controller.aborted).toBe(true);
  });

  it('enqueue throws StreamAbortedError when already aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    const controller = new StreamController(ac.signal);
    await expect(controller.enqueue(new Uint8Array([1]))).rejects.toBeInstanceOf(
      StreamAbortedError,
    );
  });

  it('triggers abort cleanup and swallows StreamAbortedError when consumer cancels readable stream', async () => {
    let capturedStream!: ReadableStream<Uint8Array>;
    const ctx: StreamCapableContext = {
      signal: new AbortController().signal,
      set: () => {},
      sendStream: async (source) => {
        capturedStream = source;
      },
    };

    const abortSpy = vi.fn();
    let writeThrew = false;

    await runTextStream(ctx, async (w) => {
      w.onAbort(abortSpy);
      await w.write('chunk-1');
      await new Promise((resolve) => setTimeout(resolve, 10));
      try {
        await w.write('chunk-2');
      } catch (err) {
        if (err instanceof StreamAbortedError) writeThrew = true;
        throw err;
      }
    });

    const reader = capturedStream.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe('chunk-1');

    await reader.cancel('client disconnected');

    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(abortSpy).toHaveBeenCalledTimes(1);
    expect(writeThrew).toBe(true);
  });
});

describe('error propagation', () => {
  it('a non-abort error thrown in the callback surfaces to the stream consumer', async () => {
    const ctx = createMockCtx();
    const boom = new Error('boom');
    await expect(
      runTextStream(ctx, async (w) => {
        await w.write('partial');
        throw boom;
      }),
    ).rejects.toThrow('boom');
  });
});

describe('writer abort surface', () => {
  it('exposes signal and aborted on the writer', async () => {
    const ctx = createMockCtx();
    let seenSignalIsAbortSignal = false;
    let seenAbortedBefore = true;
    await runTextStream(ctx, async (w) => {
      seenSignalIsAbortSignal = w.signal instanceof AbortSignal;
      seenAbortedBefore = w.aborted;
      await w.write('x');
    });
    expect(seenSignalIsAbortSignal).toBe(true);
    expect(seenAbortedBefore).toBe(false);
    expect(await ctx.collected()).toBe('x');
  });
});

describe('consume byte sources', () => {
  it('sse consume decodes Uint8Array chunks to data events', async () => {
    const ctx = createMockCtx();
    const enc = new TextEncoder();
    async function* bytes() {
      yield enc.encode('a');
      yield enc.encode('b');
    }
    await runSSEStream(ctx, async (w) => {
      await w.consume(bytes());
    });
    expect(await ctx.collected()).toBe('data: a\n\ndata: b\n\n');
  });

  it('ndjson consume emits one line per value', async () => {
    const ctx = createMockCtx();
    async function* values() {
      yield { a: 1 };
      yield { b: 2 };
    }
    await runNDJSONStream(ctx, async (w) => {
      await w.consume(values());
    });
    expect(await ctx.collected()).toBe('{"a":1}\n{"b":2}\n');
  });
});

describe('StreamController lifecycle', () => {
  function attachedController() {
    const sc = new StreamController(new AbortController().signal);
    let rsc!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        rsc = c;
      },
    });
    const originalClose = rsc.close.bind(rsc);
    const originalError = rsc.error.bind(rsc);
    const counts = { closes: 0, errors: [] as unknown[] };
    const mutable = rsc as unknown as {
      close: () => void;
      error: (err: unknown) => void;
    };
    mutable.close = () => {
      counts.closes += 1;
      originalClose();
    };
    mutable.error = (err: unknown) => {
      counts.errors.push(err);
      originalError(err);
    };
    sc.attach(rsc);
    return { sc, stream, counts };
  }

  it('error() then close() is idempotent (close is a no-op after error)', async () => {
    const { sc, stream, counts } = attachedController();
    const boom = new Error('x');
    expect(sc.error(boom)).toBeUndefined();
    expect(sc.close()).toBeUndefined();
    expect(counts.closes).toBe(0);
    expect(counts.errors).toHaveLength(1);
    expect(counts.errors[0]).toBe(boom);
    await expect(stream.getReader().read()).rejects.toBe(boom);
  });

  it('close() twice is idempotent', async () => {
    const { sc, stream, counts } = attachedController();
    expect(sc.close()).toBeUndefined();
    expect(sc.close()).toBeUndefined();
    expect(counts.closes).toBe(1);
    expect(counts.errors).toEqual([]);
    await expect(stream.getReader().read()).resolves.toEqual({ done: true, value: undefined });
  });

  it('enqueue on an unattached controller throws a clear error', async () => {
    const sc = new StreamController(new AbortController().signal);
    await expect(sc.enqueue(new Uint8Array([1]))).rejects.toThrow(/not attached/);
  });

  it('close() and error() on an unattached controller are safe no-ops', async () => {
    const sc1 = new StreamController(new AbortController().signal);
    expect(sc1.close()).toBeUndefined();
    await expect(sc1.enqueue(new Uint8Array([1]))).rejects.toThrow(
      'Cannot write to stream: client has disconnected.'
    );
    const sc2 = new StreamController(new AbortController().signal);
    expect(sc2.error(new Error('x'))).toBeUndefined();
    await expect(sc2.enqueue(new Uint8Array([1]))).rejects.toThrow(
      'Cannot write to stream: client has disconnected.'
    );
  });

  it('re-attaches the client abort listener after discard for a replacement stream', async () => {
    const ac = new AbortController();
    const sc = new StreamController(ac.signal);
    expect(sc.signal).toBeInstanceOf(AbortSignal);
    sc.discard();
    const sink = {
      writeBytes: vi.fn().mockResolvedValue(undefined),
      writeText: vi.fn().mockResolvedValue(undefined),
      close: vi.fn(),
      error: vi.fn(),
      drive: async () => {},
    };
    sc.attachSink(sink);
    await sc.enqueueText('replacement');
    ac.abort();
    await expect(sc.enqueueText('after disconnect')).rejects.toThrow(/disconnected/);
  });

  it('normalize() reader adapter cancels the source on return()', async () => {
    const sc = new StreamController(new AbortController().signal);
    let cancelled = false;
    const rs = new ReadableStream<string>({
      start(c) {
        c.enqueue('a');
      },
      cancel() {
        cancelled = true;
      },
    });
    const it = sc.normalize(rs);
    expect((await it.next()).value).toBe('a');
    const ret = await it.return?.(undefined as never);
    expect(ret?.done).toBe(true);
    expect(cancelled).toBe(true);
  });
});

describe('consumer cancellation', () => {
  it('releases a backpressure wait when the consumer cancels the read side', async () => {
    const ac = new AbortController();
    let cancelled = false;
    const ctx: StreamCapableContext = {
      signal: ac.signal,
      set() {
      },
      sendStream(rs) {
        return (async () => {
          const reader = rs.getReader();
          await reader.read();
          await reader.cancel();
          cancelled = true;
        })();
      },
    };

    let abortedWrite: unknown;

    await runTextStream(ctx, async (w) => {
      await w.write('a');
      try {
        await w.write('b');
      } catch (err) {
        abortedWrite = err;
      }
    });

    expect(abortedWrite).toBeInstanceOf(StreamAbortedError);
    expect(cancelled).toBe(true);
  });
});

describe('edge cases', () => {
  it('an empty stream (no writes) closes cleanly with an empty body', async () => {
    const ctx = createMockCtx();
    await runTextStream(ctx, async () => {
    });
    expect(await ctx.collected()).toBe('');
  });

  it('a client already gone before streaming starts: first write throws and is swallowed', async () => {
    const ctx = createMockCtx();
    ctx.abort();
    let caught: unknown;
    let derivedSignalAborted = false;
    await runTextStream(ctx, async (w) => {
      try {
        await w.write('never delivered');
      } catch (err) {
        caught = err;
        derivedSignalAborted = w.signal.aborted;
        throw new StreamAbortedError();
      }
    });
    expect(caught).toBeInstanceOf(StreamAbortedError);
    expect(derivedSignalAborted).toBe(true);
    expect(await ctx.collected()).toBe('');
  });

  it('a source that throws mid-iteration propagates the error to the consumer', async () => {
    const ctx = createMockCtx();
    async function* faulty() {
      yield 'ok';
      throw new Error('source failed');
    }
    await expect(
      runTextStream(ctx, async (w) => {
        await w.consume(faulty());
      }),
    ).rejects.toThrow('source failed');
  });

  it('empty-string SSE data still frames a valid event', async () => {
    const ctx = createMockCtx();
    await runSSEStream(ctx, async (w) => {
      await w.write({ data: '' });
    });
    expect(await ctx.collected()).toBe('data: \n\n');
  });

  it('SSE retry:0 is emitted (not treated as absent)', async () => {
    const ctx = createMockCtx();
    await runSSEStream(ctx, async (w) => {
      await w.write({ data: 'x', retry: 0 });
    });
    expect(await ctx.collected()).toBe('retry: 0\ndata: x\n\n');
    expect(ctx.headers['X-Accel-Buffering']).toBe('no');
  });

  it('SSE consume decodes split multi-byte UTF-8 sequences without replacement chars', async () => {
    const ctx = createMockCtx();
    const bytes = new TextEncoder().encode('Hello 🚀 বাংলা');
    async function* chunks() {
      yield bytes.slice(0, 7);
      yield bytes.slice(7);
    }
    await runSSEStream(ctx, async (w) => {
      await w.consume(chunks());
    });
    const out = await ctx.collected();
    expect(out).not.toContain('\uFFFD');
    expect(out).toContain('🚀 বাংলা');
  });

  it('normalize() releases lock on non-iterable ReadableStream fallback', async () => {
    const sc = new StreamController(new AbortController().signal);
    const rs = new ReadableStream<string>({
      start(c) {
        c.enqueue('a');
        c.close();
      },
    });
    Object.defineProperty(rs, Symbol.asyncIterator, { value: undefined });
    const fakeSource = {
      getReader: () => rs.getReader(),
    } as unknown as ReadableStream<string>;
    const it = sc.normalize(fakeSource);
    expect((await it.next()).value).toBe('a');
    expect((await it.next()).done).toBe(true);
    expect(rs.locked).toBe(false);
  });
});

describe('RFC-053: Edge DX & Stream v2 semantics', () => {
  it('formats SSE comments and supports w.comment()', async () => {
    expect(formatSSEComment()).toBe(': \n\n');
    expect(formatSSEComment('ping\nline2')).toBe(': pingline2\n\n');

    const ctx = createMockCtx();
    await runSSEStream(ctx, async (w) => {
      await w.comment();
      await w.comment('custom');
      await w.write({ data: 'ok' });
    });
    expect(await ctx.collected()).toBe(': \n\n: custom\n\ndata: ok\n\n');
  });

  it('exposes w.lastEventId from Last-Event-ID request header', async () => {
    let seenId: string | undefined;
    const base = createMockCtx();
    const ctx: StreamCapableContext = {
      ...base,
      get(field) {
        return field.toLowerCase() === 'last-event-id' ? 'evt-42' : undefined;
      },
    };
    await runSSEStream(ctx, async (w) => {
      seenId = w.lastEventId;
      await w.write({ data: seenId ?? 'none' });
    });
    expect(seenId).toBe('evt-42');
    expect(await base.collected()).toBe('data: evt-42\n\n');
  });

  it('supports writeBatch on SSE and NDJSON writers', async () => {
    const sseCtx = createMockCtx();
    await runSSEStream(sseCtx, async (w) => {
      await w.writeBatch([{ data: 'a' }, { data: 'b', event: 'msg', id: '2' }]);
    });
    expect(await sseCtx.collected()).toBe('data: a\n\nevent: msg\nid: 2\ndata: b\n\n');

    const ndjsonCtx = createMockCtx();
    await runNDJSONStream(ndjsonCtx, async (w) => {
      await w.writeBatch([{ id: 1 }, { id: 2 }]);
    });
    expect(await ndjsonCtx.collected()).toBe('{"id":1}\n{"id":2}\n');
  });

  it('supports consume(events, { mode: "events" }) without double-wrapping SSEEvent', async () => {
    const ctx = createMockCtx();
    async function* events() {
      yield { event: 'token', data: 'hi', id: '1' };
      yield { event: 'done', data: { ok: true } };
    }
    await runSSEStream(ctx, async (w) => {
      await w.consume(events(), { mode: 'events' });
    });
    expect(await ctx.collected()).toBe(
      'event: token\nid: 1\ndata: hi\n\nevent: done\ndata: {"ok":true}\n\n'
    );
  });

  it('emits heartbeat comments during idle periods and clears timer on close', async () => {
    vi.useFakeTimers();
    try {
      const ctx = createMockCtx();
      const done = runSSEStream(
        ctx,
        async (w) => {
          await new Promise((r) => setTimeout(r, 55));
          await w.write({ data: 'after' });
        },
        { heartbeatMs: 20, heartbeatComment: 'hb' }
      );
      await vi.advanceTimersByTimeAsync(55);
      await done;
      expect(await ctx.collected()).toBe(': hb\n\n: hb\n\ndata: after\n\n');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('defers sendStream until first write and rejects cleanly on pre-first-byte error', async () => {
    const sendStream = vi.fn(() => Promise.resolve());
    const ctx: StreamCapableContext = {
      signal: new AbortController().signal,
      set: vi.fn(),
      sendStream,
    };

    await expect(
      runSSEStream(ctx, async () => {
        throw new Error('auth failed');
      })
    ).rejects.toThrow('auth failed');
    expect(sendStream).not.toHaveBeenCalled();
  });

  it('rejects cleanly without hanging when run() throws synchronously before first write', async () => {
    const sendStream = vi.fn(() => Promise.resolve());
    const ctx: StreamCapableContext = {
      signal: new AbortController().signal,
      set: vi.fn(),
      sendStream,
    };

    const throwingRunner = (() => {
      throw new Error('sync init failure');
    }) as unknown as () => Promise<void>;

    await expect(runSSEStream(ctx, throwingRunner)).rejects.toThrow('sync init failure');
    await expect(runTextStream(ctx, throwingRunner)).rejects.toThrow('sync init failure');
    await expect(runNDJSONStream(ctx, throwingRunner)).rejects.toThrow('sync init failure');
    expect(sendStream).not.toHaveBeenCalled();
  });

  it('calls sendStream immediately when flushHeaders is true', async () => {
    const sendStream = vi.fn(async (rs: ReadableStream<Uint8Array>) => {
      const reader = rs.getReader();
      let chunk = await reader.read();
      while (!chunk.done) {
        chunk = await reader.read();
      }
    });
    const ctx: StreamCapableContext = {
      signal: new AbortController().signal,
      set: vi.fn(),
      sendStream,
    };

    await runSSEStream(
      ctx,
      async (w) => {
        expect(sendStream).toHaveBeenCalledTimes(1);
        await w.write({ data: 'ok' });
      },
      { flushHeaders: true }
    );
  });
});

describe('slow consumer abort', () => {
  it('preserves FIFO chunk order for a slow consumer, then stops production exactly once on cancel', async () => {
    let capturedStream!: ReadableStream<Uint8Array>;
    const ctx: StreamCapableContext = {
      signal: new AbortController().signal,
      set: () => {},
      sendStream: async (source) => {
        capturedStream = source;
      },
    };
    let produced = 0;
    let aborted = false;
    let finallyCount = 0;
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    await runTextStream(ctx, async (w) => {
      try {
        for (let i = 0; i < 200; i++) {
          await w.write(`c${i},`);
          produced++;
          await sleep(1);
        }
      } catch (err) {
        if (err instanceof StreamAbortedError) aborted = true;
        throw err;
      } finally {
        finallyCount++;
      }
    });
    const reader = capturedStream.getReader();
    const decoder = new TextDecoder();
    const got: string[] = [];
    for (let i = 0; i < 5; i++) {
      const { value } = await reader.read();
      got.push(decoder.decode(value));
      await sleep(2);
    }
    await reader.cancel('slow consumer gone');
    await sleep(30);
    expect(got.join('')).toBe('c0,c1,c2,c3,c4,');
    expect(aborted).toBe(true);
    expect(finallyCount).toBe(1);
    expect(produced).toBeLessThan(200);
    const settledProduced = produced;
    await sleep(10);
    expect(produced).toBe(settledProduced);
  });
});
