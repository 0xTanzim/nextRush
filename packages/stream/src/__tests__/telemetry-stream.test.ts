import { STREAM_OBSERVER_KEY } from '@nextrush/stage-meta';
import type { TelemetryObserver } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { StreamAbortedError } from '../errors';
import { runNDJSONStream, runSSEStream, runTextStream } from '../run';
import { STREAM_SINK_KEY, type StreamSink, type StreamTelemetryBridge } from '../stream-controller';

function makeStreamCtx(bridge?: StreamTelemetryBridge, alreadyAborted = false) {
  const ac = new AbortController();
  if (alreadyAborted) {
    ac.abort('pre-aborted');
  }
  let streamRef: ReadableStream<Uint8Array> | undefined;
  const ctx: Record<PropertyKey, unknown> = {
    signal: ac.signal,
    set: vi.fn(),
    sendStream: vi.fn((rs: ReadableStream<Uint8Array>) => {
      streamRef = rs;
      return Promise.resolve();
    }),
  };
  if (bridge !== undefined) {
    ctx[STREAM_OBSERVER_KEY] = bridge;
  }
  return {
    ctx: ctx as unknown as Parameters<typeof runSSEStream>[0],
    abort: (reason?: unknown) => ac.abort(reason),
    getStream: () => streamRef,
  };
}

function makeBridge(overrides: Partial<TelemetryObserver> = {}): {
  bridge: StreamTelemetryBridge;
  onStreamFirstToken: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>;
  onStreamTokens: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>;
  onRequestEnd: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>;
} {
  const onStreamFirstToken = vi.fn();
  const onStreamTokens = vi.fn();
  const onRequestEnd = vi.fn();
  const observer: TelemetryObserver = {
    onRequestStart: () => 'tok',
    onStreamFirstToken,
    onStreamTokens,
    onRequestEnd,
    ...overrides,
  };
  const bridge: StreamTelemetryBridge = {
    observer,
    token: 'tok',
    startMs: performance.now() - 5,
    owned: false,
    claimOwnership() {
      this.owned = true;
    },
  };
  return { bridge, onStreamFirstToken, onStreamTokens, onRequestEnd };
}

describe('Phase 2: @nextrush/stream 5 Telemetry Traps', () => {
  it('excludes SSEWriter.comment() heartbeats from TTFT and token counts, and passes batch itemCount', async () => {
    const { bridge, onStreamFirstToken, onStreamTokens, onRequestEnd } = makeBridge();
    const { ctx } = makeStreamCtx(bridge);

    await runSSEStream(
      ctx,
      async (sse) => {
        await sse.comment('keep-alive');
        expect(onStreamFirstToken).not.toHaveBeenCalled();
        expect(onStreamTokens).not.toHaveBeenCalled();
        await sse.writeBatch([]);
        await sse.writeBatch([{ data: 'a' }, { data: 'b' }, { data: 'c' }]);
      },
      { flushHeaders: true },
    );

    await new Promise((r) => setTimeout(r, 10));
    expect(bridge.owned).toBe(true);
    expect(onStreamFirstToken).toHaveBeenCalledTimes(1);
    expect(onStreamTokens).toHaveBeenCalledWith('tok', 3);
    expect(onRequestEnd).toHaveBeenCalledTimes(1);
  });

  it('computes UTF-8 byte count on StreamSink.writeText and writeBytes, and supports NDJSONWriter.writeBatch', async () => {
    const { bridge, onStreamFirstToken, onStreamTokens, onRequestEnd } = makeBridge();

    const sink: StreamSink = {
      writeBytes: vi.fn().mockResolvedValue(undefined),
      writeText: vi.fn().mockResolvedValue(undefined),
      close: vi.fn(),
      error: vi.fn(),
      drive: async (run) => {
        await run();
      },
    };

    const { ctx } = makeStreamCtx(bridge);
    (ctx as unknown as Record<symbol, () => StreamSink>)[STREAM_SINK_KEY] = () => sink;

    await runNDJSONStream(ctx, async (ndjson) => {
      await ndjson.writeBatch([]);
      await ndjson.writeBatch([{ text: 'héllo' }, { text: '🚀' }]);
    });

    const expectedBytes = new TextEncoder().encode(
      `${JSON.stringify({ text: 'héllo' })}\n${JSON.stringify({ text: '🚀' })}\n`,
    ).byteLength;

    expect(sink.writeText).toHaveBeenCalledTimes(1);
    expect(sink.close).toHaveBeenCalledTimes(1);
    expect(onStreamFirstToken).toHaveBeenCalledTimes(1);
    expect(onStreamTokens).toHaveBeenCalledWith('tok', 2);
    expect(onRequestEnd).toHaveBeenCalledWith('tok', 200, 0, expectedBytes, false, undefined);

    const textBridge = makeBridge();
    const bytesSink: StreamSink = {
      writeBytes: vi.fn().mockResolvedValue(undefined),
      writeText: vi.fn().mockResolvedValue(undefined),
      close: vi.fn(),
      error: vi.fn(),
      drive: async (run) => {
        await run();
      },
    };
    const { ctx: textCtx } = makeStreamCtx(textBridge.bridge);
    (textCtx as unknown as Record<symbol, () => StreamSink>)[STREAM_SINK_KEY] = () => bytesSink;

    const rawBytes = new Uint8Array([10, 20, 30, 40]);
    await runTextStream(textCtx, async (w) => {
      await w.write(rawBytes);
      await w.write('ok');
    });

    expect(bytesSink.writeBytes).toHaveBeenCalledWith(rawBytes);
    expect(bytesSink.writeText).toHaveBeenCalledWith('ok');
    expect(textBridge.onRequestEnd).toHaveBeenCalledWith('tok', 200, 0, 6, false, undefined);
  });

  it('handles StreamSink.drive StreamAbortedError, non-abort errors, and onCancel callback', async () => {
    const abortBridge = makeBridge();
    let capturedOnCancel: (() => void) | undefined;
    const abortSink: StreamSink = {
      writeBytes: vi.fn().mockResolvedValue(undefined),
      writeText: vi.fn().mockResolvedValue(undefined),
      close: vi.fn(),
      error: vi.fn(),
      drive: async (run, onCancel) => {
        capturedOnCancel = onCancel;
        await run();
      },
    };
    const { ctx: abortCtx } = makeStreamCtx(abortBridge.bridge);
    (abortCtx as unknown as Record<symbol, () => StreamSink>)[STREAM_SINK_KEY] = () => abortSink;

    await runNDJSONStream(abortCtx, async () => {
      throw new StreamAbortedError();
    });
    expect(abortSink.close).toHaveBeenCalledTimes(1);
    expect(abortBridge.onRequestEnd).toHaveBeenCalledWith('tok', 200, 0, 0, false, undefined);

    const errBridge = makeBridge();
    const errSink: StreamSink = {
      writeBytes: vi.fn().mockResolvedValue(undefined),
      writeText: vi.fn().mockResolvedValue(undefined),
      close: vi.fn(),
      error: vi.fn(),
      drive: async (run, onCancel) => {
        capturedOnCancel = onCancel;
        await run();
      },
    };
    const { ctx: errCtx } = makeStreamCtx(errBridge.bridge);
    (errCtx as unknown as Record<symbol, () => StreamSink>)[STREAM_SINK_KEY] = () => errSink;

    const boom = new Error('sink-boom');
    await expect(
      runNDJSONStream(errCtx, async () => {
        throw boom;
      }),
    ).rejects.toThrow('sink-boom');
    expect(errSink.error).toHaveBeenCalledWith(boom);
    expect(errBridge.onRequestEnd).toHaveBeenCalledWith('tok', 500, 0, 0, false, boom);

    const cancelBridge = makeBridge();
    const cancelSink: StreamSink = {
      writeBytes: vi.fn().mockResolvedValue(undefined),
      writeText: vi.fn().mockResolvedValue(undefined),
      close: vi.fn(),
      error: vi.fn(),
      drive: async (_run, onCancel) => {
        onCancel();
      },
    };
    const { ctx: cancelCtx } = makeStreamCtx(cancelBridge.bridge);
    (cancelCtx as unknown as Record<symbol, () => StreamSink>)[STREAM_SINK_KEY] = () => cancelSink;

    await runNDJSONStream(cancelCtx, async () => {});
    expect(capturedOnCancel).toBeTypeOf('function');
    expect(cancelBridge.onRequestEnd).toHaveBeenCalledWith('tok', 499, 0, 0, true, undefined);
  });

  it('finalizes immediately when ctx.signal is already aborted at attachTelemetry()', async () => {
    const { bridge, onRequestEnd } = makeBridge();
    const { ctx } = makeStreamCtx(bridge, true);

    await runSSEStream(
      ctx,
      async (sse) => {
        await expect(sse.writeBatch([])).rejects.toBeInstanceOf(StreamAbortedError);
        await expect(sse.write({ data: 'never' })).rejects.toBeInstanceOf(StreamAbortedError);
      },
      { flushHeaders: true },
    );

    expect(bridge.owned).toBe(true);
    expect(onRequestEnd).toHaveBeenCalledTimes(1);
    expect(onRequestEnd).toHaveBeenCalledWith('tok', 499, 0, 0, true, undefined);
  });

  it('handles onCancel() mid-stream abort, derived signal abort, and backpressure pull on ReadableStream path', async () => {
    const { bridge, onRequestEnd } = makeBridge();
    const { ctx, getStream } = makeStreamCtx(bridge);

    let derivedAborted = false;
    let firstWriteDone = false;
    const runPromise = runNDJSONStream(
      ctx,
      async (ndjson) => {
        ndjson.signal.addEventListener('abort', () => {
          derivedAborted = true;
        });
        await ndjson.write({ seq: 1 });
        firstWriteDone = true;
        await ndjson.write({ seq: 2 });
        await ndjson.write({ seq: 3 });
      },
      { flushHeaders: true, highWaterMark: 1 },
    );

    await runPromise;
    const rs = getStream();
    expect(rs).toBeDefined();
    const reader = rs!.getReader();
    await reader.read();
    await new Promise((r) => setTimeout(r, 10));
    expect(firstWriteDone).toBe(true);
    await reader.cancel('client-gone');
    await new Promise((r) => setTimeout(r, 10));

    expect(derivedAborted).toBe(true);
    expect(onRequestEnd).toHaveBeenCalledTimes(1);
    const [, status, , , aborted] = onRequestEnd.mock.calls[0]!;
    expect(status).toBe(499);
    expect(aborted).toBe(true);
  });

  it('flushes incomplete UTF-8 decoder tail on SSEWriter.consume() end and rejects empty NDJSON batch when aborted', async () => {
    const { bridge } = makeBridge();
    const { ctx, getStream } = makeStreamCtx(bridge);

    const incompleteUtf8 = new Uint8Array([0xf0, 0x9f]);
    await runSSEStream(
      ctx,
      async (sse) => {
        async function* gen() {
          yield incompleteUtf8;
        }
        await sse.consume(gen());
      },
      { flushHeaders: true },
    );

    const reader = getStream()!.getReader();
    const chunks: string[] = [];
    const dec = new TextDecoder();
    let readResult = await reader.read();
    while (!readResult.done) {
      chunks.push(dec.decode(readResult.value));
      readResult = await reader.read();
    }
    expect(chunks.join('')).toContain('\ufffd');

    const { ctx: abortedNdjsonCtx } = makeStreamCtx(undefined, true);
    await runNDJSONStream(
      abortedNdjsonCtx,
      async (ndjson) => {
        await expect(ndjson.writeBatch([])).rejects.toBeInstanceOf(StreamAbortedError);
      },
      { flushHeaders: true },
    );
  });

  it('releases ownership on discard before first write when producer throws', async () => {
    const releaseOwnership = vi.fn();
    const { bridge } = makeBridge();
    (bridge as unknown as { releaseOwnership: () => void }).releaseOwnership = releaseOwnership;
    const { ctx } = makeStreamCtx(bridge);

    await expect(
      runSSEStream(
        ctx,
        async () => {
          throw new Error('pre-write boom');
        },
      ),
    ).rejects.toThrow('pre-write boom');

    expect(releaseOwnership).toHaveBeenCalledTimes(1);
  });

  it('completes stream close and abort cleanup even when obs.finalize throws', async () => {
    const { bridge } = makeBridge();
    bridge.finalize = () => {
      throw new Error('finalize boom');
    };
    const { ctx, getStream } = makeStreamCtx(bridge);

    await runSSEStream(
      ctx,
      async (sse) => {
        await sse.write({ data: 'hello' });
      },
      { flushHeaders: true },
    );

    const rs = getStream();
    expect(rs).toBeDefined();
    const reader = rs!.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    const second = await reader.read();
    expect(second.done).toBe(true);
  });

  it('does not override non-200 stream status with 200 on normal close', async () => {
    const { bridge, onRequestEnd } = makeBridge();
    const finalize = vi.fn((aborted: boolean, err?: unknown, statusOverride?: number, resBytes?: number) => {
      onRequestEnd('tok', statusOverride ?? 201, 0, resBytes ?? 0, aborted, err);
    });
    bridge.finalize = finalize;
    const { ctx, getStream } = makeStreamCtx(bridge);
    (ctx as unknown as { status?: number }).status = 201;

    await runSSEStream(
      ctx,
      async (sse) => {
        await sse.write({ data: 'created' });
      },
      { flushHeaders: true },
    );

    const reader = getStream()!.getReader();
    let done = false;
    while (!done) {
      ({ done } = await reader.read());
    }

    expect(finalize).toHaveBeenCalledTimes(1);
    expect(finalize.mock.calls[0]?.[2]).toBeUndefined();
    expect(onRequestEnd).toHaveBeenCalledWith('tok', 201, 0, expect.any(Number), false, undefined);
  });
});
