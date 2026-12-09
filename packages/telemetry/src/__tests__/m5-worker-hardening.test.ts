import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import {
  BoundedSlabPool,
  SpscRingBuffer,
  TelemetryWorkerSupervisor,
  createSharedTelemetryHub,
  createTelemetryWorkerRuntime,
  postPayloadWithTransfer,
} from '../worker/index';

describe('M5 Adversarial: SPSC Crash-Safe Drain, Supervisor Zombie Race, Slab Lease & Worker Drain', () => {
  it('commits SpscRingBuffer readPos atomics even when onMessage throws mid-batch', () => {
    const ring = new SpscRingBuffer({ capacityBytes: 1024, flushBatchSize: 1 });
    ring.push(new Uint8Array([1, 2, 3, 4]));
    ring.push(new Uint8Array([5, 6, 7, 8]));

    let calls = 0;
    expect(() =>
      ring.drain(10, () => {
        calls++;
        if (calls === 2) throw new Error('sink-boom');
      }),
    ).toThrow('sink-boom');

    // Both frames were read and pointer must advance cleanly instead of leaking ring capacity
    expect(ring.stats().queuedItems).toBe(0);
    expect(ring.stats().usedBytes).toBe(0);
  });

  it('ignores stale terminated worker exit events after respawn in TelemetryWorkerSupervisor', () => {
    const workers: (EventEmitter & { postMessage(): void; terminate(): Promise<number> })[] = [];
    let restarts = 0;
    const sup = new TelemetryWorkerSupervisor({
      workerFactory: () => {
        const w = new EventEmitter() as EventEmitter & { postMessage(): void; terminate(): Promise<number> };
        w.postMessage = () => {};
        w.terminate = async () => 0;
        workers.push(w);
        return w;
      },
      baseBackoffMs: 10,
      heartbeatTimeoutMs: 10_000,
      maxRestarts: 2,
      onRestart: () => {
        restarts++;
      },
    });
    sup.start();
    const w1 = workers[0]!;
    // Simulate w1 crash -> schedules w2 respawn
    w1.emit('error', new Error('crash-1'));
    return new Promise<void>((resolve) => {
      setTimeout(async () => {
        expect(workers.length).toBe(2);
        // Now w1 emits delayed 'exit' after w2 is already active: must NOT kill/null out w2!
        w1.emit('exit', 1);
        expect(sup.status().running).toBe(true);
        expect(restarts).toBe(1);
        await sup.shutdown(200);
        resolve();
      }, 40);
    });
  });

  it('releases Borrowed SlabLease when postPayloadWithTransfer falls back to copy (>32KiB subarray)', () => {
    const pool = new BoundedSlabPool({ maxItems: 1, slabBytes: 65_536, maxBytes: 65_536 });
    const lease = pool.tryAcquire(40_000)!;
    expect(lease).toBeDefined();
    const slice = lease.borrow(40_000);
    const posted: unknown[] = [];
    const port = {
      postMessage(msg: unknown) {
        posted.push(msg);
      },
    };
    const transferred = postPayloadWithTransfer(port, slice, {}, lease);
    expect(transferred).toBe(true);
    // Pool must NOT leak the lease on subarray copy fallback!
    const reacquired = pool.tryAcquire(40_000);
    expect(reacquired).toBeDefined();
    reacquired?.release();
  });

  it('isolates sink exceptions inside worker-entry drainAll so remaining rings drain and timer stays alive', () => {
    const port = new EventEmitter() as unknown as {
      on: EventEmitter['on'];
      off: EventEmitter['off'];
      postMessage: (m: unknown) => void;
    };
    const posted: unknown[] = [];
    port.postMessage = (m) => posted.push(m);

    const ring1 = new SpscRingBuffer({ capacityBytes: 4096, flushBatchSize: 1 });
    const ring2 = new SpscRingBuffer({ capacityBytes: 4096, flushBatchSize: 1 });
    const payload = new TextEncoder().encode(
      JSON.stringify({
        traceId: '0123456789abcdef0123456789abcdef',
        spanId: '1122334455667788',
        name: '/x',
        kind: 'SERVER',
        startTimeMs: 1,
        durationMs: 1,
        statusCode: 200,
      }),
    );
    ring1.push(payload);
    ring2.push(payload);

    let decodedCount = 0;
    const rt = createTelemetryWorkerRuntime(port, {
      sinks: [
        {
          onSpan() {
            decodedCount++;
            if (decodedCount === 1) throw new Error('sink-crash');
          },
        },
      ],
    });

    rt.handleMessage({ type: 'register-ring', workerId: 1, ringBuffer: ring1.buffer, capacityBytes: 4096, paddingBytes: 64 });
    rt.handleMessage({ type: 'register-ring', workerId: 2, ringBuffer: ring2.buffer, capacityBytes: 4096, paddingBytes: 64 });

    expect(() => rt.drainAll()).not.toThrow();
    expect(decodedCount).toBe(2);
    rt.stop();
  });

  it('rejects invalid capacityBytes in createSharedTelemetryHub before allocating SharedArrayBuffer', () => {
    const hub = createSharedTelemetryHub({ workerFactory: () => new EventEmitter() as never });
    expect(() => hub.registerWorker(undefined, { capacityBytes: 1000 })).toThrow(RangeError);
  });
});
