import { STREAM_OBSERVER_KEY, type TelemetryObserver } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { runNDJSONStream, runSSEStream } from '../run';
import { STREAM_SINK_KEY, type StreamSink, type StreamTelemetryBridge } from '../stream-controller';

function makeStreamCtx(bridge?: StreamTelemetryBridge) {
  const ac = new AbortController();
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
    abort: () => ac.abort(),
    getStream: () => streamRef,
  };
}

describe('Phase 2: @nextrush/stream 5 Telemetry Traps', () => {
  it('excludes SSEWriter.comment() heartbeats from TTFT and token counts, and passes batch itemCount', async () => {
    const onStreamFirstToken = vi.fn();
    const onStreamTokens = vi.fn();
    const onRequestEnd = vi.fn();
    const observer: TelemetryObserver = {
      onRequestStart: () => 'tok',
      onStreamFirstToken,
      onStreamTokens,
      onRequestEnd,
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

    const { ctx } = makeStreamCtx(bridge);
    await runSSEStream(
      ctx,
      async (sse) => {
        await sse.comment('keep-alive');
        expect(onStreamFirstToken).not.toHaveBeenCalled();
        expect(onStreamTokens).not.toHaveBeenCalled();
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

  it('computes UTF-8 byte count on StreamSink.writeText only when observed, and decrements on silent abort', async () => {
    const onRequestEnd = vi.fn();
    const observer: TelemetryObserver = {
      onRequestStart: () => 'tok',
      onRequestEnd,
    };
    const bridge: StreamTelemetryBridge = {
      observer,
      token: 'tok',
      startMs: performance.now(),
      owned: false,
      claimOwnership() {
        this.owned = true;
      },
    };

    const sink: StreamSink = {
      writeBytes: vi.fn().mockResolvedValue(undefined),
      writeText: vi.fn().mockResolvedValue(undefined),
      close: vi.fn(),
      error: vi.fn(),
      drive: async (run) => {
        await run();
      },
    };

    const { ctx, abort } = makeStreamCtx(bridge);
    (ctx as unknown as Record<symbol, () => StreamSink>)[STREAM_SINK_KEY] = () => sink;

    await runNDJSONStream(ctx, async (ndjson) => {
      await ndjson.write({ text: 'héllo' });
      abort();
    });

    expect(onRequestEnd).toHaveBeenCalledTimes(1);
    const [, status, , resBytes, aborted] = onRequestEnd.mock.calls[0]!;
    expect(status).toBe(499);
    expect(resBytes).toBeGreaterThan(0);
    expect(aborted).toBe(true);
  });
});
