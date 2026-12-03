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

/** Wait for `res` to drain, settling early on socket disconnect or error. */
export function waitForDrainOrDisconnect(res: ServerResponse): Promise<void> {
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
