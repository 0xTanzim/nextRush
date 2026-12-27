import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import { isNextRushError, NextRushError, toErrorEnvelope } from '@nextrush/errors';
import { describe, expect, it } from 'vitest';
import { createNodeStreamSink, pumpWebStreamToRes } from '../stream-pump';

const EXPECTED_ENVELOPE = {
  schema: 'nextrush.error.v1',
  error: 'StreamAbortedError',
  message: 'Cannot write to stream: client has disconnected.',
  code: 'NR_STREAM_ABORTED',
  status: 499,
  severity: 'error',
  retryable: false,
};

function assertCanonicalAbortError(err: unknown): void {
  expect(err).toBeInstanceOf(Error);
  expect(err).toBeInstanceOf(NextRushError);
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

class MockRes extends EventEmitter {
  destroyed = false;
  writableEnded = false;
  writableFinished = false;
  writableNeedDrain = false;
  headersSent = true;
  private backpressure = false;

  constructor(backpressure = false) {
    super();
    this.backpressure = backpressure;
  }

  write(): boolean {
    if (this.backpressure) {
      this.writableNeedDrain = true;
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

describe('node stream-pump abort errors', () => {
  it('rejects writeBytes on a destroyed response with canonical NR_STREAM_ABORTED NextRushError', async () => {
    const res = new MockRes();
    res.destroyed = true;
    const sink = createNodeStreamSink(res as unknown as ServerResponse, () => {});

    let caught: unknown;
    try {
      await sink.writeBytes(new Uint8Array([1, 2]));
    } catch (err) {
      caught = err;
    }
    assertCanonicalAbortError(caught);
  });

  it('rejects writeText on an ended response with canonical NR_STREAM_ABORTED NextRushError', async () => {
    const res = new MockRes();
    res.writableEnded = true;
    const sink = createNodeStreamSink(res as unknown as ServerResponse, () => {});

    let caught: unknown;
    try {
      await sink.writeText('after end');
    } catch (err) {
      caught = err;
    }
    assertCanonicalAbortError(caught);
  });

  it('rejects a backpressured write when the response closes before drain', async () => {
    const res = new MockRes(true);
    const sink = createNodeStreamSink(res as unknown as ServerResponse, () => {});

    const pending = sink.writeBytes(new Uint8Array([1]));
    queueMicrotask(() => {
      res.destroyed = true;
      res.emit('close');
    });

    let caught: unknown;
    try {
      await pending;
    } catch (err) {
      caught = err;
    }
    assertCanonicalAbortError(caught);
  });

  it('rejects a backpressured write when the response errors before drain', async () => {
    const res = new MockRes(true);
    const sink = createNodeStreamSink(res as unknown as ServerResponse, () => {});

    const pending = sink.writeText('hello');
    queueMicrotask(() => {
      res.emit('error', new Error('socket reset'));
    });

    let caught: unknown;
    try {
      await pending;
    } catch (err) {
      caught = err;
    }
    assertCanonicalAbortError(caught);
  });

  it('rejects pumpWebStreamToRes with canonical NR_STREAM_ABORTED error when backpressure write disconnects', async () => {
    const res = new MockRes(true);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.close();
      },
    });

    const pumping = pumpWebStreamToRes(res as unknown as ServerResponse, stream.getReader());
    queueMicrotask(() => {
      res.emit('error', new Error('peer reset'));
    });

    let caught: unknown;
    try {
      await pumping;
    } catch (err) {
      caught = err;
    }
    assertCanonicalAbortError(caught);
  });
});
