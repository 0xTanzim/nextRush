export const HISTOGRAM_BUCKET_COUNT = 24;
export const HISTOGRAM_SLOT_U32_STRIDE = 32;
export const HISTOGRAM_SLOT_BYTES = 128;

export const DEFAULT_HISTOGRAM_BOUNDS_MS: readonly number[] = [
  0.5, 1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 24576,
  30000, 60000, Number.POSITIVE_INFINITY,
];

export interface ExemplarRecord {
  readonly slotIndex: number;
  readonly traceId: string;
  readonly spanId: string;
  readonly valueMs: number;
  readonly timestampMs: number;
}

export interface HistogramSlotData {
  readonly buckets: Uint32Array;
  readonly count: number;
  readonly sumMs: number;
  readonly maxMs: number;
  readonly reqBytes: number;
  readonly resBytes: number;
}

export interface HistogramBankOptions {
  readonly slotCount: number;
  readonly maxExemplars?: number;
  readonly bucketBoundsMs?: readonly number[];
  readonly buffer?: ArrayBufferLike;
  readonly byteOffset?: number;
}

export function bucketIndexForMs(durationMs: number): number {
  if (!(durationMs > 0.5)) return 0;
  if (durationMs <= 1) return 1;
  if (durationMs <= 2) return 2;
  if (durationMs <= 4) return 3;
  if (durationMs > 60000) return 23;
  const n = (Math.ceil(durationMs) - 1) | 0;
  const msb = 31 - Math.clz32(n);
  if (msb === 2) return 4;
  if (msb <= 6) return (msb << 1) - 1 + ((n >>> (msb - 1)) & 1);
  if (msb <= 13) return msb + 6;
  if (durationMs <= 24576) return 20;
  if (durationMs <= 30000) return 21;
  return 22;
}

function nextPow2(n: number): number {
  if (n <= 1) return 1;
  return 1 << (32 - Math.clz32(n - 1));
}

export class HistogramBank {
  readonly slotCount: number;
  readonly buffer: ArrayBufferLike;
  readonly byteOffset: number;
  readonly byteLength: number;

  private readonly u32: Uint32Array;
  private readonly f64: Float64Array;
  private readonly exemplarCap: number;
  private readonly exemplarMask: number;
  private readonly exemplarSlots: Int32Array;
  private readonly exemplarValues: Float64Array;
  private readonly exemplarTimestamps: Float64Array;
  private readonly exemplarTraceIds: (string | undefined)[];
  private readonly exemplarSpanIds: (string | undefined)[];
  private readonly customBoundsMs?: readonly number[];
  private exemplarCursor = 0;

  constructor(options: HistogramBankOptions) {
    this.customBoundsMs =
      options.bucketBoundsMs && options.bucketBoundsMs.length > 0
        ? options.bucketBoundsMs
        : undefined;
    const slotCount = Math.max(1, Math.floor(options.slotCount));
    this.slotCount = slotCount;
    this.byteLength = slotCount * HISTOGRAM_SLOT_BYTES;
    this.byteOffset = options.byteOffset ?? 0;

    if (options.buffer) {
      if (options.buffer.byteLength - this.byteOffset < this.byteLength) {
        // ax-allow: web-spec
        throw new RangeError(
          `HistogramBank buffer too small: need ${String(this.byteLength)} bytes, got ${String(options.buffer.byteLength - this.byteOffset)}`,
        );
      }
      this.buffer = options.buffer;
    } else {
      this.buffer = new ArrayBuffer(this.byteLength);
    }

    this.u32 = new Uint32Array(this.buffer, this.byteOffset, slotCount * HISTOGRAM_SLOT_U32_STRIDE);
    this.f64 = new Float64Array(this.buffer, this.byteOffset, slotCount * (HISTOGRAM_SLOT_BYTES / 8));

    const requestedExemplars = Math.max(0, Math.floor(options.maxExemplars ?? 256));
    this.exemplarCap = requestedExemplars > 0 ? nextPow2(requestedExemplars) : 0;
    this.exemplarMask = this.exemplarCap > 0 ? this.exemplarCap - 1 : 0;
    this.exemplarSlots = new Int32Array(this.exemplarCap);
    this.exemplarSlots.fill(-1);
    this.exemplarValues = new Float64Array(this.exemplarCap);
    this.exemplarTimestamps = new Float64Array(this.exemplarCap);
    this.exemplarTraceIds = new Array<string | undefined>(this.exemplarCap);
    this.exemplarSpanIds = new Array<string | undefined>(this.exemplarCap);
  }

  record(
    slotIndex: number,
    durationMs: number,
    reqBytes: number,
    resBytes: number,
    traceId?: string,
    spanId?: string,
    timestampMs?: number,
  ): void {
    const slot = slotIndex | 0;
    if (slot < 0 || slot >= this.slotCount) {
      return;
    }
    const safeDuration = durationMs >= 0 && Number.isFinite(durationMs) ? durationMs : 0;
    let bucket: number;
    if (this.customBoundsMs !== undefined) {
      const bounds = this.customBoundsMs;
      const limit = Math.min(bounds.length, HISTOGRAM_BUCKET_COUNT) - 1;
      bucket = limit;
      for (let i = 0; i < limit; i++) {
        if (safeDuration <= bounds[i]!) {
          bucket = i;
          break;
        }
      }
    } else {
      bucket = bucketIndexForMs(safeDuration);
    }
    const u32Base = slot * HISTOGRAM_SLOT_U32_STRIDE;

    const countIdx = u32Base + 23;
    const curCount = this.u32[countIdx]!;
    if (curCount < 0xffffffff) {
      this.u32[countIdx] = curCount + 1;
      if (bucket !== 23) {
        const bucketIdx = u32Base + bucket;
        this.u32[bucketIdx] = this.u32[bucketIdx]! + 1;
      }
    }

    const f64Base = slot * 16 + 12;
    this.f64[f64Base] = this.f64[f64Base]! + safeDuration;
    if (safeDuration > this.f64[f64Base + 1]!) {
      this.f64[f64Base + 1] = safeDuration;
    }
    if (reqBytes > 0 && Number.isFinite(reqBytes)) {
      this.f64[f64Base + 2] = this.f64[f64Base + 2]! + reqBytes;
    }
    if (resBytes > 0 && Number.isFinite(resBytes)) {
      this.f64[f64Base + 3] = this.f64[f64Base + 3]! + resBytes;
    }

    if (this.exemplarCap > 0 && traceId && spanId) {
      const idx = this.exemplarCursor;
      this.exemplarSlots[idx] = slot;
      this.exemplarValues[idx] = safeDuration;
      this.exemplarTimestamps[idx] = timestampMs ?? Date.now();
      this.exemplarTraceIds[idx] = traceId;
      this.exemplarSpanIds[idx] = spanId;
      this.exemplarCursor = (idx + 1) & this.exemplarMask;
    }
  }

  readSlot(slotIndex: number): HistogramSlotData {
    const slot = slotIndex | 0;
    if (slot < 0 || slot >= this.slotCount) {
      return {
        buckets: new Uint32Array(HISTOGRAM_BUCKET_COUNT),
        count: 0,
        sumMs: 0,
        maxMs: 0,
        reqBytes: 0,
        resBytes: 0,
      };
    }
    const u32Base = slot * HISTOGRAM_SLOT_U32_STRIDE;
    const buckets = this.u32.slice(u32Base, u32Base + HISTOGRAM_BUCKET_COUNT);
    const rawCount = buckets[HISTOGRAM_BUCKET_COUNT - 1]!;
    let finiteSum = 0;
    for (let i = 0; i < HISTOGRAM_BUCKET_COUNT - 1; i++) {
      finiteSum += buckets[i]!;
    }
    // u32[23] stores total count inside the 128 B slot; expose bucket 23 as disjoint count.
    const count = rawCount >= finiteSum ? rawCount : finiteSum;
    buckets[HISTOGRAM_BUCKET_COUNT - 1] = rawCount >= finiteSum ? rawCount - finiteSum : 0;
    const f64Base = slot * 16 + 12;
    return {
      buckets,
      count,
      sumMs: this.f64[f64Base]!,
      maxMs: this.f64[f64Base + 1]!,
      reqBytes: this.f64[f64Base + 2]!,
      resBytes: this.f64[f64Base + 3]!,
    };
  }

  readSlotSnapshot(slotIndex: number): {
    count: number;
    sumMs: number;
    maxMs: number;
    reqBytes: number;
    resBytes: number;
    buckets: number[];
  } | null {
    const slot = slotIndex | 0;
    if (slot < 0 || slot >= this.slotCount) return null;
    const u32Base = slot * HISTOGRAM_SLOT_U32_STRIDE;
    const rawCount = this.u32[u32Base + HISTOGRAM_BUCKET_COUNT - 1]!;
    if (rawCount === 0) return null;
    const buckets = new Array<number>(HISTOGRAM_BUCKET_COUNT);
    let finiteSum = 0;
    for (let i = 0; i < HISTOGRAM_BUCKET_COUNT - 1; i++) {
      const value = this.u32[u32Base + i]!;
      buckets[i] = value;
      finiteSum += value;
    }
    const count = rawCount >= finiteSum ? rawCount : finiteSum;
    buckets[HISTOGRAM_BUCKET_COUNT - 1] = rawCount >= finiteSum ? rawCount - finiteSum : 0;
    const f64Base = slot * 16 + 12;
    return {
      count,
      sumMs: this.f64[f64Base]!,
      maxMs: this.f64[f64Base + 1]!,
      reqBytes: this.f64[f64Base + 2]!,
      resBytes: this.f64[f64Base + 3]!,
      buckets,
    };
  }

  getExemplarsForSlot(slotIndex: number): ExemplarRecord[] {
    const slot = slotIndex | 0;
    const out: ExemplarRecord[] = [];
    for (let i = 0; i < this.exemplarCap; i++) {
      if (this.exemplarSlots[i] === slot) {
        const traceId = this.exemplarTraceIds[i];
        const spanId = this.exemplarSpanIds[i];
        if (traceId !== undefined && spanId !== undefined) {
          out.push({
            slotIndex: slot,
            traceId,
            spanId,
            valueMs: this.exemplarValues[i]!,
            timestampMs: this.exemplarTimestamps[i]!,
          });
        }
      }
    }
    return out;
  }

  getAllExemplars(): ExemplarRecord[] {
    const out: ExemplarRecord[] = [];
    for (let i = 0; i < this.exemplarCap; i++) {
      const slot = this.exemplarSlots[i]!;
      if (slot < 0) continue;
      const traceId = this.exemplarTraceIds[i];
      const spanId = this.exemplarSpanIds[i];
      if (traceId !== undefined && spanId !== undefined) {
        out.push({
          slotIndex: slot,
          traceId,
          spanId,
          valueMs: this.exemplarValues[i]!,
          timestampMs: this.exemplarTimestamps[i]!,
        });
      }
    }
    return out;
  }

  reset(): void {
    this.u32.fill(0);
    this.exemplarSlots.fill(-1);
    this.exemplarValues.fill(0);
    this.exemplarTimestamps.fill(0);
    this.exemplarTraceIds.fill(undefined);
    this.exemplarSpanIds.fill(undefined);
    this.exemplarCursor = 0;
  }
}
