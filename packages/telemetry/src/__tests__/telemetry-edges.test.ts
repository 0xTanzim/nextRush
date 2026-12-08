import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HistogramBank,
  TelemetryConfigError,
  createSampler,
} from '../index';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('TelemetryConfigError envelope', () => {
  it('omits optional docs and hint when absent', () => {
    const json = new TelemetryConfigError('TELEMETRY_INVALID_CONFIG', 'msg', 'fix').toJSON();
    expect(json.schema).toBe('nextrush.error.v1');
    expect(Object.hasOwn(json, 'docs')).toBe(false);
    expect(Object.hasOwn(json, 'hint')).toBe(false);
    expect(json.severity).toBe('error');
    expect(json.retryable).toBe(false);
  });

  it('includes docs and hint when supplied', () => {
    const json = new TelemetryConfigError('TELEMETRY_UNSAFE_BAGGAGE', 'msg', 'fix', {
      docs: 'https://example.com/docs',
      hint: 'try allowKeys',
      severity: 'warn',
      retryable: true,
    }).toJSON();
    expect(json.docs).toBe('https://example.com/docs');
    expect(json.hint).toBe('try allowKeys');
    expect(json.severity).toBe('warn');
    expect(json.retryable).toBe(true);
  });
});

describe('histogram bank exemplars and duration guards', () => {
  it('sizes the exemplar ring from maxExemplars including one and zero', () => {
    const one = new HistogramBank({ slotCount: 2, maxExemplars: 1 });
    one.record(0, 5, 0, 0, 'a'.repeat(32), 'b'.repeat(16));
    expect(one.getExemplarsForSlot(0)).toHaveLength(1);

    const zero = new HistogramBank({ slotCount: 2, maxExemplars: 0 });
    zero.record(0, 5, 0, 0, 'a'.repeat(32), 'b'.repeat(16));
    expect(zero.getExemplarsForSlot(0)).toEqual([]);
  });

  it('skips empty exemplar slots when a larger ring is only partly filled', () => {
    const bank = new HistogramBank({ slotCount: 2, maxExemplars: 4 });
    bank.record(0, 3, 0, 0, 'a'.repeat(32), 'b'.repeat(16));
    const found = bank.getExemplarsForSlot(0);
    expect(found).toHaveLength(1);
    expect(found[0]?.traceId).toBe('a'.repeat(32));
  });

  it('coerces negative and non-finite durations to zero', () => {
    const bank = new HistogramBank({ slotCount: 2 });
    bank.record(0, -5, 0, 0);
    bank.record(0, Number.NaN, 0, 0);
    bank.record(99, 5, 0, 0);
    const slot = bank.readSlot(0);
    expect(slot.count).toBe(2);
    expect(slot.sumMs).toBe(0);
  });
});

describe('sampler clock edge cases', () => {
  it('falls back to Date.now when performance is unavailable', () => {
    vi.stubGlobal('performance', undefined);
    const sampler = createSampler({ ratio: 0, errorSampleCapPerSec: 1 });
    expect(sampler.shouldPromoteTail({ alreadySampled: false, isError: true, durationMs: 0 })).toEqual({
      sampled: true,
      reason: 'error',
    });
  });

  it('resets the refill clock when time moves backwards', () => {
    let call = 0;
    const sampler = createSampler({
      ratio: 0,
      errorSampleCapPerSec: 1,
      nowMs: () => (call++ === 0 ? 100 : 0),
    });
    expect(sampler.shouldPromoteTail({ alreadySampled: false, isError: true, durationMs: 0 })).toEqual({
      sampled: true,
      reason: 'error',
    });
  });

  it('samples a long trace id below the ratio threshold', () => {
    const sampler = createSampler({ ratio: 0.5 });
    expect(
      sampler.shouldSampleHead({
        traceId: '0'.repeat(29) + '001',
        spanId: 'b'.repeat(16),
        traceFlags: 1,
        sampled: true,
      }),
    ).toEqual({ sampled: true, reason: 'head' });
  });

  it('drops promotions while paused', () => {
    const sampler = createSampler({ ratio: 1 });
    sampler.updateConfig({ paused: true });
    expect(sampler.shouldPromoteTail({ alreadySampled: true, isError: false, durationMs: 0 })).toEqual({
      sampled: false,
      reason: 'dropped',
    });
  });
});
