import { EventEmitter } from 'node:events';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  SpscRingBuffer,
  TelemetryWorkerSupervisor,
  computeSpscHeaderBytes,
  createSharedTelemetryHub,
  createTelemetryWorkerRuntime,
  type WorkerLike,
} from '../worker/index';

describe('S2 BIT-03/CHK-03: SpscRingBuffer 3-lane layout, 512MiB wrap & zero-copy drain', () => {
  it('pads headerBytes to >= 192 (3 lanes) and isolates notifyIdx on 3rd lane', () => {
    expect(computeSpscHeaderBytes(0)).toBeGreaterThanOrEqual(192);
    expect(computeSpscHeaderBytes(64)).toBeGreaterThanOrEqual(192);
    expect(computeSpscHeaderBytes(128)).toBeGreaterThanOrEqual(384);

    const ring64 = new SpscRingBuffer({ capacityBytes: 1024, paddingBytes: 64 });
    expect(ring64.headerBytes).toBeGreaterThanOrEqual(192);

    const ring128 = new SpscRingBuffer({ capacityBytes: 1024, paddingBytes: 128 });
    expect(ring128.headerBytes).toBeGreaterThanOrEqual(384);
  });

  it('caps capacityBytes at 512 MiB (0x2000_0000) so cursors remain 31-bit SMIs', () => {
    expect(() => new SpscRingBuffer({ capacityBytes: 0x4000_0000 })).toThrow(RangeError);
  });

  it('wraps writePos and readPos mod 2 * capacityBytes and keeps usedBytes accurate', () => {
    const cap = 64;
    const ring = new SpscRingBuffer({
      capacityBytes: cap,
      paddingBytes: 64,
      maxQueueSize: 16,
      maxQueueBytes: cap,
    });
    const headerI32 = new Int32Array(ring.buffer, 0, ring.headerBytes >>> 2);

    for (let i = 0; i < 40; i++) {
      const msg = new Uint8Array([i & 0xff, (i + 1) & 0xff, (i + 2) & 0xff, (i + 3) & 0xff]);
      expect(ring.push(msg)).toBe(true);
      expect(ring.stats().usedBytes).toBe(8);

      const writePos = Atomics.load(headerI32, 0);
      expect(writePos).toBeGreaterThanOrEqual(0);
      expect(writePos).toBeLessThan(cap * 2);

      const out = ring.pop();
      expect(out).toEqual(msg);
      expect(ring.stats().usedBytes).toBe(0);

      const readPos = Atomics.load(headerI32, 64 >>> 2);
      expect(readPos).toBeGreaterThanOrEqual(0);
      expect(readPos).toBeLessThan(cap * 2);
    }
  });

  it('arms waiterStateIdx only when waiting and skips Atomics.notify when no waiter is armed', async () => {
    const ring = new SpscRingBuffer({ capacityBytes: 1024, paddingBytes: 64, flushBatchSize: 1 });
    const headerI32 = new Int32Array(ring.buffer, 0, ring.headerBytes >>> 2);
    const notifyIdx = 128 >>> 2;

    ring.push(new Uint8Array([1, 2, 3, 4]));
    expect(Atomics.load(headerI32, notifyIdx)).toBe(0);
    expect(ring.pop()).toEqual(new Uint8Array([1, 2, 3, 4]));

    const waitPromise = ring.waitForDataAsync(500);
    ring.push(new Uint8Array([5, 6, 7, 8]));
    expect(await waitPromise).toBe('ok');
    expect(Atomics.load(headerI32, notifyIdx)).toBeGreaterThan(0);
  });

  it('supports zero-copy drainBorrowed and drainDirectSlice with wrap-around scratch fallback', () => {
    const cap = 64;
    const ring = new SpscRingBuffer({
      capacityBytes: cap,
      paddingBytes: 64,
      maxQueueSize: 16,
      maxQueueBytes: cap,
    });

    const p1 = new Uint8Array(24).fill(0xaa);
    expect(ring.push(p1)).toBe(true);
    let directCalls = 0;
    ring.drainDirectSlice(10, (buf, offset, len) => {
      directCalls++;
      expect(buf.buffer).toBe(ring.buffer);
      expect(len).toBe(24);
      expect(buf.subarray(offset, offset + len)).toEqual(p1);
    });
    expect(directCalls).toBe(1);

    const p2 = new Uint8Array(20).fill(0xbb);
    expect(ring.push(p2)).toBe(true);
    let borrowedCalls = 0;
    ring.drainBorrowed(10, (view) => {
      borrowedCalls++;
      expect(view.buffer).toBe(ring.buffer);
      expect(view).toEqual(p2);
    });
    expect(borrowedCalls).toBe(1);

    const p3 = new Uint8Array(28).fill(0xcc);
    expect(ring.push(p3)).toBe(true);
    let wrapCalls = 0;
    ring.drainDirectSlice(10, (buf, offset, len) => {
      wrapCalls++;
      expect(buf.buffer).not.toBe(ring.buffer);
      expect(len).toBe(28);
      expect(buf.subarray(offset, offset + len)).toEqual(p3);
    });
    expect(wrapCalls).toBe(1);
    expect(ring.stats().usedBytes).toBe(0);
  });
});

describe('S2 ERR-07: Supervisor errors, inline hub fallback, sendWithAck & WorkerStats', () => {
  it('captures lastWorkerError and exitCode in SupervisorStatus and onDegradeToInline', () => {
    const workers: (EventEmitter & WorkerLike)[] = [];
    let degradedReason = '';

    const sup = new TelemetryWorkerSupervisor({
      maxRestarts: 0,
      heartbeatTimeoutMs: 5000,
      workerFactory: () => {
        const w = new EventEmitter() as EventEmitter & WorkerLike;
        w.postMessage = () => {};
        w.terminate = async () => 0;
        workers.push(w);
        return w;
      },
      onDegradeToInline: (reason) => {
        degradedReason = reason;
      },
    });

    sup.start();
    workers[0]!.emit('error', new Error('OOM_CRASH'));

    const st = sup.status();
    expect(st.degradedToInline).toBe(true);
    expect(st.lastWorkerError).toBe('OOM_CRASH');
    expect(st.exitCode).toBe(-1);
    expect(degradedReason).toContain('OOM_CRASH');
  });

  it('distinguishes postMessage failure, timeout, and worker-exit pending rejection in flush()', async () => {
    let mode: 'throw' | 'hang' | 'exit' = 'throw';
    const workers: (EventEmitter & WorkerLike)[] = [];

    const sup = new TelemetryWorkerSupervisor({
      maxRestarts: 0,
      heartbeatTimeoutMs: 5000,
      workerFactory: () => {
        const w = new EventEmitter() as EventEmitter & WorkerLike;
        w.postMessage = () => {
          if (mode === 'throw') throw new Error('EPIPE_POST');
        };
        w.terminate = async () => 0;
        workers.push(w);
        return w;
      },
    });

    sup.start();

    const postErr = await sup.flush(50);
    expect(postErr.flushed).toBe(false);
    expect(postErr.errors[0]).toContain('EPIPE_POST');

    mode = 'hang';
    const timeoutErr = await sup.flush(20);
    expect(timeoutErr.flushed).toBe(false);
    expect(timeoutErr.errors[0]).toContain('timed out');

    mode = 'exit';
    const pendingFlush = sup.flush(500);
    workers[0]!.emit('exit', 137);
    const exitRes = await pendingFlush;
    expect(exitRes.flushed).toBe(false);
    expect(exitRes.errors.length).toBeGreaterThan(0);
    expect(sup.status().exitCode).toBe(137);
  });

  it('drains SpscRingBuffer inline inside SharedTelemetryHub when degradedToInline is true', async () => {
    const workers: (EventEmitter & WorkerLike)[] = [];
    const delivered: string[] = [];

    const hub = createSharedTelemetryHub({
      maxRestarts: 0,
      heartbeatTimeoutMs: 5000,
      defaultRingBytes: 4096,
      sinks: [
        {
          onSpan(span) {
            delivered.push(span.name);
          },
        },
      ],
      workerFactory: () => {
        const w = new EventEmitter() as EventEmitter & WorkerLike;
        w.postMessage = () => {};
        w.terminate = async () => 0;
        workers.push(w);
        return w;
      },
    });

    hub.start();
    const ch = hub.registerWorker(1);

    workers[0]!.emit('exit', 1);
    expect(hub.stats().supervisor.degradedToInline).toBe(true);

    const enc = new TextEncoder();
    ch.ring.push(
      enc.encode(
        JSON.stringify({
          traceId: '0123456789abcdef0123456789abcdef',
          spanId: '1122334455667788',
          name: 'inline-fallback-span',
          kind: 'SERVER',
          startTimeMs: 1,
          durationMs: 2,
          statusCode: 200,
        }),
      ),
    );
    ch.ring.flush();

    const flushRes = await hub.flush(100);
    expect(flushRes.flushed).toBe(true);
    expect(flushRes.processed).toBe(1);
    expect(delivered).toEqual(['inline-fallback-span']);
  });

  it('tracks decodeErrors and workerSinkErrors in WorkerStats and includes them in metrics-response', async () => {
    const posted: unknown[] = [];
    const rt = createTelemetryWorkerRuntime(
      {
        postMessage: (val) => posted.push(val),
      },
      {
        heartbeatIntervalMs: 5000,
        sinks: [
          {
            onSpan() {
              throw new Error('sink-boom');
            },
          },
        ],
      },
    );

    const ring = new SpscRingBuffer({ capacityBytes: 2048, flushBatchSize: 1 });
    const enc = new TextEncoder();
    ring.push(enc.encode('not-valid-json'));
    ring.push(
      enc.encode(
        JSON.stringify({
          traceId: '0123456789abcdef0123456789abcdef',
          spanId: '1122334455667788',
          name: '/ok',
          kind: 'SERVER',
          startTimeMs: 1,
          durationMs: 1,
          statusCode: 200,
        }),
      ),
    );

    await rt.handleMessage({
      type: 'register-ring',
      workerId: 1,
      ringBuffer: ring.buffer,
      capacityBytes: 2048,
      paddingBytes: ring.paddingBytes,
    });

    expect(rt.drainAll()).toBe(2);
    expect(rt.stats()).toEqual({ decodeErrors: 1, workerSinkErrors: 1 });

    await rt.handleMessage({ type: 'metrics-request', requestId: 42, compressGzip: true });
    const resp = posted.find((m) => (m as { requestId?: number }).requestId === 42) as {
      payload: Uint8Array;
    };
    const decoded = JSON.parse(new TextDecoder().decode(gunzipSync(resp.payload)));
    expect(decoded.workerStats).toEqual({ decodeErrors: 1, workerSinkErrors: 1 });
    rt.stop();
  });
});
