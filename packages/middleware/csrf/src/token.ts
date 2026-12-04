/**
 * @nextrush/csrf - Token Engine
 *
 * HMAC-SHA256 based CSRF token generation and validation.
 * Uses Web Crypto API exclusively for cross-runtime compatibility.
 *
 * Token format: `<hmac-hex>.<random-hex>`
 *
 * HMAC message payload (OWASP recommended):
 *   `<sessionId.length>!<sessionId>!<random.length>!<randomHex>`
 *
 * When no session identifier is available:
 *   `<random.length>!<randomHex>`
 *
 * @packageDocumentation
 */

import {
  DEFAULT_TOKEN_SIZE,
  HASH_ALGORITHM,
  HMAC_ALGORITHM,
  TOKEN_SEPARATOR,
} from './constants.js';


const UTF8_ENCODER = new TextEncoder();

const HEX_ENCODE_LUT: readonly string[] = Array.from({ length: 256 }, (_, i) =>
  i.toString(16).padStart(2, '0')
);

// Strictly lowercase 0-9a-f matching HEX_REGEX = /^[0-9a-f]+$/.
const HEX_DECODE_LUT = new Int16Array(128).fill(-1);
for (let i = 0; i <= 9; i++) HEX_DECODE_LUT[48 + i] = i;
for (let i = 0; i < 6; i++) HEX_DECODE_LUT[97 + i] = 10 + i;

const KEY_CACHE = new Map<string, CryptoKey | Promise<CryptoKey>>();
const MAX_CACHED_KEYS = 10;

function importKey(secret: string): CryptoKey | Promise<CryptoKey> {
  const cached = KEY_CACHE.get(secret);
  if (cached) return cached;

  const pending = crypto.subtle
    .importKey(
      'raw',
      UTF8_ENCODER.encode(secret),
      { name: HMAC_ALGORITHM, hash: HASH_ALGORITHM },
      false,
      ['sign', 'verify']
    )
    .then(
      (key) => {
        if (KEY_CACHE.get(secret) === pending) {
          KEY_CACHE.set(secret, key);
        }
        return key;
      },
      (err: unknown) => {
        if (KEY_CACHE.get(secret) === pending) {
          KEY_CACHE.delete(secret);
        }
        throw err;
      }
    );

  if (KEY_CACHE.size >= MAX_CACHED_KEYS) {
    const firstKey = KEY_CACHE.keys().next().value;
    if (firstKey !== undefined) KEY_CACHE.delete(firstKey);
  }

  KEY_CACHE.set(secret, pending);
  return pending;
}

/**
 * Clear the internal CryptoKey cache. Exposed for testing.
 * @internal
 */
export function clearKeyCache(): void {
  KEY_CACHE.clear();
}


let blindingKeyPromise: Promise<CryptoKey> | undefined;

/**
 * Lazily generate and cache the HMAC blinding key used by `constantTimeEqual`.
 *
 * Generated once per process from `crypto.getRandomValues()`, never from a
 * literal string, so the comparison result cannot be reproduced from source.
 */
function getBlindingKey(): Promise<CryptoKey> {
  if (!blindingKeyPromise) {
    const keyBytes = new Uint8Array(32);
    crypto.getRandomValues(keyBytes);
    blindingKeyPromise = crypto.subtle.importKey(
      'raw',
      keyBytes as ArrayBufferView<ArrayBuffer>,
      { name: HMAC_ALGORITHM, hash: HASH_ALGORITHM },
      false,
      ['sign', 'verify']
    );
  }
  return blindingKeyPromise;
}

/**
 * Reset the cached blinding key. Exposed for testing.
 * @internal
 */
export function clearBlindingKeyCache(): void {
  blindingKeyPromise = undefined;
}


/** Hex length of an HMAC-SHA256 digest (32 bytes). */
const HMAC_HEX_LENGTH = 64;

/**
 * Structural pre-check for a `<hmac-hex>.<random-hex>` token, run before any
 * cryptographic operation so a malformed token costs zero `crypto.subtle` calls.
 */
export function isValidTokenShape(token: unknown): token is string {
  if (typeof token !== 'string' || token.length === 0) return false;

  const separatorIndex = token.indexOf(TOKEN_SEPARATOR);
  if (separatorIndex === -1) return false;

  const hmacHex = token.substring(0, separatorIndex);
  const randomHex = token.substring(separatorIndex + 1);

  if (hmacHex.length !== HMAC_HEX_LENGTH) return false;
  if (randomHex.length === 0) return false;

  return isValidHex(hmacHex) && isValidHex(randomHex);
}


function toHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += HEX_ENCODE_LUT[bytes[i]!]!;
  }
  return hex;
}

function fromHexChecked(hex: string): Uint8Array | null {
  const len = hex.length;
  if (len === 0 || (len & 1) !== 0) return null;
  const out = new Uint8Array(len >>> 1);
  for (let i = 0, j = 0; i < out.length; i++, j += 2) {
    const c1 = hex.charCodeAt(j);
    const c2 = hex.charCodeAt(j + 1);
    const hi = c1 < 128 ? HEX_DECODE_LUT[c1]! : -1;
    const lo = c2 < 128 ? HEX_DECODE_LUT[c2]! : -1;
    if ((hi | lo) < 0) return null;
    out[i] = (hi << 4) | lo;
  }
  return out;
}

/**
 * Branchless constant-time ASCII string comparison for fixed-shape CSRF tokens
 * (`isValidTokenShape` already verified both inputs before calling).
 * @internal
 */
export function constantTimeTokenEqual(a: string, b: string): boolean {
  const aLen = a.length;
  const bLen = b.length;
  let diff = aLen ^ bLen;
  const maxLen = aLen > bLen ? aLen : bLen;
  for (let i = 0; i < maxLen; i++) {
    const ca = i < aLen ? a.charCodeAt(i) : 0;
    const cb = i < bLen ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}


/**
 * Build the HMAC message payload following OWASP's recommended format.
 *
 * With session:    `<sessionId.length>!<sessionId>!<randomHex.length>!<randomHex>`
 * Without session: `<randomHex.length>!<randomHex>`
 */
function buildMessage(randomHex: string, sessionId?: string): string {
  if (sessionId) {
    return `${String(sessionId.length)}!${sessionId}!${String(randomHex.length)}!${randomHex}`;
  }
  return `${String(randomHex.length)}!${randomHex}`;
}


/**
 * Generate a CSRF token using HMAC-SHA256.
 *
 * @param secret - HMAC secret key
 * @param sessionId - Optional session identifier for token binding
 * @param tokenSize - Size of random value in bytes
 * @returns Token string in format `<hmac-hex>.<random-hex>`
 */
export async function generateToken(
  secret: string,
  sessionId?: string,
  tokenSize: number = DEFAULT_TOKEN_SIZE
): Promise<string> {
  const randomBytes = new Uint8Array(tokenSize);
  crypto.getRandomValues(randomBytes);
  const randomHex = toHex(randomBytes);

  const message = buildMessage(randomHex, sessionId);
  const key = await importKey(secret);
  const signature = await crypto.subtle.sign(HMAC_ALGORITHM, key, UTF8_ENCODER.encode(message));
  const hmacHex = toHex(new Uint8Array(signature));

  return `${hmacHex}${TOKEN_SEPARATOR}${randomHex}`;
}


/**
 * Validate a CSRF token against its HMAC signature.
 *
 * @param token - The full token string (`<hmac-hex>.<random-hex>`)
 * @param secret - HMAC secret key
 * @param sessionId - Optional session identifier (must match what was used in generation)
 * @returns `true` if the token is valid, `false` otherwise
 */
export async function validateToken(
  token: string,
  secret: string,
  sessionId?: string
): Promise<boolean> {
  if (!token || typeof token !== 'string') return false;

  const separatorIndex = token.indexOf(TOKEN_SEPARATOR);
  if (separatorIndex === -1) return false;

  const hmacHex = token.substring(0, separatorIndex);
  const randomHex = token.substring(separatorIndex + 1);

  if (!isValidHex(randomHex)) return false;
  const signatureBytes = fromHexChecked(hmacHex);
  if (signatureBytes === null) return false;

  const message = buildMessage(randomHex, sessionId);
  const key = await importKey(secret);

  // Use crypto.subtle.verify for constant-time comparison (implementation-provided)
  return crypto.subtle.verify(
    HMAC_ALGORITHM,
    key,
    signatureBytes as ArrayBufferView<ArrayBuffer>,
    UTF8_ENCODER.encode(message)
  );
}


/**
 * Constant-time string comparison to prevent timing attacks.
 *
 * Compares two strings byte-by-byte without short-circuiting.
 * Uses HMAC-based comparison for true constant-time guarantees
 * (XOR comparison can still leak length in some JS engines).
 *
 * The blinding key is a per-process random value (see `getBlindingKey`),
 * imported once and cached — never a compile-time literal, never re-imported
 * per call.
 */
export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  if (typeof a !== 'string' || typeof b !== 'string') return false;

  const key = await getBlindingKey();
  const sigA = await crypto.subtle.sign(HMAC_ALGORITHM, key, UTF8_ENCODER.encode(a));
  return crypto.subtle.verify(HMAC_ALGORITHM, key, sigA, UTF8_ENCODER.encode(b));
}

function isValidHex(str: string): boolean {
  const len = str.length;
  if (len === 0) return false;
  for (let i = 0; i < len; i++) {
    const c = str.charCodeAt(i);
    if (c >= 128 || HEX_DECODE_LUT[c] === -1) return false;
  }
  return true;
}
