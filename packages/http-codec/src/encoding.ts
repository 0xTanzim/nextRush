interface WithOptionalBase64 {
  toBase64?: (options?: { alphabet?: 'base64' | 'base64url'; omitPadding?: boolean }) => string;
}

interface Base64Uint8ArrayCtor {
  fromBase64?: (str: string, options?: { alphabet?: 'base64' | 'base64url' }) => Uint8Array;
}

const HAS_NATIVE_BASE64 =
  typeof (Uint8Array.prototype as unknown as WithOptionalBase64).toBase64 === 'function' &&
  typeof (Uint8Array as unknown as Base64Uint8ArrayCtor).fromBase64 === 'function';

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function constantTimeEqual(a: string, b: string): boolean {
  const lenA = a.length;
  const lenB = b.length;
  let diff = lenA ^ lenB;
  const max = Math.max(lenA, lenB);
  for (let i = 0; i < max; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export function toBase64(bytes: Uint8Array): string {
  if (HAS_NATIVE_BASE64) {
    return (bytes as unknown as WithOptionalBase64).toBase64!();
  }
  if (typeof globalThis.btoa === 'function') {
    const chunk = 8192;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    result += B64_CHARS[a >> 2] ?? '';
    result += B64_CHARS[((a & 3) << 4) | (b >> 4)] ?? '';
    result += i + 1 < bytes.length ? (B64_CHARS[((b & 15) << 2) | (c >> 6)] ?? '') : '=';
    result += i + 2 < bytes.length ? (B64_CHARS[c & 63] ?? '') : '=';
  }
  return result;
}

export function fromBase64(str: string): Uint8Array {
  if (str.length === 0) return new Uint8Array(0);
  if (HAS_NATIVE_BASE64) {
    return (Uint8Array as unknown as Base64Uint8ArrayCtor).fromBase64!(str);
  }
  const binary = atob(str);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function toBase64Url(bytes: Uint8Array): string {
  if (HAS_NATIVE_BASE64) {
    return (bytes as unknown as WithOptionalBase64).toBase64!({ alphabet: 'base64url', omitPadding: true });
  }
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(str: string): Uint8Array {
  if (HAS_NATIVE_BASE64) {
    return (Uint8Array as unknown as Base64Uint8ArrayCtor).fromBase64!(str, {
      alphabet: 'base64url',
    });
  }
  const padding = (4 - (str.length % 4)) % 4;
  const base64 = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padding);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const UTF8_ENCODER = new TextEncoder();

export interface HmacKeyCache {
  getOrImport(secret: string): CryptoKey | Promise<CryptoKey>;
  clear(): void;
}

export function createHmacKeyCache(
  maxKeys = 10,
  hash: 'SHA-256' | 'SHA-512' = 'SHA-256'
): HmacKeyCache {
  const cache = new Map<string, CryptoKey | Promise<CryptoKey>>();
  return {
    getOrImport(secret: string): CryptoKey | Promise<CryptoKey> {
      const cached = cache.get(secret);
      if (cached !== undefined) {
        cache.delete(secret);
        cache.set(secret, cached);
        return cached;
      }
      const pending = crypto.subtle
        .importKey('raw', UTF8_ENCODER.encode(secret), { name: 'HMAC', hash }, false, [
          'sign',
          'verify',
        ])
        .then(
          (key) => {
            if (cache.get(secret) === pending) cache.set(secret, key);
            return key;
          },
          (err: unknown) => {
            if (cache.get(secret) === pending) cache.delete(secret);
            throw err;
          }
        );
      if (cache.size >= maxKeys) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      cache.set(secret, pending);
      return pending;
    },
    clear(): void {
      cache.clear();
    },
  };
}
