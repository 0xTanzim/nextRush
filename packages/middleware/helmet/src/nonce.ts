import { HelmetError } from './errors.js';
import { isValidNonce } from './validation.js';

const DEFAULT_NONCE_LENGTH = 16;

function toBase64(bytes: Uint8Array): string {
  const nativeToBase64 = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (typeof nativeToBase64 === 'function') {
    return nativeToBase64.call(bytes);
  }
  if (typeof globalThis.btoa === 'function') {
    const CHUNK = 8192;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    result += CHARS[a >> 2];
    result += CHARS[((a & 3) << 4) | (b >> 4)];
    result += i + 1 < bytes.length ? CHARS[((b & 15) << 2) | (c >> 6)] : '=';
    result += i + 2 < bytes.length ? CHARS[c & 63] : '=';
  }
  return result;
}

export function generateNonce(length: number = DEFAULT_NONCE_LENGTH): string {
  if (!Number.isInteger(length) || length < 1) {
    throw new HelmetError(
      'HELMET_INVALID_NONCE_LENGTH',
      '[@nextrush/helmet] Nonce length must be a positive integer.'
    );
  }
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return toBase64(bytes);
}

export function generateCspNonce(length: number = DEFAULT_NONCE_LENGTH): string {
  const nonce = generateNonce(length);
  return `'nonce-${nonce}'`;
}

export function extractNonce(cspNonce: string): string | null {
  const match = /^'nonce-([A-Za-z0-9+/]+=*)'$/.exec(cspNonce);
  return match?.[1] ?? null;
}

export function createNonceProvider(length: number = DEFAULT_NONCE_LENGTH): () => string {
  if (!Number.isInteger(length) || length < 1) {
    throw new HelmetError(
      'HELMET_INVALID_NONCE_LENGTH',
      '[@nextrush/helmet] Nonce length must be a positive integer.'
    );
  }
  if (length < 16) {
    console.warn(
      `[@nextrush/helmet] Nonce length ${length} is less than recommended minimum (16 bytes).`
    );
  }

  return () => generateNonce(length);
}

export function validateNonce(nonce: string): string | null {
  const raw = nonce.startsWith("'nonce-") ? extractNonce(nonce) : nonce;

  if (!raw || !isValidNonce(raw)) {
    return null;
  }

  return raw;
}

function hasUnsafeHtmlNonceChar(nonce: string): boolean {
  for (let i = 0; i < nonce.length; i++) {
    const code = nonce.charCodeAt(i);
    if (
      code <= 0x20 ||
      code === 0x7f ||
      code === 0x22 ||
      code === 0x27 ||
      code === 0x3c ||
      code === 0x3e ||
      code === 0x5c
    ) {
      return true;
    }
  }
  return false;
}

export function createNoncedScript(nonce: string, content: string): string {
  if (hasUnsafeHtmlNonceChar(nonce)) {
    throw new HelmetError(
      'HELMET_UNSAFE_NONCE',
      '[@nextrush/helmet] Nonce contains unsafe characters for HTML attribute embedding.'
    );
  }
  const escaped = content.replace(/<\//g, '<\\/');
  return `<script nonce="${nonce}">${escaped}</script>`;
}

export function createNoncedStyle(nonce: string, content: string): string {
  if (hasUnsafeHtmlNonceChar(nonce)) {
    throw new HelmetError(
      'HELMET_UNSAFE_NONCE',
      '[@nextrush/helmet] Nonce contains unsafe characters for HTML attribute embedding.'
    );
  }
  const escaped = content.replace(/<\//g, '<\\/');
  return `<style nonce="${nonce}">${escaped}</style>`;
}
