import { toBase64 } from '@nextrush/http-codec/encoding';
import { HelmetError } from './errors.js';
import { isValidNonce } from './validation.js';

const DEFAULT_NONCE_LENGTH = 16;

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
      `[@nextrush/helmet] Nonce length ${String(length)} is less than recommended minimum (16 bytes).`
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
