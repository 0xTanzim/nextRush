import { isNextRushError, NextRushError, toErrorEnvelope } from '@nextrush/errors';
import { describe, expect, it } from 'vitest';
import { StreamAbortedError } from '../errors';
import { StreamController } from '../stream-controller';

describe('StreamAbortedError canonical error envelope', () => {
  it('constructs a NextRushError with NR_STREAM_ABORTED contract fields and nextrush.error.v1 envelope', () => {
    const err = new StreamAbortedError();

    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(NextRushError);
    expect(err).toBeInstanceOf(StreamAbortedError);
    expect(isNextRushError(err)).toBe(true);
    expect(err.name).toBe('StreamAbortedError');
    expect(err.code).toBe('NR_STREAM_ABORTED');
    expect(err.status).toBe(499);
    expect(err.severity).toBe('error');
    expect(err.retryable).toBe(false);
    expect(err.expose).toBe(true);
    expect(err.message).toBe('Cannot write to stream: client has disconnected.');

    const expectedEnvelope = {
      schema: 'nextrush.error.v1',
      error: 'StreamAbortedError',
      message: 'Cannot write to stream: client has disconnected.',
      code: 'NR_STREAM_ABORTED',
      status: 499,
      severity: 'error',
      retryable: false,
    };

    expect(err.toJSON()).toEqual(expectedEnvelope);
    expect(toErrorEnvelope(err)).toEqual(expectedEnvelope);
    expect(toErrorEnvelope(err, { isProduction: true })).toEqual(expectedEnvelope);
  });

  it('rejects writes to an aborted StreamController with the canonical NR_STREAM_ABORTED envelope', async () => {
    const ac = new AbortController();
    ac.abort();
    const controller = new StreamController(ac.signal);

    let caught: unknown;
    try {
      await controller.enqueue(new Uint8Array([1]));
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(StreamAbortedError);
    expect(caught).toBeInstanceOf(NextRushError);
    expect(isNextRushError(caught)).toBe(true);
    expect(toErrorEnvelope(caught)).toEqual({
      schema: 'nextrush.error.v1',
      error: 'StreamAbortedError',
      message: 'Cannot write to stream: client has disconnected.',
      code: 'NR_STREAM_ABORTED',
      status: 499,
      severity: 'error',
      retryable: false,
    });
  });

  it('matches adapter-constructed NextRushError with code NR_STREAM_ABORTED via instanceof StreamAbortedError', () => {
    const adapterErr = new NextRushError('Stream aborted', {
      code: 'NR_STREAM_ABORTED',
      status: 499,
      severity: 'error',
      retryable: false,
      expose: true,
    });
    adapterErr.name = 'StreamAbortedError';

    expect(adapterErr).toBeInstanceOf(StreamAbortedError);
    expect(adapterErr).toBeInstanceOf(NextRushError);
    expect(isNextRushError(adapterErr)).toBe(true);

    const otherErr = new NextRushError('Other', { code: 'OTHER_ERR', status: 500 });
    expect(otherErr).not.toBeInstanceOf(StreamAbortedError);
  });
});
