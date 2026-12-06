import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearKeyCache,
  signCookie,
  unsignCookie,
  unsignCookieWithRotation,
} from '../signing.js';

afterEach(() => {
  clearKeyCache();
});

describe('SEC-07: name-bound signatures', () => {
  it('rejects a value signed for one cookie name when presented under another', async () => {
    const signed = await signCookie('tier', 'premium', 'secret');
    const result = await unsignCookie('user', signed, 'secret');
    expect(result).toBeUndefined();
  });

  it('verifies when the same name is used at sign and verify time', async () => {
    const signed = await signCookie('tier', 'premium', 'secret');
    const result = await unsignCookie('tier', signed, 'secret');
    expect(result).toBe('premium');
  });

  it('rejects when the name differs by case (names are not folded)', async () => {
    const signed = await signCookie('Tier', 'premium', 'secret');
    const result = await unsignCookie('tier', signed, 'secret');
    expect(result).toBeUndefined();
  });
});

describe('SEC-07: embedded expiry', () => {
  it('rejects a signed payload past its configured maxAge', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const signed = await signCookie('session', 'abc', 'secret', { maxAge: 10 });
    vi.setSystemTime(11_001);
    const result = await unsignCookie('session', signed, 'secret', { maxAge: 10 });
    expect(result).toBeUndefined();
    vi.useRealTimers();
  });

  it('accepts a signed payload within its configured maxAge', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const signed = await signCookie('session', 'abc', 'secret', { maxAge: 10 });
    vi.setSystemTime(9_000);
    const result = await unsignCookie('session', signed, 'secret', { maxAge: 10 });
    expect(result).toBe('abc');
    vi.useRealTimers();
  });

  it('does not enforce expiry when maxAge is not passed at verify time', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const signed = await signCookie('session', 'abc', 'secret', { maxAge: 10 });
    vi.setSystemTime(999_999);
    const result = await unsignCookie('session', signed, 'secret');
    expect(result).toBe('abc');
    vi.useRealTimers();
  });
});

describe('SEC-07: separator round-trip', () => {
  it('round-trips a value containing the signature separator character byte-for-byte', async () => {
    const original = 'user.data.here';
    const signed = await signCookie('session', original, 'secret');
    const result = await unsignCookie('session', signed, 'secret');
    expect(result).toBe(original);
  });

  it('round-trips a value that looks like a numeric issuedAt segment', async () => {
    const original = '1700000000000';
    const signed = await signCookie('session', original, 'secret');
    const result = await unsignCookie('session', signed, 'secret');
    expect(result).toBe(original);
  });

  it('round-trips a value containing multiple consecutive separators', async () => {
    const original = 'a...b';
    const signed = await signCookie('session', original, 'secret');
    const result = await unsignCookie('session', signed, 'secret');
    expect(result).toBe(original);
  });
});

describe('SEC-07: legacy value-only signature rejection', () => {
  it('rejects a legacy (bare-value HMAC) signature by default', async () => {
    const legacySigned = await legacySignForTest('hello', 'secret');
    const result = await unsignCookie('session', legacySigned, 'secret');
    expect(result).toBeUndefined();
  });
});

describe('SEC-07: key rotation', () => {
  it('verifies a new-format signature with the current key via rotation', async () => {
    const signed = await signCookie('session', 'abc', 'new-secret');
    const result = await unsignCookieWithRotation('session', signed, { current: 'new-secret' });
    expect(result).toBe('abc');
  });

  it('verifies a new-format signature with a previous key via rotation', async () => {
    const signed = await signCookie('session', 'abc', 'old-secret');
    const result = await unsignCookieWithRotation('session', signed, {
      current: 'new-secret',
      previous: ['old-secret'],
    });
    expect(result).toBe('abc');
  });
});

async function legacySignForTest(value: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(value));
  const bytes = new Uint8Array(signature);
  let base64 = btoa(String.fromCharCode(...bytes));
  base64 = base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${value}.${base64}`;
}
