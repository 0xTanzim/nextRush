import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { NodeContext } from '../context';
import { pumpWebStreamToRes } from '../stream-pump';

describe('NodeContext disconnect signal lifecycle', () => {
  it('keeps the response close listener after a completed request closes', () => {
    const req = Object.assign(new EventEmitter(), { method: 'GET', url: '/', complete: true });
    const res = Object.assign(new EventEmitter(), { writableFinished: false, writableEnded: false });
    const ctx = new NodeContext(req as IncomingMessage, res as ServerResponse);
    const signal = ctx.signal;

    req.emit('close');
    expect(signal.aborted).toBe(false);
    expect(res.listenerCount('close')).toBe(1);

    res.emit('close');
    expect(signal.aborted).toBe(true);
    expect(res.listenerCount('close')).toBe(0);
  });

  it('releases the reader and skips response writes after client disconnect', async () => {
    const req = Object.assign(new EventEmitter(), { method: 'GET', url: '/', complete: true });
    let writes = 0;
    const res = Object.assign(new EventEmitter(), {
      destroyed: false,
      writableEnded: false,
      writableFinished: false,
      write: () => {
        writes += 1;
        return true;
      },
      end: () => {
        res.writableEnded = true;
      },
    });
    let releasePull!: () => void;
    const stream = new ReadableStream<Uint8Array>({
      pull() {
        return new Promise<void>((resolve) => {
          releasePull = resolve;
        });
      },
    });
    const reader = stream.getReader();
    const pumping = pumpWebStreamToRes(res as unknown as ServerResponse, reader);

    await Promise.resolve();
    res.destroyed = true;
    res.emit('close');
    releasePull();
    await pumping;

    expect(res.writableEnded).toBe(false);
    expect(writes).toBe(0);
    await expect(reader.read()).rejects.toThrow(TypeError);
  });
});
