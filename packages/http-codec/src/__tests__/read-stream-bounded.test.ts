import { describe, expect, it, vi } from 'vitest';
import { readStreamBounded } from '../text';

const overLimit = (limit: number, actual: number): Error => new Error(`${limit}:${actual}`);

describe('bounded Web stream reading', () => {
  it('returns an empty array for an empty stream', async () => {
    const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } });
    await expect(readStreamBounded(stream, 4, overLimit)).resolves.toEqual(new Uint8Array());
  });

  it('returns the original single chunk', async () => {
    const chunk = new Uint8Array([1, 2]);
    const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(chunk); controller.close(); } });
    await expect(readStreamBounded(stream, 2, overLimit)).resolves.toBe(chunk);
  });

  it('joins multiple chunks and accepts the exact limit', async () => {
    const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array([1])); controller.enqueue(new Uint8Array([2, 3])); controller.close(); } });
    await expect(readStreamBounded(stream, 3, overLimit)).resolves.toEqual(new Uint8Array([1, 2, 3]));
  });

  it('cancels an overflowing stream and reports the observed size', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(new Uint8Array(3)); }, cancel });
    await expect(readStreamBounded(stream, 2, overLimit)).rejects.toThrow('2:3');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('releases the reader lock after a stream error', async () => {
    const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.error(new Error('read failed')); } });
    await expect(readStreamBounded(stream, 2, overLimit)).rejects.toThrow('read failed');
    expect(stream.locked).toBe(false);
  });

  it.each([Number.NaN, -1, Number.POSITIVE_INFINITY])(
    'rejects invalid maxBytes %s before acquiring a reader',
    async (badLimit) => {
      const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } });
      const getReaderSpy = vi.spyOn(stream, 'getReader');
      await expect(readStreamBounded(stream, badLimit, overLimit)).rejects.toThrow(RangeError);
      expect(getReaderSpy).not.toHaveBeenCalled();
      expect(stream.locked).toBe(false);
    },
  );

  it('rejects non-Uint8Array chunks such as DataView and cancels the stream', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream({
      pull(controller) {
        controller.enqueue(new DataView(new ArrayBuffer(4)));
      },
      cancel,
    }) as unknown as ReadableStream<Uint8Array>;
    await expect(readStreamBounded(stream, 16, overLimit)).rejects.toThrow(TypeError);
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
  });
});
