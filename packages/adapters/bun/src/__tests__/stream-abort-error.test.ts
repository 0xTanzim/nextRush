import { isNextRushError, NextRushError, toErrorEnvelope } from '@nextrush/errors';
import { STREAM_SINK_KEY } from '@nextrush/stream';
import { describe, expect, it, vi } from 'vitest';

const EXPECTED_ENVELOPE = {
  schema: 'nextrush.error.v1',
  error: 'StreamAbortedError',
  message: 'Cannot write to stream: client has disconnected.',
  code: 'NR_STREAM_ABORTED',
  status: 499,
  severity: 'error',
  retryable: false,
};

function assertCanonicalAbortError(
  err: unknown,
  nextRushErrorCtor: typeof NextRushError
): void {
  expect(err).toBeInstanceOf(Error);
  expect(err).toBeInstanceOf(nextRushErrorCtor);
  expect(isNextRushError(err)).toBe(true);
  const nr = err as NextRushError;
  expect(nr.name).toBe('StreamAbortedError');
  expect(nr.code).toBe('NR_STREAM_ABORTED');
  expect(nr.status).toBe(499);
  expect(nr.severity).toBe('error');
  expect(nr.retryable).toBe(false);
  expect(nr.expose).toBe(true);
  expect(toErrorEnvelope(err)).toEqual(EXPECTED_ENVELOPE);
}

interface MockDirectSource {
  pull?: (ctrl: {
    write: (chunk: Uint8Array) => number | Promise<number | undefined> | undefined;
    close: (err?: unknown) => void;
  }) => Promise<void>;
  cancel?: () => void;
}

describe('Bun direct stream abort errors', () => {
  it('rejects queued waiters and subsequent writes with canonical NR_STREAM_ABORTED NextRushError after cancel()', async () => {
    const originalReadableStream = globalThis.ReadableStream;
    const originalBun = (globalThis as Record<string, unknown>).Bun;
    let capturedSource: MockDirectSource | undefined;

    class MockDirectReadableStream {
      constructor(source: MockDirectSource) {
        capturedSource = source;
      }
    }

    if (originalBun === undefined) (globalThis as Record<string, unknown>).Bun = {};
    globalThis.ReadableStream = MockDirectReadableStream as unknown as typeof ReadableStream;
    try {
      vi.resetModules();
      const { NextRushError: FreshNextRushError } = await import('@nextrush/errors');
      const { BunContext: FreshBunContext } = await import('../context');
      const ctx = new FreshBunContext(new Request('http://localhost/abort-cancel'));
      const sink = (ctx as unknown as Record<symbol, () => {
        writeBytes(bytes: Uint8Array): Promise<void>;
        writeText(text: string): Promise<void>;
      }>)[STREAM_SINK_KEY]!();

      const first = sink.writeBytes(new Uint8Array(1024 * 1024));
      const queuedWaiter = sink.writeBytes(new Uint8Array(1024));
      capturedSource!.cancel!();

      await first;

      let waiterErr: unknown;
      try {
        await queuedWaiter;
      } catch (err) {
        waiterErr = err;
      }
      assertCanonicalAbortError(waiterErr, FreshNextRushError);

      let postCancelBytesErr: unknown;
      try {
        await sink.writeBytes(new Uint8Array([1]));
      } catch (err) {
        postCancelBytesErr = err;
      }
      assertCanonicalAbortError(postCancelBytesErr, FreshNextRushError);

      let postCancelTextErr: unknown;
      try {
        await sink.writeText('late');
      } catch (err) {
        postCancelTextErr = err;
      }
      assertCanonicalAbortError(postCancelTextErr, FreshNextRushError);
    } finally {
      globalThis.ReadableStream = originalReadableStream;
      if (originalBun === undefined) delete (globalThis as Record<string, unknown>).Bun;
      vi.resetModules();
    }
  });

  it('rejects first write with canonical NR_STREAM_ABORTED NextRushError when sendStream cancels synchronously', async () => {
    const originalReadableStream = globalThis.ReadableStream;
    const originalBun = (globalThis as Record<string, unknown>).Bun;
    let capturedSource: MockDirectSource | undefined;

    class MockDirectReadableStream {
      constructor(source: MockDirectSource) {
        capturedSource = source;
      }
    }

    if (originalBun === undefined) (globalThis as Record<string, unknown>).Bun = {};
    globalThis.ReadableStream = MockDirectReadableStream as unknown as typeof ReadableStream;
    try {
      vi.resetModules();
      const { NextRushError: FreshNextRushError } = await import('@nextrush/errors');
      const { BunContext: FreshBunContext } = await import('../context');
      const originalSendStream = FreshBunContext.prototype.sendStream;
      FreshBunContext.prototype.sendStream = () => {
        capturedSource!.cancel!();
        return Promise.resolve();
      };
      try {
        const ctx = new FreshBunContext(new Request('http://localhost/abort-sync'));
        const sink = (ctx as unknown as Record<symbol, () => {
          writeBytes(bytes: Uint8Array): Promise<void>;
        }>)[STREAM_SINK_KEY]!();

        let syncAbortErr: unknown;
        try {
          await sink.writeBytes(new Uint8Array([42]));
        } catch (err) {
          syncAbortErr = err;
        }
        assertCanonicalAbortError(syncAbortErr, FreshNextRushError);
      } finally {
        FreshBunContext.prototype.sendStream = originalSendStream;
      }
    } finally {
      globalThis.ReadableStream = originalReadableStream;
      if (originalBun === undefined) delete (globalThis as Record<string, unknown>).Bun;
      vi.resetModules();
    }
  });
});
