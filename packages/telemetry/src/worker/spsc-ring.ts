export type CachePaddingStride = 0 | 64 | 128;

export const DEFAULT_SPSC_RING_BYTES = 1_048_576;
export const DEFAULT_MAX_QUEUE_SIZE = 2048;
export const DEFAULT_MAX_QUEUE_BYTES = 4_194_304;

export interface SpscRingOptions {
  readonly capacityBytes?: number;
  readonly paddingBytes?: CachePaddingStride;
  readonly maxQueueSize?: number;
  readonly maxQueueBytes?: number;
  readonly flushBatchSize?: number;
  readonly buffer?: SharedArrayBuffer;
}

export interface SpscRingStats {
  readonly capacityBytes: number;
  readonly paddingBytes: CachePaddingStride;
  readonly queuedItems: number;
  readonly usedBytes: number;
  readonly droppedSpansTotal: number;
  readonly droppedBytesTotal: number;
}

function isPowerOfTwo(n: number): boolean {
  return Number.isSafeInteger(n) && n >= 64 && (n & (n - 1)) === 0;
}

export function computeSpscHeaderBytes(paddingBytes: CachePaddingStride): number {
  const laneBytes = paddingBytes === 0 ? 64 : paddingBytes;
  return Math.max(192, laneBytes * 3);
}

export class SpscRingBuffer {
  readonly buffer: SharedArrayBuffer;
  readonly capacityBytes: number;
  readonly paddingBytes: CachePaddingStride;
  readonly maxQueueSize: number;
  readonly maxQueueBytes: number;
  readonly headerBytes: number;

  private readonly mask: number;
  private readonly twoCapMask: number;
  private readonly flushBatchSize: number;
  private readonly i32: Int32Array;
  private readonly dataU8: Uint8Array;
  private readonly dataU32: Uint32Array;
  private scratch = new Uint8Array(0);

  private readonly writePosIdx = 0;
  private readonly enqueuedItemsIdx = 1;
  private readonly droppedSpansIdx = 2;
  private readonly droppedBytesLoIdx = 3;
  private readonly droppedBytesHiIdx = 4;

  private readonly readPosIdx: number;
  private readonly dequeuedItemsIdx: number;
  private readonly notifyIdx: number;
  private readonly waiterStateIdx: number;

  private localWritePos = 0;
  private localEnqueuedItems = 0;
  private cachedReadPos = 0;
  private cachedDequeuedItems = 0;
  private unflushedCount = 0;

  private localReadPos = 0;
  private localDequeuedItems = 0;

  constructor(options: SpscRingOptions = {}) {
    const capacityBytes = options.capacityBytes ?? DEFAULT_SPSC_RING_BYTES;
    if (!isPowerOfTwo(capacityBytes) || capacityBytes > 0x2000_0000) {
      // ax-allow: web-spec
      throw new RangeError(
        `SpscRingBuffer capacityBytes must be a power of 2 between 64 and 512 MiB, got ${String(capacityBytes)}`,
      );
    }

    const rawPadding: number = options.paddingBytes ?? 128;
    if (rawPadding !== 0 && rawPadding !== 64 && rawPadding !== 128) {
      // ax-allow: web-spec
      throw new RangeError(
        `SpscRingBuffer paddingBytes must be 0, 64, or 128, got ${String(rawPadding)}`,
      );
    }
    const paddingBytes: CachePaddingStride = rawPadding;

    this.capacityBytes = capacityBytes;
    this.mask = capacityBytes - 1;
    this.twoCapMask = capacityBytes * 2 - 1;
    this.paddingBytes = paddingBytes;
    this.maxQueueSize = Math.max(1, options.maxQueueSize ?? DEFAULT_MAX_QUEUE_SIZE);
    this.maxQueueBytes = Math.min(
      capacityBytes,
      Math.max(64, options.maxQueueBytes ?? DEFAULT_MAX_QUEUE_BYTES),
    );
    this.flushBatchSize = Math.max(1, options.flushBatchSize ?? 1);

    const laneBytes = paddingBytes === 0 ? 64 : paddingBytes;
    this.headerBytes = computeSpscHeaderBytes(paddingBytes);

    this.readPosIdx = laneBytes >>> 2;
    this.dequeuedItemsIdx = this.readPosIdx + 1;
    const notifyByteOffset = Math.max(128, laneBytes * 2);
    this.notifyIdx = notifyByteOffset >>> 2;
    this.waiterStateIdx = this.notifyIdx + 1;

    const requiredBytes = this.headerBytes + capacityBytes;
    if (options.buffer) {
      if (options.buffer.byteLength < requiredBytes) {
        // ax-allow: web-spec
        throw new RangeError(
          `SpscRingBuffer SharedArrayBuffer too small: need ${String(requiredBytes)} bytes, got ${String(options.buffer.byteLength)}`,
        );
      }
      this.buffer = options.buffer;
    } else {
      this.buffer = new SharedArrayBuffer(requiredBytes);
    }

    this.i32 = new Int32Array(this.buffer, 0, this.headerBytes >>> 2);
    this.dataU8 = new Uint8Array(this.buffer, this.headerBytes, capacityBytes);
    this.dataU32 = new Uint32Array(this.buffer, this.headerBytes, capacityBytes >>> 2);

    if (options.buffer) {
      this.localWritePos = (Atomics.load(this.i32, this.writePosIdx) >>> 0) & this.twoCapMask;
      this.localEnqueuedItems = Atomics.load(this.i32, this.enqueuedItemsIdx) >>> 0;
      this.cachedReadPos = (Atomics.load(this.i32, this.readPosIdx) >>> 0) & this.twoCapMask;
      this.cachedDequeuedItems = Atomics.load(this.i32, this.dequeuedItemsIdx) >>> 0;
      this.localReadPos = this.cachedReadPos;
      this.localDequeuedItems = this.cachedDequeuedItems;
    }
  }

  push(payload: Uint8Array): boolean {
    const len = payload.byteLength;
    const alignedLen = (4 + len + 3) & ~3;
    if (alignedLen > this.maxQueueBytes) {
      this.recordDrop(len);
      return false;
    }

    let usedBytes = (this.localWritePos - this.cachedReadPos) & this.twoCapMask;
    let queuedItems = (this.localEnqueuedItems - this.cachedDequeuedItems) >>> 0;

    if (usedBytes + alignedLen > this.maxQueueBytes || queuedItems + 1 > this.maxQueueSize) {
      this.cachedReadPos = (Atomics.load(this.i32, this.readPosIdx) >>> 0) & this.twoCapMask;
      this.cachedDequeuedItems = Atomics.load(this.i32, this.dequeuedItemsIdx) >>> 0;
      usedBytes = (this.localWritePos - this.cachedReadPos) & this.twoCapMask;
      queuedItems = (this.localEnqueuedItems - this.cachedDequeuedItems) >>> 0;

      if (usedBytes + alignedLen > this.maxQueueBytes || queuedItems + 1 > this.maxQueueSize) {
        this.recordDrop(len);
        return false;
      }
    }

    const startOffset = this.localWritePos & this.mask;
    this.dataU32[startOffset >>> 2] = len >>> 0;

    const payloadOffset = (startOffset + 4) & this.mask;
    const firstChunk = Math.min(len, this.capacityBytes - payloadOffset);
    if (firstChunk === len) {
      this.dataU8.set(payload, payloadOffset);
    } else {
      if (firstChunk > 0) {
        this.dataU8.set(payload.subarray(0, firstChunk), payloadOffset);
      }
      this.dataU8.set(payload.subarray(firstChunk), 0);
    }

    this.localWritePos = (this.localWritePos + alignedLen) & this.twoCapMask;
    this.localEnqueuedItems = (this.localEnqueuedItems + 1) >>> 0;
    this.unflushedCount++;

    if (this.unflushedCount >= this.flushBatchSize) {
      this.flush();
    }

    return true;
  }

  flush(): void {
    if (this.unflushedCount === 0) {
      return;
    }
    Atomics.store(this.i32, this.writePosIdx, this.localWritePos | 0);
    Atomics.store(this.i32, this.enqueuedItemsIdx, this.localEnqueuedItems | 0);
    if (Atomics.load(this.i32, this.waiterStateIdx) !== 0) {
      Atomics.add(this.i32, this.notifyIdx, 1);
      Atomics.notify(this.i32, this.notifyIdx, 1);
    }
    this.unflushedCount = 0;
  }

  pop(): Uint8Array | undefined {
    const writePos = Atomics.load(this.i32, this.writePosIdx) >>> 0;
    if (this.localReadPos === writePos) {
      return undefined;
    }

    const frame = this.readFrameAt(this.localReadPos);
    const alignedLen = (4 + frame.byteLength + 3) & ~3;
    this.localReadPos = (this.localReadPos + alignedLen) & this.twoCapMask;
    this.localDequeuedItems = (this.localDequeuedItems + 1) >>> 0;

    Atomics.store(this.i32, this.readPosIdx, this.localReadPos | 0);
    Atomics.store(this.i32, this.dequeuedItemsIdx, this.localDequeuedItems | 0);

    return frame;
  }

  drain(maxItems: number, onMessage: (payload: Uint8Array) => void): number {
    const writePos = Atomics.load(this.i32, this.writePosIdx) >>> 0;
    let count = 0;

    try {
      while (this.localReadPos !== writePos && count < maxItems) {
        const frame = this.readFrameAt(this.localReadPos);
        const alignedLen = (4 + frame.byteLength + 3) & ~3;
        this.localReadPos = (this.localReadPos + alignedLen) & this.twoCapMask;
        this.localDequeuedItems = (this.localDequeuedItems + 1) >>> 0;
        count++;
        onMessage(frame);
      }
    } finally {
      if (count > 0) {
        Atomics.store(this.i32, this.readPosIdx, this.localReadPos | 0);
        Atomics.store(this.i32, this.dequeuedItemsIdx, this.localDequeuedItems | 0);
      }
    }

    return count;
  }

  drainDirectSlice(
    maxItems: number,
    fn: (buf: Uint8Array, offset: number, len: number) => void,
  ): number {
    const writePos = Atomics.load(this.i32, this.writePosIdx) >>> 0;
    let count = 0;

    try {
      while (this.localReadPos !== writePos && count < maxItems) {
        const startOffset = this.localReadPos & this.mask;
        const len = this.dataU32[startOffset >>> 2] ?? 0;
        const alignedLen = (4 + len + 3) & ~3;
        this.localReadPos = (this.localReadPos + alignedLen) & this.twoCapMask;
        this.localDequeuedItems = (this.localDequeuedItems + 1) >>> 0;
        count++;

        const payloadOffset = (startOffset + 4) & this.mask;
        const firstChunk = Math.min(len, this.capacityBytes - payloadOffset);
        if (firstChunk === len) {
          fn(this.dataU8, payloadOffset, len);
        } else {
          const scratch = this.ensureScratch(len);
          if (firstChunk > 0) {
            scratch.set(this.dataU8.subarray(payloadOffset, payloadOffset + firstChunk), 0);
          }
          scratch.set(this.dataU8.subarray(0, len - firstChunk), firstChunk);
          fn(scratch, 0, len);
        }
      }
    } finally {
      if (count > 0) {
        Atomics.store(this.i32, this.readPosIdx, this.localReadPos | 0);
        Atomics.store(this.i32, this.dequeuedItemsIdx, this.localDequeuedItems | 0);
      }
    }

    return count;
  }

  drainBorrowed(maxItems: number, fn: (view: Uint8Array) => void): number {
    return this.drainDirectSlice(maxItems, (buf, offset, len) => {
      fn(buf.subarray(offset, offset + len));
    });
  }

  async waitForDataAsync(timeoutMs?: number): Promise<'ok' | 'not-equal' | 'timed-out'> {
    if (this.localReadPos !== (Atomics.load(this.i32, this.writePosIdx) >>> 0)) {
      return 'ok';
    }
    Atomics.store(this.i32, this.waiterStateIdx, 1);
    try {
      const seq = Atomics.load(this.i32, this.notifyIdx);
      if (this.localReadPos !== (Atomics.load(this.i32, this.writePosIdx) >>> 0)) {
        return 'ok';
      }
      const result = Atomics.waitAsync(this.i32, this.notifyIdx, seq, timeoutMs);
      if (!result.async) {
        return result.value;
      }
      return await result.value;
    } finally {
      Atomics.store(this.i32, this.waiterStateIdx, 0);
    }
  }

  waitForDataBlocking(timeoutMs?: number): 'ok' | 'not-equal' | 'timed-out' {
    if (this.localReadPos !== (Atomics.load(this.i32, this.writePosIdx) >>> 0)) {
      return 'ok';
    }
    Atomics.store(this.i32, this.waiterStateIdx, 1);
    try {
      const seq = Atomics.load(this.i32, this.notifyIdx);
      if (this.localReadPos !== (Atomics.load(this.i32, this.writePosIdx) >>> 0)) {
        return 'ok';
      }
      return Atomics.wait(this.i32, this.notifyIdx, seq, timeoutMs);
    } finally {
      Atomics.store(this.i32, this.waiterStateIdx, 0);
    }
  }

  stats(): SpscRingStats {
    const writePos = Atomics.load(this.i32, this.writePosIdx) >>> 0;
    const readPos = Atomics.load(this.i32, this.readPosIdx) >>> 0;
    const enqueued = Atomics.load(this.i32, this.enqueuedItemsIdx) >>> 0;
    const dequeued = Atomics.load(this.i32, this.dequeuedItemsIdx) >>> 0;
    const droppedSpansTotal = Atomics.load(this.i32, this.droppedSpansIdx) >>> 0;
    const lo = Atomics.load(this.i32, this.droppedBytesLoIdx) >>> 0;
    const hi = Atomics.load(this.i32, this.droppedBytesHiIdx) >>> 0;

    return {
      capacityBytes: this.capacityBytes,
      paddingBytes: this.paddingBytes,
      queuedItems: (enqueued - dequeued) >>> 0,
      usedBytes: (writePos - readPos) & this.twoCapMask,
      droppedSpansTotal,
      droppedBytesTotal: hi * 0x1_0000_0000 + lo,
    };
  }

  private ensureScratch(len: number): Uint8Array {
    if (this.scratch.byteLength < len) {
      this.scratch = new Uint8Array(len);
    }
    return this.scratch;
  }

  private readFrameAt(readPos: number): Uint8Array {
    const startOffset = readPos & this.mask;
    const len = this.dataU32[startOffset >>> 2] ?? 0;

    const out = new Uint8Array(len);
    if (len === 0) {
      return out;
    }

    const payloadOffset = (startOffset + 4) & this.mask;
    const firstChunk = Math.min(len, this.capacityBytes - payloadOffset);
    if (firstChunk > 0) {
      out.set(this.dataU8.subarray(payloadOffset, payloadOffset + firstChunk), 0);
    }
    if (firstChunk < len) {
      out.set(this.dataU8.subarray(0, len - firstChunk), firstChunk);
    }
    return out;
  }

  private recordDrop(byteLength: number): void {
    const prevSpans = Atomics.load(this.i32, this.droppedSpansIdx) >>> 0;
    Atomics.store(this.i32, this.droppedSpansIdx, (prevSpans + 1) | 0);

    const prevLo = Atomics.load(this.i32, this.droppedBytesLoIdx) >>> 0;
    const nextLo = prevLo + byteLength;
    if (nextLo >= 0x1_0000_0000) {
      const carry = Math.floor(nextLo / 0x1_0000_0000);
      const prevHi = Atomics.load(this.i32, this.droppedBytesHiIdx) >>> 0;
      Atomics.store(this.i32, this.droppedBytesHiIdx, (prevHi + carry) | 0);
    }
    Atomics.store(this.i32, this.droppedBytesLoIdx, nextLo >>> 0 | 0);
  }
}
