import { STREAM_OBSERVER_KEY } from '@nextrush/stage-meta';
import type { TelemetryObserver } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { StreamAbortedError } from '../errors';
import { runSSEStream } from '../run';
import { StreamController, type StreamTelemetryBridge } from '../stream-controller';
import { TextWriter } from '../writers';

function makeBridge(): {
  bridge: StreamTelemetryBridge;
  onRequestEnd: ReturnType<typeof vi.fn>;
} {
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
  return { bridge, onRequestEnd };
}

describe('ERR-08 @nextrush/stream adversarial tests', () => {
  it('does not wait indefinitely for iterator.return() after a stream error', async () => {
    const ctrl = new StreamController(new AbortController().signal);
    new ReadableStream<Uint8Array>({
      start(rsCtrl) {
        ctrl.attach(rsCtrl);
      },
    });
    const writer = new TextWriter(ctrl);
    const bodyErr = new Error('stream body failed');
    const source: AsyncIterable<string> = {
      [Symbol.asyncIterator]() {
        return {
          next: async () => {
            throw bodyErr;
          },
          return: () => new Promise<IteratorResult<string>>(() => {}),
        };
      },
    };

    const outcome = await Promise.race([
      writer.consume(source).then(
        () => 'resolved' as const,
        (err: unknown) => err,
      ),
      new Promise<'timed-out'>((resolve) => setTimeout(() => resolve('timed-out'), 25)),
    ]);

    expect(outcome).toBe(bodyErr);
  });

  it('does not wait indefinitely for iterator.return() after stream cancellation', async () => {
    const ac = new AbortController();
    const ctrl = new StreamController(ac.signal);
    new ReadableStream<Uint8Array>({
      start(rsCtrl) {
        ctrl.attach(rsCtrl);
      },
    });
    const writer = new TextWriter(ctrl);
    let markNextStarted!: () => void;
    const nextStarted = new Promise<void>((resolve) => {
      markNextStarted = resolve;
    });
    const source: AsyncIterable<string> = {
      [Symbol.asyncIterator]() {
        return {
          next: () => {
            markNextStarted();
            return new Promise<IteratorResult<string>>(() => {});
          },
          return: () => new Promise<IteratorResult<string>>(() => {}),
        };
      },
    };
    const consumed = writer.consume(source).then(
      () => 'resolved' as const,
      (err: unknown) => err,
    );
    await nextStarted;
    ac.abort();

    const outcome = await Promise.race([
      consumed,
      new Promise<'timed-out'>((resolve) => setTimeout(() => resolve('timed-out'), 25)),
    ]);

    expect(outcome).toBeInstanceOf(StreamAbortedError);
  });

  it('does not seal telemetry as status 200 when run() throws before first write', async () => {
    const { bridge, onRequestEnd } = makeBridge();
    const ac = new AbortController();
    const ctx: Record<PropertyKey, unknown> = {
      signal: ac.signal,
      set: vi.fn(),
      sendStream: vi.fn(),
      [STREAM_OBSERVER_KEY]: bridge,
    };

    const boom = new Error('pre-write failure');
    await expect(
      runSSEStream(
        ctx as unknown as Parameters<typeof runSSEStream>[0],
        async () => {
          throw boom;
        },
        { heartbeatMs: 25 },
      ),
    ).rejects.toBe(boom);

    await new Promise((r) => setTimeout(r, 60));
    expect(onRequestEnd).not.toHaveBeenCalled();
  });

  it('does not mask non-closed ReadableStream.enqueue errors as StreamAbortedError', async () => {
    const enqueueErr = new TypeError('invalid chunk size');

    const ctrl1 = new StreamController(new AbortController().signal);
    new ReadableStream<Uint8Array>(
      {
        start(rsCtrl) {
          ctrl1.attach(rsCtrl);
        },
      },
      {
        highWaterMark: 1024,
        size() {
          throw enqueueErr;
        },
      },
    );
    await expect(ctrl1.enqueue(new Uint8Array([1, 2, 3]))).rejects.toBe(enqueueErr);

    const ctrl2 = new StreamController(new AbortController().signal);
    new ReadableStream<Uint8Array>(
      {
        start(rsCtrl) {
          ctrl2.attach(rsCtrl);
        },
      },
      {
        highWaterMark: 1024,
        size() {
          throw enqueueErr;
        },
      },
    );
    await expect(ctrl2.enqueueText('hello')).rejects.toBe(enqueueErr);
  });

  it('routes _heartbeatEmit write failures to error/telemetry instead of swallowing', async () => {
    const { bridge, onRequestEnd } = makeBridge();
    const ac = new AbortController();
    const ctrl = new StreamController(ac.signal);
    ctrl.attachTelemetry(bridge);
    const sinkError = vi.fn();
    ctrl.attachSink({
      writeBytes: vi.fn().mockResolvedValue(undefined),
      writeText: vi.fn().mockResolvedValue(undefined),
      close: vi.fn(),
      error: sinkError,
      drive: vi.fn().mockResolvedValue(undefined),
    });

    const hbErr = new Error('heartbeat write failed');
    ctrl.startHeartbeat(15, () => Promise.reject(hbErr));

    await new Promise((r) => setTimeout(r, 50));
    expect(sinkError).toHaveBeenCalledWith(hbErr);
    expect(onRequestEnd).toHaveBeenCalledWith('tok', 500, 0, 0, false, hbErr);
  });

  it('combines BaseWriter.consume() body error and iterator.return() cleanup error with SuppressedError', async () => {
    const ac = new AbortController();
    const ctrl = new StreamController(ac.signal);
    new ReadableStream<Uint8Array>({
      start(rsCtrl) {
        ctrl.attach(rsCtrl);
      },
    });
    const writer = new TextWriter(ctrl);

    const bodyErr = new Error('body iteration failed');
    const cleanupErr = new Error('iterator return failed');

    const badSource: AsyncIterable<string> = {
      [Symbol.asyncIterator]() {
        return {
          async next() {
            throw bodyErr;
          },
          async return() {
            throw cleanupErr;
          },
        };
      },
    };

    let caught: unknown;
    try {
      await writer.consume(badSource);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(SuppressedError);
    const sup = caught as SuppressedError;
    expect(sup.error).toBe(cleanupErr);
    expect(sup.suppressed).toBe(bodyErr);
  });

  it('does not leak an unhandledRejection when iterator.return() rejects late after a body error', async () => {
    const ctrl = new StreamController(new AbortController().signal);
    new ReadableStream<Uint8Array>({
      start(rsCtrl) {
        ctrl.attach(rsCtrl);
      },
    });
    const writer = new TextWriter(ctrl);
    const bodyErr = new Error('body failed before late cleanup rejection');
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      const source: AsyncIterable<string> = {
        [Symbol.asyncIterator]() {
          return {
            next: async () => {
              throw bodyErr;
            },
            return: () =>
              new Promise<IteratorResult<string>>((_, reject) => {
                setTimeout(() => reject(new Error('late return failure')), 15);
              }),
          };
        },
      };

      await expect(writer.consume(source)).rejects.toBe(bodyErr);
      await new Promise((r) => setTimeout(r, 35));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
