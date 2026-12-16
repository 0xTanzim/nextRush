import { describe, expect, it, vi } from 'vitest';
import { StreamAbortedError } from '../errors';
import { StreamController } from '../stream-controller';

function fakeController(thrown: unknown): ReadableStreamDefaultController<Uint8Array> {
  return {
    desiredSize: 1,
    enqueue(): void {
      throw thrown;
    },
    error: vi.fn(),
    close: vi.fn(),
  } as unknown as ReadableStreamDefaultController<Uint8Array>;
}

describe('stream write failures sanitize non-Error throws from the underlying controller', () => {
  it('rejects with the sanitized fallback message when enqueue throws a non-Error object', async () => {
    const controller = new StreamController(new AbortController().signal);
    controller.attach(fakeController({ secret: 'raw payload' }));
    const rejection = controller.enqueue(new Uint8Array([1]));
    await expect(rejection).rejects.toBeInstanceOf(Error);
    await expect(rejection).rejects.toThrow('Stream write failed');
  });

  it('preserves a thrown string as the rejection Error message', async () => {
    const controller = new StreamController(new AbortController().signal);
    controller.attach(fakeController('sink string boom'));
    await expect(controller.enqueue(new Uint8Array([1]))).rejects.toThrow('sink string boom');
  });

  it('passes a thrown Error instance through by identity', async () => {
    const sentinel = new TypeError('enqueue type failure');
    const controller = new StreamController(new AbortController().signal);
    controller.attach(fakeController(sentinel));
    await expect(controller.enqueue(new Uint8Array([1]))).rejects.toBe(sentinel);
  });

  it('rejects writes with StreamAbortedError after the real stream was errored with a non-Error', async () => {
    let rsController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(ctrl) {
        rsController = ctrl;
      },
    });
    const controller = new StreamController(new AbortController().signal);
    controller.attach(rsController!);
    rsController!.error({ raw: 1 });
    await expect(controller.enqueue(new Uint8Array([1]))).rejects.toBeInstanceOf(StreamAbortedError);
    await stream.cancel().catch(() => undefined);
  });
});
