import { describe, expect, it } from 'vitest';
import {
  createNonceProvider,
  createNoncedScript,
  createNoncedStyle,
  generateNonce,
} from '../nonce.js';

describe('Adversarial overhaul — Helmet nonce validation & boundary hardening (AO-18)', () => {
  it('rejects non-integer nonce lengths and invalid createNonceProvider lengths', () => {
    expect(() => generateNonce(16.5)).toThrow();
    expect(() => generateNonce(Number.NaN)).toThrow();
    expect(() => createNonceProvider(0)).toThrow();
    expect(() => createNonceProvider(-4)).toThrow();
    expect(() => createNonceProvider(16.5)).toThrow();
  });

  it('rejects single quotes, whitespace, and control chars in createNoncedScript/Style', () => {
    expect(() => createNoncedScript("abc' onload=alert(1)", 'x()')).toThrow();
    expect(() => createNoncedScript('abc def', 'x()')).toThrow();
    expect(() => createNoncedStyle("abc' onload=alert(1)", 'body{}')).toThrow();
    expect(() => createNoncedStyle('abc\r\ndef', 'body{}')).toThrow();
  });
});
