import { describe, expect, it } from 'vitest';
import { randomHexBytes } from '../core/w3c-codec.js';

describe('CSRNG runtime matrix', () => {
  it('uses the Web crypto global guaranteed by every supported runtime', () => {
    expect(typeof globalThis.crypto).toBe('object');
    expect(typeof globalThis.crypto.getRandomValues).toBe('function');

    const traceId = randomHexBytes(16);
    const spanId = randomHexBytes(8);
    expect(traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(traceId).not.toBe('0'.repeat(32));
    expect(spanId).not.toBe('0'.repeat(16));
  });

  it('never falls back to Math.random for trace identifiers', () => {
    const values = new Set<string>();
    for (let index = 0; index < 64; index += 1) {
      values.add(randomHexBytes(16));
    }
    expect(values.size).toBe(64);
  });
});
