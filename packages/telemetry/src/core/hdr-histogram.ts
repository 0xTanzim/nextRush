export type HdrSignificantDigits = 2 | 3;

export const HDR_MAX_VALUE_US = 60_000_000;
export const HDR_MIN_VALUE_US = 1;

const HDR_UNIT_MAGNITUDE = 1;

export class HdrHistogram {
  readonly significantDigits: HdrSignificantDigits;
  readonly counts: Uint32Array;
  readonly byteLength: number;

  private readonly subBucketCountMagnitude: number;
  private readonly subBucketHalfCountMagnitude: number;
  private readonly subBucketCount: number;
  private readonly subBucketHalfCount: number;
  private readonly subBucketMask: number;
  private readonly leadingZeroCountBase: number;

  private _totalCount = 0;
  private _minUs = Number.POSITIVE_INFINITY;
  private _maxUs = 0;
  private _sumUs = 0;

  constructor(significantDigits: HdrSignificantDigits = 2) {
    if ((significantDigits as number) !== 2 && (significantDigits as number) !== 3) {
      // ax-allow: web-spec
      throw new RangeError(`HdrHistogram significantDigits must be 2 or 3, got ${String(significantDigits)}`);
    }
    this.significantDigits = significantDigits;
    this.subBucketCountMagnitude = significantDigits === 2 ? 8 : 11;
    this.subBucketHalfCountMagnitude = this.subBucketCountMagnitude - 1;
    this.subBucketCount = 1 << this.subBucketCountMagnitude;
    this.subBucketHalfCount = this.subBucketCount >>> 1;
    this.subBucketMask = (this.subBucketCount - 1) << HDR_UNIT_MAGNITUDE;
    this.leadingZeroCountBase = 32 - (this.subBucketCountMagnitude + HDR_UNIT_MAGNITUDE);

    const len = significantDigits === 2 ? 2432 : 17408;
    this.counts = new Uint32Array(len);
    this.byteLength = this.counts.byteLength;
  }

  recordValue(valueUs: number): void {
    if (!Number.isFinite(valueUs) || valueUs < 0) {
      return;
    }
    const clamped =
      valueUs < HDR_MIN_VALUE_US
        ? HDR_MIN_VALUE_US
        : valueUs > HDR_MAX_VALUE_US
          ? HDR_MAX_VALUE_US
          : Math.round(valueUs);

    const idx = this.countsIndexFor(clamped);
    if (idx >= 0 && idx < this.counts.length) {
      this.counts[idx] = ((this.counts[idx] ?? 0) + 1) >>> 0;
      this._totalCount += 1;
      this._sumUs += clamped;
      if (clamped < this._minUs) this._minUs = clamped;
      if (clamped > this._maxUs) this._maxUs = clamped;
    }
  }

  recordMs(valueMs: number): void {
    if (!Number.isFinite(valueMs) || valueMs < 0) {
      return;
    }
    this.recordValue(valueMs * 1000);
  }

  totalCount(): number {
    return this._totalCount;
  }

  minUs(): number {
    return this._totalCount === 0 ? 0 : this._minUs;
  }

  maxUs(): number {
    return this._totalCount === 0 ? 0 : this._maxUs;
  }

  meanUs(): number {
    return this._totalCount === 0 ? 0 : this._sumUs / this._totalCount;
  }

  percentileUs(percentile: number): number {
    if (this._totalCount === 0) return 0;
    const p = Math.min(100, Math.max(0, percentile));
    if (p === 0) return this._minUs;

    const targetCount = Math.max(1, Math.ceil((p / 100) * this._totalCount));
    let running = 0;

    for (let i = 0; i < this.counts.length; i++) {
      const c = this.counts[i] ?? 0;
      if (c === 0) continue;
      running += c;
      if (running >= targetCount) {
        const val = this.valueFromIndex(i);
        return Math.min(this._maxUs, Math.max(this._minUs, val));
      }
    }
    return this._maxUs;
  }

  percentileMs(percentile: number): number {
    return this.percentileUs(percentile) / 1000;
  }

  reset(): void {
    this.counts.fill(0);
    this._totalCount = 0;
    this._minUs = Number.POSITIVE_INFINITY;
    this._maxUs = 0;
    this._sumUs = 0;
  }

  private countsIndexFor(value: number): number {
    const bucketIndex = this.getBucketIndex(value);
    const subBucketIndex = this.getSubBucketIndex(value, bucketIndex);
    return this.countsIndex(bucketIndex, subBucketIndex);
  }

  private getBucketIndex(value: number): number {
    const lz = Math.clz32((value | this.subBucketMask) >>> 0);
    return Math.max(0, this.leadingZeroCountBase - lz);
  }

  private getSubBucketIndex(value: number, bucketIndex: number): number {
    return Math.floor(value / 2 ** (bucketIndex + HDR_UNIT_MAGNITUDE));
  }

  private countsIndex(bucketIndex: number, subBucketIndex: number): number {
    const bucketBaseIndex = (bucketIndex + 1) << this.subBucketHalfCountMagnitude;
    const offsetInBucket = subBucketIndex - this.subBucketHalfCount;
    return bucketBaseIndex + offsetInBucket;
  }

  private valueFromIndex(index: number): number {
    let bucketIndex = (index >>> this.subBucketHalfCountMagnitude) - 1;
    let subBucketIndex = (index & (this.subBucketHalfCount - 1)) + this.subBucketHalfCount;
    if (bucketIndex < 0) {
      subBucketIndex -= this.subBucketHalfCount;
      bucketIndex = 0;
    }
    return subBucketIndex * 2 ** (bucketIndex + HDR_UNIT_MAGNITUDE);
  }
}

export function createHdrHistogram(significantDigits: HdrSignificantDigits = 2): HdrHistogram {
  return new HdrHistogram(significantDigits);
}
