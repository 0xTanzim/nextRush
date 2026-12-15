import { describe, expect, it } from 'vitest';
import { bufferToString } from '../utils/buffer.js';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('bufferToString — runtime-agnostic decode', () => {
  it('decodes a small UTF-8 Uint8Array (not just Buffer)', () => {
    expect(bufferToString(enc('héllo'))).toBe('héllo');
    const original = 'あ'.repeat(2000);
    expect(bufferToString(enc(original))).toBe(original);
    expect(bufferToString(new Uint8Array(0))).toBe('');
  });

  it('honors dashed charset aliases without throwing (BP-4)', () => {
    const bytes = new Uint8Array(new Uint16Array([0x68, 0x69]).buffer);
    expect(bufferToString(bytes, 'utf-16le')).toBe('hi');
    expect(bufferToString(bytes, 'ucs-2')).toBe('hi');
    expect(bufferToString(new Uint8Array([0xe9]), 'latin1')).toBe('é');
  });
});
