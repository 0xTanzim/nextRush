import type { RedactionOptions } from './types';

export const DEFAULT_DENIED_HEADERS: readonly string[] = [
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'x-csrf-token',
];

export const MAX_ATTRIBUTE_LENGTH = 1024;
export const REDACTED_VALUE = '[REDACTED]';
export const REDACTED_ERROR_VALUE = '[REDACTED_ERROR]';

export type AttributeValue = string | number | boolean;

export interface Redactor {
  isDeniedHeader(name: string): boolean;
  redactUrl(rawUrl: string): string;
  redactHeader(name: string, value: string): string;
  redactHeaders(headers: Readonly<Record<string, string | undefined>>): Record<string, string>;
  redactAttributeValue(key: string, value: unknown): AttributeValue | undefined;
  redactAttributes(attrs: Readonly<Record<string, unknown>> | undefined): Record<string, AttributeValue> | undefined;
}

function clampString(val: string): string {
  if (val.length <= MAX_ATTRIBUTE_LENGTH) return val;
  return `${val.slice(0, MAX_ATTRIBUTE_LENGTH - 3)}...`;
}

function toAttributePrimitive(value: unknown): AttributeValue | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') return clampString(value);
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'boolean') return value;
  if (typeof value === 'symbol' || typeof value === 'bigint' || typeof value === 'function') {
    return clampString(value.toString());
  }
  try {
    return clampString(JSON.stringify(value));
  } catch {
    return REDACTED_ERROR_VALUE;
  }
}

export function createRedactor(options: RedactionOptions = {}): Redactor {
  const deniedSet = new Set<string>(DEFAULT_DENIED_HEADERS);
  if (options.denyHeaders) {
    for (const h of options.denyHeaders) {
      deniedSet.add(h.toLowerCase());
    }
  }
  const captureQueryString = options.captureQueryString === true;
  const customRedact = options.redactAttribute;

  const redactAttr = (key: string, value: unknown): AttributeValue | undefined => {
    const lowerKey = key.toLowerCase();
    if (lowerKey.startsWith('http.request.header.') || lowerKey.startsWith('http.response.header.')) {
      const headerName = lowerKey.slice(lowerKey.lastIndexOf('.') + 1);
      if (deniedSet.has(headerName)) {
        return REDACTED_VALUE;
      }
    }
    if (lowerKey === 'url.query' && !captureQueryString) {
      return REDACTED_VALUE;
    }
    if (lowerKey === 'http.request.body' && value !== undefined) {
      return REDACTED_VALUE;
    }

    if (customRedact) {
      try {
        const result = customRedact(key, value);
        return toAttributePrimitive(result);
      } catch {
        return REDACTED_ERROR_VALUE;
      }
    }

    return toAttributePrimitive(value);
  };

  return {
    isDeniedHeader(name: string): boolean {
      return deniedSet.has(name.toLowerCase());
    },

    redactUrl(rawUrl: string): string {
      if (captureQueryString) return clampString(rawUrl);
      const qIdx = rawUrl.indexOf('?');
      if (qIdx === -1) return clampString(rawUrl);
      return clampString(rawUrl.slice(0, qIdx));
    },

    redactHeader(name: string, value: string): string {
      if (deniedSet.has(name.toLowerCase())) {
        return REDACTED_VALUE;
      }
      return clampString(value);
    },

    redactHeaders(headers: Readonly<Record<string, string | undefined>>): Record<string, string> {
      const out: Record<string, string> = {};
      for (const key of Object.keys(headers)) {
        const val = headers[key];
        if (val === undefined) continue;
        const lower = key.toLowerCase();
        out[lower] = deniedSet.has(lower) ? REDACTED_VALUE : clampString(val);
      }
      return out;
    },

    redactAttributeValue: redactAttr,

    redactAttributes(attrs: Readonly<Record<string, unknown>> | undefined): Record<string, AttributeValue> | undefined {
      if (!attrs) return undefined;
      const out: Record<string, AttributeValue> = {};
      let hasKeys = false;
      for (const key of Object.keys(attrs)) {
        const redacted = redactAttr(key, attrs[key]);
        if (redacted !== undefined) {
          out[key] = redacted;
          hasKeys = true;
        }
      }
      return hasKeys ? out : undefined;
    },
  };
}
