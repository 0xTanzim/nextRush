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

const SECRET_PREFIXES = ['sk_live_', 'sk_test_', 'ghp_', 'xoxb-'] as const;

function looksLikeJwt(value: string): boolean {
  if (!value.startsWith('eyJ')) return false;
  const firstDot = value.indexOf('.');
  if (firstDot <= 3) return false;
  const secondDot = value.indexOf('.', firstDot + 1);
  return secondDot > firstDot + 4 && value.slice(firstDot + 1, firstDot + 4) === 'eyJ';
}

function scrubSecretString(value: string): string {
  if (value.length < 8) return value;
  const lower = value.toLowerCase();
  if (lower.startsWith('bearer ')) {
    return `Bearer ${REDACTED_VALUE}`;
  }
  if (looksLikeJwt(value)) {
    return REDACTED_VALUE;
  }
  for (let i = 0; i < SECRET_PREFIXES.length; i++) {
    const prefix = SECRET_PREFIXES[i]!;
    if (value.includes(prefix)) {
      return REDACTED_VALUE;
    }
  }
  const bearerIdx = lower.indexOf('bearer ');
  if (bearerIdx > 0) {
    return `${value.slice(0, bearerIdx)}Bearer ${REDACTED_VALUE}`;
  }
  return value;
}

function toAttributePrimitive(value: unknown, scrubSecrets: boolean): AttributeValue | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') {
    const safe = scrubSecrets ? scrubSecretString(value) : value;
    return clampString(safe);
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'boolean') return value;
  if (typeof value === 'symbol' || typeof value === 'bigint' || typeof value === 'function') {
    return clampString(value.toString());
  }
  try {
    const serialized = JSON.stringify(value);
    return clampString(scrubSecrets ? scrubSecretString(serialized) : serialized);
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
  const scrubSecrets = options.scrubSecrets !== false;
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
        return toAttributePrimitive(result, scrubSecrets);
      } catch {
        return REDACTED_ERROR_VALUE;
      }
    }

    return toAttributePrimitive(value, scrubSecrets);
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
