import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MessageChannel, Worker } from 'node:worker_threads';
import type { RuntimeCapabilities } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';

import type { TelemetrySink } from '../core/types';
import {
  BoundedSlabPool,
  SpscRingBuffer,
  TRANSFERABLE_THRESHOLD_BYTES,
  TelemetryWorkerSupervisor,
  createSharedTelemetryHub,
  createTelemetryWorkerRuntime,
  parseCgroupCpuMax,
  parseCgroupCpuStat,
  parseCgroupInt,
  parseSmapsRollup,
  postPayloadWithTransfer,
  readCgroupAndMemoryStats,
  readCgroupAndMemoryStatsSync,
  resolveTransportMode,
  type WorkerLike,
} from '../worker';

const FULL_CAPS: RuntimeCapabilities = {
  nodeStreams: true,
  webStreams: true,
  fileSystem: true,
  webSocket: true,
  fetch: true,
  cryptoSubtle: true,
  workers: true,
  secureServing: true,
  http2: true,
  rawRequestTarget: true,
  sharedArrayBuffer: true,
  diagnosticsChannel: true,
  eventLoopDelay: true,
  v8Profiler: true,
  jscProfiler: false,
  denoMemory: false,
  nativeOtelEnv: false,
  highResMonotonicClock: true,
};

describe('cgroup v2 & smaps_rollup reader', () => {
  it('parses valid cgroup v2 and smaps_rollup files from disk and falls back gracefully when missing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nr-cgroup-'));
    try {
      writeFileSync(join(dir, 'memory.max'), '1073741824\n');
      writeFileSync(join(dir, 'memory.current'), '268435456\n');
      writeFileSync(join(dir, 'cpu.max'), '250000 100000\n');
      writeFileSync(
        join(dir, 'cpu.stat'),
        'usage_usec 99999\nnr_periods 100\nnr_throttled 7\nthrottled_usec 42000\n',
      );
      const smapsPath = join(dir, 'smaps_rollup');
      writeFileSync(
        smapsPath,
        '00400000-7fff0000 ---p 00000000 00:00 0\nPss:               24576 kB\nPrivate_Dirty:     16384 kB\nShared_Clean:       8192 kB\n',
      );

      const asyncSnap = await readCgroupAndMemoryStats({ cgroupRoot: dir, smapsPath });
      expect(asyncSnap.memoryMaxBytes).toBe(1_073_741_824);
      expect(asyncSnap.memoryMaxMb).toBe(1024);
      expect(asyncSnap.memoryCurrentBytes).toBe(268_435_456);
      expect(asyncSnap.cpuQuota).toBe(2.5);
      expect(asyncSnap.cpuNrThrottled).toBe(7);
      expect(asyncSnap.cpuThrottledUsec).toBe(42_000);
      expect(asyncSnap.pssBytes).toBe(24_576 * 1024);
      expect(asyncSnap.privateDirtyBytes).toBe(16_384 * 1024);
      expect(asyncSnap.sharedCleanBytes).toBe(8192 * 1024);

      const syncSnap = readCgroupAndMemoryStatsSync({ cgroupRoot: dir, smapsPath });
      expect(syncSnap).toEqual(asyncSnap);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    const missing = await readCgroupAndMemoryStats({
      cgroupRoot: '/nonexistent-cgroup-path-nextrush',
      smapsPath: '/nonexistent-smaps-path-nextrush',
    });
    expect(missing).toEqual({});
  });

  it('handles "max" unlimited values and malformed inputs without throwing', () => {
    expect(parseCgroupInt('max\n')).toBeUndefined();
    expect(parseCgroupInt('not-a-number')).toBeUndefined();
    expect(parseCgroupCpuMax('max 100000\n')).toBeUndefined();
    expect(parseCgroupCpuMax('100000 0')).toBeUndefined();
    expect(parseCgroupCpuStat('corrupt line\nnr_throttled -5\n')).toEqual({});
    expect(parseSmapsRollup('Pss: invalid kB\n')).toEqual({});
  });
});

describe('resolveTransportMode', () => {
  const dummySink: TelemetrySink = { id: 'test-sink' };

  it('selects inline on missing worker/SAB capability, empty sinks, low cgroup quota, or reusePort', () => {
    expect(
      resolveTransportMode({ sinks: [dummySink] }, { ...FULL_CAPS, workers: false }),
    ).toBe('inline');
    expect(
      resolveTransportMode({ sinks: [dummySink] }, { ...FULL_CAPS, sharedArrayBuffer: false }),
    ).toBe('inline');
    expect(resolveTransportMode({ sinks: [] }, FULL_CAPS)).toBe('inline');
    expect(
      resolveTransportMode({ sinks: [dummySink] }, FULL_CAPS, { memoryMaxMb: 256, cpuQuota: 4 }),
    ).toBe('inline');
    expect(
      resolveTransportMode({ sinks: [dummySink] }, FULL_CAPS, { memoryMaxMb: 2048, cpuQuota: 1.5 }),
    ).toBe('inline');
    expect(
      resolveTransportMode(
        { sinks: [dummySink], multiProcessReusePort: true },
        FULL_CAPS,
        { memoryMaxMb: 2048, cpuQuota: 4 },
      ),
    ).toBe('inline');
  });

  it('selects shared-worker-pool when sharedWorkerHub is supplied, else worker', () => {
    expect(
      resolveTransportMode(
        { sinks: [dummySink], sharedWorkerHub: {} },
        FULL_CAPS,
        { memoryMaxMb: 2048, cpuQuota: 4 },
      ),
    ).toBe('shared-worker-pool');

    expect(
      resolveTransportMode(
        { sinks: [dummySink] },
        FULL_CAPS,
        { memoryMaxMb: 512, cpuQuota: 2.0 },
      ),
    ).toBe('worker');
  });
});

describe('SpscRingBuffer adversarial & stress tests', () => {
  it('survives 1,000,000+ messages across real Worker thread with 100% FIFO integrity', async () => {
    const totalMessages = 1_000_000;
    const ring = new SpscRingBuffer({
      capacityBytes: 262_144,
      paddingBytes: 128,
      maxQueueSize: 32_768,
      maxQueueBytes: 262_144,
      flushBatchSize: 64,
    });

    const consumerScript = `
      const { parentPort, workerData } = require('node:worker_threads');
      const sab = workerData.sab;
      const headerBytes = workerData.headerBytes;
      const capacityBytes = workerData.capacityBytes;
      const mask = capacityBytes - 1;
      const total = workerData.total;
      const i32 = new Int32Array(sab, 0, headerBytes >>> 2);
      const dataU8 = new Uint8Array(sab, headerBytes, capacityBytes);
      const readPosIdx = workerData.readPosIdx;
      const dequeuedItemsIdx = workerData.dequeuedItemsIdx;

      let localReadPos = 0;
      let localDequeued = 0;
      let expectedSeq = 0;
      let mismatch = -1;

      while (localDequeued < total) {
        const writePos = Atomics.load(i32, 0) >>> 0;
        if (localReadPos === writePos) {
          continue;
        }
        let batch = 0;
        while (localReadPos !== writePos && batch < 512) {
          const startOffset = localReadPos & mask;
          const len = new Uint32Array(sab, headerBytes + startOffset, 1)[0];
          const payloadOffset = (startOffset + 4) & mask;
          const seq =
            dataU8[payloadOffset] |
            (dataU8[(payloadOffset + 1) & mask] << 8) |
            (dataU8[(payloadOffset + 2) & mask] << 16) |
            (dataU8[(payloadOffset + 3) & mask] << 24);
          if ((seq >>> 0) !== expectedSeq && mismatch === -1) {
            mismatch = expectedSeq;
          }
          expectedSeq++;
          const alignedLen = (4 + len + 3) & ~3;
          localReadPos = (localReadPos + alignedLen) & (capacityBytes * 2 - 1);
          localDequeued = (localDequeued + 1) >>> 0;
          batch++;
        }
        Atomics.store(i32, readPosIdx, localReadPos | 0);
        Atomics.store(i32, dequeuedItemsIdx, localDequeued | 0);
      }
      parentPort.postMessage({ received: localDequeued, mismatch });
    `;

    const worker = new Worker(consumerScript, {
      eval: true,
      workerData: {
        sab: ring.buffer,
        headerBytes: ring.headerBytes,
        capacityBytes: ring.capacityBytes,
        readPosIdx: 128 >>> 2,
        dequeuedItemsIdx: (128 >>> 2) + 1,
        total: totalMessages,
      },
    });

    const resultPromise = new Promise<{ received: number; mismatch: number }>((resolve, reject) => {
      worker.on('message', resolve);
      worker.on('error', reject);
    });

    const msg = new Uint8Array(8);
    const dv = new DataView(msg.buffer);
    let pushed = 0;
    while (pushed < totalMessages) {
      dv.setUint32(0, pushed, true);
      dv.setUint32(4, 0xdeadbeef, true);
      if (ring.push(msg)) {
        pushed++;
      } else {
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    ring.flush();

    const result = await resultPromise;
    await worker.terminate();

    expect(result.received).toBe(totalMessages);
    expect(result.mismatch).toBe(-1);
  }, 30_000);

  it('handles wrap-around boundary fuzz across variable-length payloads', () => {
    const ring = new SpscRingBuffer({
      capacityBytes: 1024,
      paddingBytes: 0,
      maxQueueSize: 512,
      maxQueueBytes: 1024,
    });

    let seed = 0x12345678;
    const nextRand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed;
    };

    for (let iter = 0; iter < 5000; iter++) {
      const len = nextRand() % 300;
      const payload = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        payload[i] = (iter + i) & 0xff;
      }

      expect(ring.push(payload)).toBe(true);
      const popped = ring.pop();
      expect(popped).toBeDefined();
      expect(popped?.byteLength).toBe(len);
      expect(popped).toEqual(payload);
    }
  });

  it('enforces dual item and byte bounds with drop-on-full accounting', () => {
    const itemCapRing = new SpscRingBuffer({
      capacityBytes: 4096,
      paddingBytes: 64,
      maxQueueSize: 3,
      maxQueueBytes: 4096,
    });
    const small = new Uint8Array([1, 2, 3, 4]);
    expect(itemCapRing.push(small)).toBe(true);
    expect(itemCapRing.push(small)).toBe(true);
    expect(itemCapRing.push(small)).toBe(true);
    expect(itemCapRing.push(small)).toBe(false);

    const itemStats = itemCapRing.stats();
    expect(itemStats.queuedItems).toBe(3);
    expect(itemStats.droppedSpansTotal).toBe(1);
    expect(itemStats.droppedBytesTotal).toBe(4);

    const byteCapRing = new SpscRingBuffer({
      capacityBytes: 4096,
      paddingBytes: 64,
      maxQueueSize: 2048,
      maxQueueBytes: 64,
    });
    const payload32 = new Uint8Array(28);
    expect(byteCapRing.push(payload32)).toBe(true);
    expect(byteCapRing.push(payload32)).toBe(true);
    expect(byteCapRing.push(payload32)).toBe(false);

    const byteStats = byteCapRing.stats();
    expect(byteStats.queuedItems).toBe(2);
    expect(byteStats.droppedSpansTotal).toBe(1);
    expect(byteStats.droppedBytesTotal).toBe(28);
  });

  it('supports amortized batch Atomics.store and Atomics.waitAsync on main thread', async () => {
    const ring = new SpscRingBuffer({
      capacityBytes: 1024,
      paddingBytes: 64,
      flushBatchSize: 4,
    });

    const waitPromise = ring.waitForDataAsync(200);
    expect(ring.push(new Uint8Array([1]))).toBe(true);
    expect(ring.pop()).toBeUndefined();

    ring.flush();
    const waitResult = await waitPromise;
    expect(waitResult).toBe('ok');
    expect(ring.pop()).toEqual(new Uint8Array([1]));
  });
});

describe('BoundedSlabPool ownership & Transferable helper', () => {
  it('enforces ownership state machine, double-release detection, and zeroing', () => {
    const pool = new BoundedSlabPool({
      maxItems: 2,
      slabBytes: 512,
      maxBytes: 1024,
      zeroOnRelease: true,
      devChecks: true,
    });

    const lease1 = pool.acquire();
    expect(lease1.state).toBe('OWNED');

    const view = lease1.borrow(16);
    expect(lease1.state).toBe('BORROWED');
    view.fill(0xab);

    lease1.release();
    expect(lease1.state).toBe('RELEASED');
    expect(view[0]).toBe(0);

    expect(() => lease1.release()).toThrow(/SLAB_DOUBLE_RELEASE/);
    expect(() => lease1.borrow(4)).toThrow(/SLAB_USE_AFTER_RELEASE/);

    const a = pool.acquire();
    const b = pool.acquire();
    expect(pool.tryAcquire()).toBeUndefined();
    expect(() => pool.acquire()).toThrow(/BoundedSlabPool exhausted/);
    a.release();
    b.release();
  });

  it('uses zero-copy Transferable postMessage only when payload > 32 KiB', () => {
    const posted: { value: unknown; transfer?: readonly ArrayBuffer[] }[] = [];
    const mockPort = {
      postMessage: (value: unknown, transfer?: readonly ArrayBuffer[]) => {
        posted.push({ value, transfer });
      },
    };

    const small = new Uint8Array(TRANSFERABLE_THRESHOLD_BYTES);
    expect(postPayloadWithTransfer(mockPort, small, { kind: 'small' })).toBe(false);
    expect(posted[0]?.transfer).toBeUndefined();

    const pool = new BoundedSlabPool({
      maxItems: 2,
      slabBytes: TRANSFERABLE_THRESHOLD_BYTES + 1024,
      maxBytes: 256 * 1024,
    });
    const lease = pool.acquire();
    const big = lease.borrow(lease.capacity);
    big.fill(7);

    expect(postPayloadWithTransfer(mockPort, big, { kind: 'big' }, lease)).toBe(true);
    expect(lease.state).toBe('TRANSFERRED');
    expect(posted[1]?.transfer?.length).toBe(1);
    expect(() => lease.release()).toThrow(/SLAB_RELEASE_AFTER_TRANSFER/);
  });
});

describe('TelemetryWorkerSupervisor, SharedTelemetryHub & shutdown recovery', () => {
  it('recovers from mid-traffic worker.terminate() and trips circuit breaker after maxRestarts', async () => {
    const workers: Worker[] = [];
    let degradedReason: string | undefined;
    let restarts = 0;

    const workerScript = `
      const { parentPort } = require('node:worker_threads');
      parentPort.on('message', (msg) => {
        if (msg.type === 'shutdown') {
          parentPort.postMessage({ type: 'shutdown-ack', requestId: msg.requestId });
        }
      });
      setInterval(() => {
        parentPort.postMessage({ type: 'heartbeat', timestampMs: Date.now() });
      }, 50).unref();
    `;

    const supervisor = new TelemetryWorkerSupervisor({
      maxRestarts: 2,
      restartWindowMs: 10_000,
      baseBackoffMs: 10,
      maxBackoffMs: 20,
      workerFactory: (): WorkerLike => {
        const w = new Worker(workerScript, { eval: true });
        workers.push(w);
        return w;
      },
      onRestart: () => {
        restarts++;
      },
      onDegradeToInline: (reason) => {
        degradedReason = reason;
      },
    });

    const ring = new SpscRingBuffer({ capacityBytes: 4096 });
    supervisor.registerRing({
      type: 'register-ring',
      workerId: 1,
      ringBuffer: ring.buffer,
    });

    supervisor.start();
    expect(workers.length).toBe(1);

    await workers[0]?.terminate();
    await vi.waitFor(() => {
      expect(workers.length).toBe(2);
    });
    expect(restarts).toBe(1);
    expect(supervisor.status().degradedToInline).toBe(false);

    await workers[1]?.terminate();
    await vi.waitFor(() => {
      expect(workers.length).toBe(3);
    });
    expect(restarts).toBe(2);

    await workers[2]?.terminate();
    await vi.waitFor(() => {
      expect(supervisor.status().degradedToInline).toBe(true);
    });

    expect(supervisor.status().mode).toBe('inline');
    expect(degradedReason).toContain('exceeded 2 restarts');
    expect(ring.push(new Uint8Array([42]))).toBe(true);

    await supervisor.shutdown(200);
  });

  it('supports N:1 4-worker concurrent fan-in with disjoint SPSC rings and HistogramBanks', async () => {
    const { port1, port2 } = new MessageChannel();
    const drainedByWorker = new Map<number, number>();
    const runtime = createTelemetryWorkerRuntime(port2, {
      heartbeatIntervalMs: 100,
      drainBatchSize: 1024,
      onSpanDecoded: (workerId) => {
        drainedByWorker.set(workerId, (drainedByWorker.get(workerId) ?? 0) + 1);
      },
    });

    const listeners = new Map<string, ((value: unknown) => void)[]>();
    port1.on('message', (msg) => {
      for (const fn of listeners.get('message') ?? []) {
        fn(msg);
      }
    });
    const hub = createSharedTelemetryHub({
      defaultSlotCount: 4,
      defaultRingBytes: 16_384,
      workerFactory: (): WorkerLike => ({
        postMessage: (msg) => {
          void runtime.handleMessage(msg as never);
        },
        terminate: async () => 0,
        on: (event, listener) => {
          const list = listeners.get(event) ?? [];
          list.push(listener as (value: unknown) => void);
          listeners.set(event, list);
        },
      }),
    });

    hub.start();
    const channels = [1, 2, 3, 4].map((id) => hub.registerWorker(id));

    await Promise.all(
      channels.map(async (ch, idx) => {
        const encoder = new TextEncoder();
        for (let i = 0; i < 50; i++) {
          ch.histogramBank?.record(1, 10 + idx, 100, 200);
          ch.ring.push(
            encoder.encode(
              JSON.stringify({
                traceId: '0123456789abcdef0123456789abcdef',
                spanId: '0123456789abcdef',
                name: `w${String(ch.workerId)}-op-${String(i)}`,
                kind: 'SERVER',
                startTimeMs: 1,
                durationMs: 10,
                statusCode: 200,
              }),
            ),
          );
        }
        ch.ring.flush();
      }),
    );

    const flushRes = await hub.flush(1000);
    expect(flushRes.flushed).toBe(true);
    expect(flushRes.processed).toBe(200);
    expect(drainedByWorker.get(1)).toBe(50);
    expect(drainedByWorker.get(2)).toBe(50);
    expect(drainedByWorker.get(3)).toBe(50);
    expect(drainedByWorker.get(4)).toBe(50);

    const aggregated = hub.aggregateSlot(1);
    expect(aggregated?.count).toBe(200);
    expect(aggregated?.reqBytes).toBe(20_000);
    expect(aggregated?.resBytes).toBe(40_000);

    await hub.shutdown(500);
    port1.close();
    port2.close();
  });

  it('bounds shutdown() timeout when a collector is blackholed', async () => {
    const blackholedSink: TelemetrySink = {
      id: 'blackhole',
      flush: () => new Promise<void>(() => {}),
      shutdown: () => new Promise<void>(() => {}),
    };

    const { port1, port2 } = new MessageChannel();
    const messages: unknown[] = [];
    port1.on('message', (m) => messages.push(m));

    const runtime = createTelemetryWorkerRuntime(port2, {
      sinks: [blackholedSink],
      heartbeatIntervalMs: 500,
    });

    const t0 = performance.now();
    await runtime.handleMessage({ type: 'flush', requestId: 1, timeoutMs: 80 });
    await runtime.handleMessage({ type: 'shutdown', requestId: 2, timeoutMs: 80 });
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(400);
    await vi.waitFor(() => {
      expect(messages).toContainEqual({
        type: 'flush-ack',
        requestId: 1,
        flushed: false,
        processed: 0,
        errors: [],
      });
      expect(messages).toContainEqual({
        type: 'shutdown-ack',
        requestId: 2,
      });
    });

    port1.close();
    port2.close();
  });
});
