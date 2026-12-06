import { PATTERNS, SUPPORTED_CHARSETS } from '../constants.js';
import type { SupportedCharset } from '../types.js';

export function getContentType(
  headers: Readonly<Record<string, string | string[] | undefined>>
): string | undefined {
  const ct = headers['content-type'];
  if (Array.isArray(ct)) {
    return ct[0];
  }
  return ct;
}

export function getContentLength(
  headers: Readonly<Record<string, string | string[] | undefined>>
): number | undefined {
  const cl = headers['content-length'];
  return parseContentLength(Array.isArray(cl) ? cl[0] : cl);
}

export function parseContentLength(value: string | undefined): number | undefined {
  if (!value || value.length === 0) {
    return undefined;
  }

  let acc = 0;
  for (let i = 0; i < value.length; i++) {
    const d = value.charCodeAt(i) - 48;
    if (d < 0 || d > 9) {
      return undefined;
    }
    acc = acc * 10 + d;
  }
  return Number.isSafeInteger(acc) ? acc : undefined;
}

export function isJsonContentType(contentType: string | undefined): boolean {
  if (!contentType) {
    return false;
  }
  if (
    contentType === 'application/json' ||
    contentType === 'application/json; charset=utf-8'
  ) {
    return true;
  }
  if ((contentType.charCodeAt(0) | 0x20) !== 0x61) {
    return false;
  }
  if (contentType.startsWith('application/')) {
    const semi = contentType.indexOf(';', 12);
    const end = semi === -1 ? contentType.length : semi;
    if (end === 16 && contentType.startsWith('json', 12)) {
      return true;
    }
    if (end >= 17 && contentType.startsWith('+json', end - 5)) {
      return true;
    }
    if (end > 12 && (contentType.charCodeAt(end - 1) | 0x20) !== 0x6e) {
      return false;
    }
  }
  return PATTERNS.JSON_CONTENT_TYPE.test(contentType);
}

export function matchContentType(
  contentType: string | undefined,
  types: readonly string[]
): boolean {
  if (!contentType) {
    return false;
  }

  if (types.length === 1) {
    const single = types[0];
    if (single !== undefined && single !== '*/*' && !single.endsWith('/*')) {
      if (contentType === single) return true;
      const sLen = single.length;
      if (
        contentType.length > sLen &&
        contentType.charCodeAt(sLen) === 0x3b &&
        contentType.startsWith(single)
      ) {
        return true;
      }
    }
  }

  const semicolonIndex = contentType.indexOf(';');
  const rawBase = semicolonIndex === -1 ? contentType : contentType.slice(0, semicolonIndex);
  const baseType = rawBase.trim().toLowerCase();

  for (const type of types) {
    if (type === '*/*') {
      return true;
    }

    if (type.endsWith('/*')) {
      const prefix = type.slice(0, -1);
      if (baseType.startsWith(prefix)) {
        return true;
      }
      continue;
    }

    if (baseType === type) {
      return true;
    }
  }

  return false;
}

export function extractCharset(contentType: string | undefined): string | undefined {
  if (!contentType) {
    return undefined;
  }

  const match = PATTERNS.CHARSET.exec(contentType);
  if (match?.[1]) {
    return match[1].toLowerCase();
  }

  return undefined;
}

export function normalizeCharset(
  charset: string | undefined,
  defaultCharset: SupportedCharset
): SupportedCharset {
  if (!charset) {
    return defaultCharset;
  }

  const normalized = charset.toLowerCase();

  if (SUPPORTED_CHARSETS.has(normalized)) {
    return normalized as SupportedCharset;
  }

  return defaultCharset;
}

export function isCharsetSupported(charset: string): boolean {
  return SUPPORTED_CHARSETS.has(charset.toLowerCase());
}
