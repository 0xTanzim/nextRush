import { HASH_ALGORITHM, HMAC_ALGORITHM } from './constants.js';

const UTF8_ENCODER = new TextEncoder();

interface Base64Uint8Array extends Uint8Array {
  toBase64?: (options?: { alphabet?: 'base64' | 'base64url'; omitPadding?: boolean }) => string;
}

interface Base64Uint8ArrayCtor {
  fromBase64?: (
    str: string,
    options?: { alphabet?: 'base64' | 'base64url' }
  ) => Uint8Array;
}

const HAS_NATIVE_BASE64URL =
  typeof (Uint8Array.prototype as Base64Uint8Array).toBase64 === 'function' &&
  typeof (Uint8Array as unknown as Base64Uint8ArrayCtor).fromBase64 === 'function';

export function toBase64Url(bytes: Uint8Array): string {
  if (HAS_NATIVE_BASE64URL) {
    return (bytes as Base64Uint8Array).toBase64!({ alphabet: 'base64url', omitPadding: true });
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(str: string): Uint8Array {
  if (HAS_NATIVE_BASE64URL) {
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

export async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    UTF8_ENCODER.encode(secret),
    { name: HMAC_ALGORITHM, hash: HASH_ALGORITHM },
    false,
    ['sign', 'verify']
  );
}

export async function verifyHmac(
  message: string,
  signatureBase64: string,
  key: CryptoKey
): Promise<boolean> {
  try {
    const signatureBytes = fromBase64Url(signatureBase64);
    return await crypto.subtle.verify(
      HMAC_ALGORITHM,
      key,
      signatureBytes as BufferSource,
      UTF8_ENCODER.encode(message)
    );
  } catch {
    return false;
  }
}
