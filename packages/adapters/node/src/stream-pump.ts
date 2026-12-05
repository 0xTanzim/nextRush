/**
 * @nextrush/adapter-node - Stream Drain & Pump Helpers
 *
 * Extracted from `context.ts` to keep `NodeContext` cohesive while preserving
 * abort-safe backpressure handling on disconnect.
 *
 * @packageDocumentation
 * @internal
 */

import { StreamAbortedError } from '@nextrush/stream';
import { RESOLVED_PROMISE } from '@nextrush/types';
import type { ServerResponse } from 'node:http';

function toNodeError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err), { cause: err });
}

/** Wait for `res` to drain, settling early on socket disconnect or error. */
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
        reject(new StreamAbortedError());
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

/** Create a direct `ServerResponse` push sink bypassing Web `ReadableStream` overhead. */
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
      return Promise.reject(new StreamAbortedError());
    }
    ensureHead();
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
        res.destroy(toNodeError(err));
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

/** Pump a Web `ReadableStream` into a Node `ServerResponse` with backpressure and cancel-on-close. */
export async function pumpWebStreamToRes(
  res: ServerResponse,
  reader: ReadableStreamDefaultReader<Uint8Array>
): Promise<void> {
  const onClose = (): void => {
    void reader.cancel().catch((): undefined => undefined);
  };
  res.on('close', onClose);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        res.end();
        return;
      }
      if (!res.write(value)) {
        await waitForDrainOrDisconnect(res);
      }
    }
  } finally {
    res.off('close', onClose);
  }
}
