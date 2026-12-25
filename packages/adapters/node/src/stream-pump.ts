import { NextRushError, toError } from '@nextrush/errors';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { monotonicNowMs } from '@nextrush/http-codec/time';
import type { ServerResponse } from 'node:http';

const streamProgressMs = new WeakMap<ServerResponse, number>();

/** @internal */
export function recordStreamProgress(res: ServerResponse): void {
  streamProgressMs.set(res, monotonicNowMs());
}

/** @internal */
export function getStreamProgressMs(res: ServerResponse): number {
  return streamProgressMs.get(res) ?? 0;
}

function createStreamAbortedError(): NextRushError {
  const err = new NextRushError('Cannot write to stream: client has disconnected.', {
    code: 'NR_STREAM_ABORTED',
    status: 499,
    severity: 'error',
    retryable: false,
    expose: true,
  });
  err.name = 'StreamAbortedError';
  return err;
}

function waitForDrainOrDisconnect(res: ServerResponse): Promise<void> {
  if (!res.writableNeedDrain && !res.destroyed) {
    return RESOLVED_PROMISE;
  }
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const onDrain = (): void => {
      settle(resolve);
    };
    const onDisconnect = (): void => {
      settle(() => {
        reject(createStreamAbortedError());
      });
    };

    function settle(fn: () => void): void {
      if (settled) return;
      settled = true;
      res.off('drain', onDrain);
      res.off('close', onDisconnect);
      res.off('error', onDisconnect);
      fn();
    }

    res.once('drain', onDrain);
    res.once('close', onDisconnect);
    res.once('error', onDisconnect);
  });
}

export interface NodeStreamSink {
  writeBytes(chunk: Uint8Array): Promise<void>;
  writeText(text: string): Promise<void>;
  close(): void;
  error(err: unknown): void;
  drive(run: () => Promise<void>, onCancel: () => void): Promise<void>;
}

export function createNodeStreamSink(
  res: ServerResponse,
  applyHead: () => void
): NodeStreamSink {
  let committed = false;

  const ensureHead = (): void => {
    if (!committed) {
      committed = true;
      applyHead();
    }
  };

  const write = (chunk: Uint8Array | string): Promise<void> => {
    if (res.destroyed || res.writableEnded) {
      return Promise.reject(createStreamAbortedError());
    }
    ensureHead();
    recordStreamProgress(res);
    return res.write(chunk) ? RESOLVED_PROMISE : waitForDrainOrDisconnect(res);
  };

  return {
    writeBytes: write,
    writeText: write,
    close(): void {
      if (!committed) {
        committed = true;
        applyHead();
      }
      if (!res.destroyed && !res.writableEnded) {
        res.end();
      }
    },
    error(err: unknown): void {
      if (!committed && !res.headersSent) {
        return;
      }
      if (!res.destroyed) {
        res.destroy(toError(err));
      }
    },
    drive(run: () => Promise<void>, onCancel: () => void): Promise<void> {
      const onClose = (): void => {
        if (!res.writableFinished) {
          onCancel();
        }
      };
      res.on('close', onClose);
      return run().finally(() => {
        res.off('close', onClose);
      });
    },
  };
}

export async function pumpWebStreamToRes(
  res: ServerResponse,
  reader: ReadableStreamDefaultReader<Uint8Array>
): Promise<void> {
  const state = { disconnected: false };
  const isClosed = (): boolean => state.disconnected || res.destroyed || res.writableEnded;
  const onClose = (): void => {
    state.disconnected = true;
    void reader.cancel().catch((): undefined => undefined);
  };
  res.on('close', onClose);
  res.on('error', onClose);
  try {
    if (isClosed()) {
      await reader.cancel().catch((): undefined => undefined);
      return;
    }
    for (;;) {
      const { done, value } = await reader.read();
      if (isClosed()) {
        await reader.cancel().catch((): undefined => undefined);
        return;
      }
      if (done) {
        if (!isClosed()) res.end();
        return;
      }
      recordStreamProgress(res);
      if (!res.write(value)) {
        await waitForDrainOrDisconnect(res);
      }
    }
  } catch (err) {
    await reader.cancel().catch((): undefined => undefined);
    throw err;
  } finally {
    res.off('close', onClose);
    res.off('error', onClose);
    reader.releaseLock();
  }
}
