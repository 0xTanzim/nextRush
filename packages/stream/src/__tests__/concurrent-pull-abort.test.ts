import { describe, expect, it } from 'vitest';
import { StreamAbortedError } from '../errors';
import { StreamController } from '../stream-controller';

describe('StreamController concurrent pull waiters', () => {
  it('settles all concurrent enqueueText waiters when aborted', async () => {
    const ac = new AbortController();
    const ctrl = new StreamController(ac.signal);
    const stream = new ReadableStream<Uint8Array>(
      {
        start(c) {
          ctrl.attach(c);
        },
        pull() {
          ctrl.onPull();
        },
        cancel() {
          ctrl.close();
        },
      },
      { highWaterMark: 0 }
    );

    expect(stream).toBeDefined();

    // Fill initial pull demand if any, then queue 4 concurrent writes that hit backpressure
    const writes = [
      ctrl.enqueueText('chunk-1'),
      ctrl.enqueueText('chunk-2'),
      ctrl.enqueueText('chunk-3'),
      ctrl.enqueueText('chunk-4'),
    ];

    // Give microtasks a tick to park all 4 in _waitForPull
    await new Promise((r) => setTimeout(r, 15));
    ac.abort();

    const settled = await Promise.race([
      Promise.allSettled(writes),
      new Promise<'TIMEOUT'>((r) => setTimeout(() => r('TIMEOUT'), 250)),
    ]);

    expect(settled).not.toBe('TIMEOUT');
    if (settled !== 'TIMEOUT') {
      expect(settled).toHaveLength(4);
      for (const s of settled) {
        expect(s.status).toBe('rejected');
        if (s.status === 'rejected') {
          expect(s.reason).toBeInstanceOf(StreamAbortedError);
        }
      }
    }
  });

  it('settles all concurrent enqueueText waiters when closed', async () => {
    const ac = new AbortController();
    const ctrl = new StreamController(ac.signal);
    new ReadableStream<Uint8Array>(
      {
        start(c) {
          ctrl.attach(c);
        },
        pull() {
          ctrl.onPull();
        },
        cancel() {
          ctrl.close();
        },
      },
      { highWaterMark: 0 }
    );

    const writes = [
      ctrl.enqueueText('a'),
      ctrl.enqueueText('b'),
      ctrl.enqueueText('c'),
    ];

    await new Promise((r) => setTimeout(r, 15));
    ctrl.close();

    const settled = await Promise.race([
      Promise.allSettled(writes),
      new Promise<'TIMEOUT'>((r) => setTimeout(() => r('TIMEOUT'), 250)),
    ]);

    expect(settled).not.toBe('TIMEOUT');
    if (settled !== 'TIMEOUT') {
      expect(settled).toHaveLength(3);
      for (const s of settled) {
        expect(s.status).toBe('rejected');
      }
    }
  });
});
