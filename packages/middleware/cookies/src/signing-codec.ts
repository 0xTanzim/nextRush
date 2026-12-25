import { fromBase64Url, toBase64Url } from '@nextrush/http-codec/encoding';
import { HASH_ALGORITHM, HMAC_ALGORITHM } from './constants.js';

const UTF8_ENCODER = new TextEncoder();

export { fromBase64Url, toBase64Url };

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
