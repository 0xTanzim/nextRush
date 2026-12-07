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
const SENSITIVE_KEY_SUBSTRINGS = [
  'password',
  'passwd',
  'secret',
  'api_key',
  'apikey',
  'private_key',
  'access_key',
  'credential',
  'db.statement',
] as const;

const AKIA_RE = /AKIA[0-9A-Z]{16}/;
const URL_USERINFO_RE = /:\/\/[^/\s:@]+:[^/\s@]+@/g;

function looksLikeJwt(value: string): boolean {
  if (!value.startsWith('eyJ')) return false;
  const firstDot = value.indexOf('.');
  if (firstDot <= 3) return false;
  const secondDot = value.indexOf('.', firstDot + 1);
  return secondDot > firstDot + 4 && value.slice(firstDot + 1, firstDot + 4) === 'eyJ';
}

function hasTokenSegment(lowerKey: string): boolean {
  return (
    lowerKey.endsWith('_token') ||
    lowerKey.endsWith('.token') ||
    lowerKey.endsWith('-token')
  );
}

function isSensitiveAttributeKey(lowerKey: string): boolean {
  if (hasTokenSegment(lowerKey)) return true;
  for (let i = 0; i < SENSITIVE_KEY_SUBSTRINGS.length; i++) {
    if (lowerKey.includes(SENSITIVE_KEY_SUBSTRINGS[i]!)) {
      return true;
    }
  }
  return false;
}

export function scrubSecretString(value: string): string {
  const len = value.length;
  if (len < 8) return value;

  let mask = 0;
  for (let i = 0; i < len; i++) {
    const c = value.charCodeAt(i);
    if (c === 0x20) mask |= 1;
    else if (c === 0x5f) mask |= 2;
    else if (c === 0x2d) mask |= 4;
    else if (c === 0x2e) mask |= 8;
    else if (c === 0x41) mask |= 16;
    else if (c === 0x3a) mask |= 32;
    else if (c === 0x40) mask |= 64;
  }

  if (mask === 0) return value;

  let out = value;

  if ((mask & 4) !== 0 && out.includes('-----BEGIN ')) {
    return REDACTED_VALUE;
  }
  if ((mask & 16) !== 0 && AKIA_RE.test(out)) {
    return REDACTED_VALUE;
  }
  if ((mask & 8) !== 0 && looksLikeJwt(out)) {
    return REDACTED_VALUE;
  }
  if ((mask & 2) !== 0) {
    for (let i = 0; i < 3; i++) {
      if (out.includes(SECRET_PREFIXES[i]!)) {
        return REDACTED_VALUE;
      }
    }
  }
  if ((mask & 4) !== 0 && out.includes('xoxb-')) {
    return REDACTED_VALUE;
  }
  if ((mask & 96) === 96 && URL_USERINFO_RE.test(out)) {
    out = out.replace(URL_USERINFO_RE, `://${REDACTED_VALUE}@`);
  }
  if ((mask & 1) !== 0) {
    const lower = out.toLowerCase();
    if (lower.startsWith('bearer ')) {
      return `Bearer ${REDACTED_VALUE}`;
    }
    if (lower.startsWith('basic ')) {
      return REDACTED_VALUE;
    }
    const bearerIdx = lower.indexOf('bearer ');
    if (bearerIdx > 0) {
      return `${out.slice(0, bearerIdx)}Bearer ${REDACTED_VALUE}`;
    }
    const basicIdx = lower.indexOf('basic ');
    if (basicIdx > 0) {
      return `${out.slice(0, basicIdx)}Basic ${REDACTED_VALUE}`;
    }
  }

  return out;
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
  const capturePromptContent = options.capturePromptContent === true;
  const customRedact = options.redactAttribute;

  const redactAttr = (key: string, value: unknown): AttributeValue | undefined => {
    const c0 = key.charCodeAt(0) | 0x20;
    const lowerKey = key.toLowerCase();

    if (c0 === 0x68) {
      if (lowerKey.startsWith('http.request.header.') || lowerKey.startsWith('http.response.header.')) {
        const headerName = lowerKey.slice(lowerKey.lastIndexOf('.') + 1);
        if (deniedSet.has(headerName)) {
          return REDACTED_VALUE;
        }
      }
      if (lowerKey === 'http.request.body' && value !== undefined) {
        return REDACTED_VALUE;
      }
    } else if (c0 === 0x75) {
      if (lowerKey === 'url.query' && !captureQueryString) {
        return REDACTED_VALUE;
      }
    } else if (c0 === 0x67 && !capturePromptContent) {
      if (
        lowerKey === 'gen_ai.prompt' ||
        lowerKey === 'gen_ai.completion' ||
        lowerKey === 'gen_ai.input.messages' ||
        lowerKey === 'gen_ai.output.messages'
      ) {
        return REDACTED_VALUE;
      }
    }

    if (isSensitiveAttributeKey(lowerKey)) {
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
      return clampString(scrubSecrets ? scrubSecretString(value) : value);
    },

    redactHeaders(headers: Readonly<Record<string, string | undefined>>): Record<string, string> {
      const out: Record<string, string> = Object.create(null) as Record<string, string>;
      for (const key in headers) {
        if (!Object.hasOwn(headers, key)) continue;
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
        const val = headers[key];
        if (val === undefined) continue;
        const lower = key.toLowerCase();
        if (lower === '__proto__' || lower === 'constructor' || lower === 'prototype') continue;
        out[lower] = deniedSet.has(lower)
          ? REDACTED_VALUE
          : clampString(scrubSecrets ? scrubSecretString(val) : val);
      }
      return out;
    },

    redactAttributeValue: redactAttr,

    redactAttributes(attrs: Readonly<Record<string, unknown>> | undefined): Record<string, AttributeValue> | undefined {
      if (!attrs) return undefined;
      const out: Record<string, AttributeValue> = Object.create(null) as Record<string, AttributeValue>;
      let hasKeys = false;
      for (const key in attrs) {
        if (!Object.hasOwn(attrs, key)) continue;
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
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
