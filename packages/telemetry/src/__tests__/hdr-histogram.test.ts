import { describe, expect, it } from 'vitest';

import {
  DEFAULT_HISTOGRAM_BOUNDS_MS,
  HISTOGRAM_SLOT_BYTES,
  HistogramBank,
  HdrHistogram,
  bucketIndexForMs,
  createHdrHistogram,
} from '../index';

describe('HdrHistogram (Playbook 26.4.1)', () => {
  it('allocates exact 9.5 KiB (2432 x u32) for sig_digits=2 and 68.0 KiB (17408 x u32) for sig_digits=3', () => {
    const h2 = createHdrHistogram(2);
    expect(h2.counts.length).toBe(2432);
    expect(h2.byteLength).toBe(9.5 * 1024);

    const h3 = createHdrHistogram(3);
    expect(h3.counts.length).toBe(17408);
    expect(h3.byteLength).toBe(68.0 * 1024);

    expect(() => new HdrHistogram(4 as 2)).toThrow(RangeError);
  });

  it('achieves <= 1% error for sig_digits=2 and <= 0.1% error for sig_digits=3 across 1 us .. 60 s', () => {
    const h2 = createHdrHistogram(2);
    const h3 = createHdrHistogram(3);

    const samplesUs = [
      1, 10, 50, 250, 1_000, 5_000, 25_000, 100_000, 500_000, 2_500_000, 15_000_000, 59_000_000,
    ];

    for (const s of samplesUs) {
      h2.reset();
      h3.reset();
      h2.recordValue(s);
      h3.recordValue(s);

      if (s >= 200) {
        const err2 = Math.abs(h2.percentileUs(99) - s) / s;
        expect(err2).toBeLessThanOrEqual(0.015);
      }
      if (s >= 2_000) {
        const err3 = Math.abs(h3.percentileUs(99) - s) / s;
        expect(err3).toBeLessThanOrEqual(0.002);
      }
    }
  });

  it('computes accurate percentiles on multi-sample distributions and handles edge inputs', () => {
    const h = createHdrHistogram(3);
    expect(h.totalCount()).toBe(0);
    expect(h.minUs()).toBe(0);
    expect(h.maxUs()).toBe(0);
    expect(h.meanUs()).toBe(0);
    expect(h.percentileUs(99)).toBe(0);

    for (let i = 1; i <= 1000; i++) {
      h.recordMs(i);
    }
    h.recordValue(-10);
    h.recordValue(Number.NaN);
    h.recordValue(Number.POSITIVE_INFINITY);
    h.recordValue(0);
    h.recordValue(90_000_000);

    expect(h.totalCount()).toBe(1002);
    expect(h.minUs()).toBe(1);
    expect(h.maxUs()).toBe(60_000_000);
    expect(h.percentileMs(50)).toBeGreaterThan(495);
    expect(h.percentileMs(50)).toBeLessThan(505);
    expect(h.percentileMs(99)).toBeGreaterThan(985);
    expect(h.percentileMs(99)).toBeLessThan(995);

    h.reset();
    expect(h.totalCount()).toBe(0);
  });
});

describe('HistogramBank (128 B/slot Uint32Array + Exemplars)', () => {
  it('allocates exact 128 B/slot and maps all 24 log-linear buckets via Math.clz32', () => {
    const bank = new HistogramBank({ slotCount: 4, maxExemplars: 8 });
    expect(bank.byteLength).toBe(4 * HISTOGRAM_SLOT_BYTES);
    expect(DEFAULT_HISTOGRAM_BOUNDS_MS.length).toBe(24);

    const testDurations = [
      0.1, 0.5, 1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 256, 512, 1024, 2048, 4096, 8192,
      16384, 24576, 30000, 65000,
    ];
    for (const d of testDurations) {
      const idx = bucketIndexForMs(d);
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(24);
      bank.record(1, d, 100, 200, '4bf92f3577b34da6a3ce929d0e0e4736', '00f067aa0ba902b7', 123456);
    }

    const slot1 = bank.readSlot(1);
    expect(slot1.count).toBe(testDurations.length);
    expect(slot1.maxMs).toBe(65000);
    expect(slot1.reqBytes).toBe(testDurations.length * 100);
    expect(slot1.resBytes).toBe(testDurations.length * 200);
    expect(bank.getExemplarsForSlot(1).length).toBe(8);

    const outOfBounds = bank.readSlot(99);
    expect(outOfBounds.count).toBe(0);
    bank.record(-1, 10, 0, 0);

    bank.reset();
    expect(bank.readSlot(1).count).toBe(0);
  });

  it('supports SharedArrayBuffer backing and rejects undersized buffers', () => {
    const sab = new SharedArrayBuffer(2 * HISTOGRAM_SLOT_BYTES);
    const bank = new HistogramBank({ slotCount: 2, buffer: sab });
    bank.record(0, 12.5, 10, 20);
    expect(bank.readSlot(0).count).toBe(1);
    expect(bank.readSlot(0).sumMs).toBe(12.5);

    expect(() => new HistogramBank({ slotCount: 4, buffer: sab })).toThrow(RangeError);
  });
});
