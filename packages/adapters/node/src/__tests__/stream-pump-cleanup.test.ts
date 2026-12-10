import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { pumpWebStreamToRes } from '../stream-pump';

class MockServerResponse extends EventEmitter {
  destroyed = false;
  writableEnded = false;
  writableFinished = false;
  headersSent = true;
  private backpressure: boolean;

  constructor(backpressure = false) {
    super();
    this.backpressure = backpressure;
  }

  write(): boolean {
    if (this.backpressure) {
      this.backpressure = false;
      queueMicrotask(() => this.emit('drain'));
      return false;
    }
    return true;
  }

  end(): this {
    this.writableEnded = true;
    this.writableFinished = true;
    return this;
  }

  destroy(): this {
    this.destroyed = true;
    return this;
  }
}

describe('stream-pump listener cleanup', () => {
  it('detaches close/drain listeners after stream completion with backpressure', async () => {
    const res = new MockServerResponse(true);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.enqueue(new Uint8Array([4, 5]));
        controller.close();
      },
    });

    await pumpWebStreamToRes(res as unknown as ServerResponse, stream.getReader());

    expect(res.writableEnded).toBe(true);
    expect(res.listenerCount('close')).toBe(0);
    expect(res.listenerCount('drain')).toBe(0);
    expect(res.listenerCount('error')).toBe(0);
  });

  it('detaches all socket listeners when the client disconnects mid-stream', async () => {
    const res = new MockServerResponse(false);
    let canceled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull() {
        return new Promise(() => {
        });
      },
      cancel() {
        canceled = true;
      },
    });

    const pumping = pumpWebStreamToRes(res as unknown as ServerResponse, stream.getReader());
    queueMicrotask(() => {
      res.emit('close');
    });

    await pumping;

    expect(canceled).toBe(true);
    expect(res.listenerCount('close')).toBe(0);
    expect(res.listenerCount('drain')).toBe(0);
    expect(res.listenerCount('error')).toBe(0);
  });

  it('cancels the upstream reader immediately when the response is already destroyed before pumping', async () => {
    const res = new MockServerResponse(false);
    res.destroyed = true;
    let canceled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull() {
        return new Promise(() => {
        });
      },
      cancel() {
        canceled = true;
      },
    });

    await pumpWebStreamToRes(res as unknown as ServerResponse, stream.getReader());

    expect(canceled).toBe(true);
    expect(res.listenerCount('close')).toBe(0);
  });
});
