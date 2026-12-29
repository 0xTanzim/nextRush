import type { Context } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createTraceStreamHub } from '../core/trace-stream';

async function openTraceStream(signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  const hub = createTraceStreamHub({ ringSize: 16, maxClients: 4 });
  const handler = hub.handler({
    authorize: () => true,
    allowUnauthenticatedInProduction: true,
  });

  let captured: ReadableStream<Uint8Array> | undefined;
  const ctx = {
    method: 'GET',
    path: '/_nextrush/traces/stream',
    headers: {},
    query: {},
    params: {},
    status: 200,
    signal,
    get() {
      return undefined;
    },
    set() {},
    json() {},
    send() {},
    async sendStream(stream: ReadableStream<Uint8Array>) {
      captured = stream;
    },
  } as unknown as Context;

  await handler(ctx, async () => {});
  if (!captured) throw new Error('trace stream handler did not call sendStream');
  return captured;
}

describe('/_nextrush/traces/stream SSE abort cleanup', () => {
  it('closes the stream controller cleanly when ctx.signal aborts mid-stream', async () => {
    const controller = new AbortController();
    const stream = await openTraceStream(controller.signal);
    const reader = stream.getReader();

    const pending = reader.read();
    controller.abort();

    const result = await Promise.race([
      pending,
      new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 200)),
    ]);
    expect(result).toEqual({ done: true, value: undefined });
  });

  it('closes the stream controller cleanly when entering with an already-aborted ctx.signal', async () => {
    const controller = new AbortController();
    controller.abort();
    const stream = await openTraceStream(controller.signal);
    const reader = stream.getReader();

    const result = await Promise.race([
      reader.read(),
      new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 200)),
    ]);
    expect(result).toEqual({ done: true, value: undefined });
  });
});
