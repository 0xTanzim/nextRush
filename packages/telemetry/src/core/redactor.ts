import { isForbiddenProtoKey } from '@nextrush/http-codec/metadata';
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

const HTTP_REQUEST_HEADER_PREFIX = 'http.request.header.';
const HTTP_RESPONSE_HEADER_PREFIX = 'http.response.header.';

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

const OPAQUE_CREDENTIAL_MIN_LENGTH = 7;
const OPAQUE_ALLOWED_KEYS: ReadonlySet<string> = new Set([
  'trace_id',
  'span_id',
  'parent_span_id',
  'trace_flags',
  'trace_state',
  'enduser.id',
  'http.request.method',
  'http.response.status_code',
  'http.route',
  'db.system',
  'server.address',
  'nextrush.event.schema',
  'nextrush.tenant.id',
  'nextrush.tenant.region',
  'nextrush.tenant.cell',
  'nextrush.tenant.tier',
  'nextrush.error.fingerprint',
  'nextrush.error.operator_fingerprint',
  'error.type',
  'error.handled',
]);
const OPAQUE_ALLOWED_KEY_SUFFIXES: readonly string[] = [
  '.method',
  '.name',
  '.version',
  '.type',
  '.tier',
  '.system',
  '.schema',
  '.address',
  '.host',
  '.port',
  '.status_code',
  '.kind',
  '.model',
  '.signal',
];
const OPAQUE_ALLOWED_HEADERS: ReadonlySet<string> = new Set([
  'traceparent',
  'tracestate',
  'x-request-id',
  'x-correlation-id',
  'x-trace-id',
  'x-amzn-trace-id',
  'content-type',
  'content-length',
  'accept',
  'accept-encoding',
  'accept-language',
  'host',
  'connection',
  'user-agent',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
]);
const CREDENTIAL_KEY_SEGMENTS: ReadonlySet<string> = new Set([
  'token',
  'secret',
  'secrets',
  'key',
  'keys',
  'apikey',
  'password',
  'passwd',
  'credential',
  'credentials',
  'auth',
  'authorization',
  'sig',
  'signature',
]);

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

const OPAQUE_RUN_RE = /^[A-Za-z0-9+_-]+$/;
const HEX_TOKEN_RE = /^[0-9a-fA-F]{16,}$/;
const SIMPLE_SLUG_RE = /^(?:[a-z]{2,}|[A-Z][a-z]+)[_-]?[0-9]{1,8}$/;
const VERSION_SLUG_RE = /^v[0-9]+(?:alpha|beta|rc)[0-9]+$/i;
const DATE_SLUG_RE =
  /^(?:(?:[a-z]{2,16}|v[0-9]{1,3})[-_])?(?:19|20)[0-9]{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])$/;

function isOpaqueCredentialShaped(value: string, minLength = OPAQUE_CREDENTIAL_MIN_LENGTH): boolean {
  if (value.length < minLength) return false;
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 0x3d) {
    end -= 1;
  }
  const hasPadding = end < value.length;
  const core = hasPadding ? value.slice(0, end) : value;
  if (core.length < minLength) return false;
  if (!OPAQUE_RUN_RE.test(core)) return false;
  if (HEX_TOKEN_RE.test(core)) return true;

  let hasDigit = false;
  let hasLetter = false;
  let transitions = 0;
  let prevKind = 0;
  for (let i = 0; i < core.length; i++) {
    const c = core.charCodeAt(i);
    let kind = 0;
    if (c >= 0x30 && c <= 0x39) {
      hasDigit = true;
      kind = 1;
    } else if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) {
      hasLetter = true;
      kind = 2;
    }
    if (kind !== 0) {
      if (prevKind !== 0 && prevKind !== kind) transitions++;
      prevKind = kind;
    }
  }

  if (hasPadding && hasDigit && hasLetter) return true;
  if (!hasDigit || !hasLetter) return false;
  if (SIMPLE_SLUG_RE.test(core) || VERSION_SLUG_RE.test(core) || DATE_SLUG_RE.test(core)) {
    return false;
  }
  return transitions >= 2 || core.length >= 16;
}

function isAllowListedOpaqueKey(lowerKey: string): boolean {
  if (hasCredentialSegment(lowerKey)) return false;
  if (OPAQUE_ALLOWED_KEYS.has(lowerKey)) return true;
  for (const suffix of OPAQUE_ALLOWED_KEY_SUFFIXES) {
    if (lowerKey.endsWith(suffix)) return true;
  }
  return false;
}

function hasCredentialSegment(lowerName: string): boolean {
  const len = lowerName.length;
  let start = 0;
  for (let i = 0; i <= len; i++) {
    if (i === len) {
      if (i > start && CREDENTIAL_KEY_SEGMENTS.has(lowerName.slice(start, i))) return true;
      break;
    }
    const c = lowerName.charCodeAt(i);
    if (c === 0x2e || c === 0x5f || c === 0x2d) {
      if (i > start && CREDENTIAL_KEY_SEGMENTS.has(lowerName.slice(start, i))) return true;
      start = i + 1;
    }
  }
  return false;
}

function isCredentialIntentKey(lowerKey: string): boolean {
  if (isAllowListedOpaqueKey(lowerKey)) return false;
  return hasCredentialSegment(lowerKey);
}

function isOpaqueHeaderSecret(lowerName: string): boolean {
  if (OPAQUE_ALLOWED_HEADERS.has(lowerName)) return false;
  return hasCredentialSegment(lowerName);
}

function safeDecodeUrlSegment(segment: string): string {
  if (!segment.includes('%')) return segment;
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function isScrubbedSegment(segment: string): boolean {
  if (isOpaqueCredentialShaped(segment)) return true;
  return scrubSecretString(segment) !== segment;
}

function scrubUrlSegment(segment: string): string {
  if (segment.length === 0) return segment;
  if (isScrubbedSegment(segment)) return REDACTED_VALUE;
  const decoded = safeDecodeUrlSegment(segment);
  if (decoded !== segment && isScrubbedSegment(decoded)) return REDACTED_VALUE;
  return segment;
}

function scrubPathPortion(path: string): string {
  if (!path.includes('/')) return scrubUrlSegment(path);
  const segments = path.split('/');
  let changed = false;
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i] ?? '';
    const scrubbed = scrubUrlSegment(segment);
    if (scrubbed !== segment) {
      segments[i] = scrubbed;
      changed = true;
    }
  }
  return changed ? segments.join('/') : path;
}

function scrubQueryValue(value: string): string {
  if (value.length === 0) return value;
  const scrubbed = scrubSecretString(value);
  if (scrubbed !== value) return scrubbed;
  const decoded = safeDecodeUrlSegment(value);
  if (decoded !== value && isScrubbedSegment(decoded)) return REDACTED_VALUE;
  return value;
}

function scrubQueryPortion(query: string): string {
  if (query.length === 0) return query;
  const pairs = query.split('&');
  let changed = false;
  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i] ?? '';
    if (pair.length === 0) continue;
    const eqIdx = pair.indexOf('=');
    if (eqIdx === -1) {
      const scrubbed = scrubUrlSegment(pair);
      if (scrubbed !== pair) {
        pairs[i] = scrubbed;
        changed = true;
      }
      continue;
    }
    const key = pair.slice(0, eqIdx);
    const val = pair.slice(eqIdx + 1);
    if (val.length === 0) continue;
    const lowerKey = safeDecodeUrlSegment(key).toLowerCase();
    if (isSensitiveAttributeKey(lowerKey)) {
      pairs[i] = `${key}=${REDACTED_VALUE}`;
      changed = true;
      continue;
    }
    const scrubbedVal = scrubQueryValue(val);
    if (scrubbedVal !== val) {
      pairs[i] = `${key}=${scrubbedVal}`;
      changed = true;
    }
  }
  return changed ? pairs.join('&') : query;
}

function scrubTrailingQuery(out: string, pathEnd: number): string {
  if (pathEnd >= out.length || out.charCodeAt(pathEnd) !== 0x3f) return out;
  const queryStart = pathEnd + 1;
  const hashIdx = out.indexOf('#', queryStart);
  const queryEnd = hashIdx === -1 ? out.length : hashIdx;
  if (queryEnd <= queryStart) return out;
  const query = out.slice(queryStart, queryEnd);
  const scrubbedQuery = scrubQueryPortion(query);
  if (scrubbedQuery === query) return out;
  return `${out.slice(0, queryStart)}${scrubbedQuery}${out.slice(queryEnd)}`;
}

export function scrubUrlCredentials(rawUrl: string): string {
  let out = rawUrl;

  const schemeIdx = out.indexOf('://');
  let authorityStart = 0;
  let authorityEnd = out.length;
  if (schemeIdx === -1) {
    let pathEnd = out.length;
    for (let i = 0; i < out.length; i++) {
      const c = out.charCodeAt(i);
      if (c === 0x3f || c === 0x23) {
        pathEnd = i;
        break;
      }
    }
    if (pathEnd > 0) {
      const path = out.slice(0, pathEnd);
      const scrubbedPath = scrubPathPortion(path);
      if (scrubbedPath !== path) {
        out = `${scrubbedPath}${out.slice(pathEnd)}`;
        pathEnd = scrubbedPath.length;
      }
    }
    return scrubTrailingQuery(out, pathEnd);
  }
  authorityStart = schemeIdx + 3;
  for (let i = authorityStart; i < out.length; i++) {
    const c = out.charCodeAt(i);
    if (c === 0x2f || c === 0x3f || c === 0x23) {
      authorityEnd = i;
      break;
    }
  }
  const authority = out.slice(authorityStart, authorityEnd);
  const atIdx = authority.lastIndexOf('@');
  if (atIdx !== -1) {
    const userinfo = authority.slice(0, atIdx);
    const decodedUserinfo = safeDecodeUrlSegment(userinfo);
    const hasPassword = userinfo.includes(':') || decodedUserinfo.includes(':');
    if (
      hasPassword ||
      isOpaqueCredentialShaped(userinfo, 4) ||
      isOpaqueCredentialShaped(decodedUserinfo, 4) ||
      scrubSecretString(userinfo) !== userinfo ||
      (decodedUserinfo !== userinfo && scrubSecretString(decodedUserinfo) !== decodedUserinfo)
    ) {
      out = `${out.slice(0, authorityStart)}${REDACTED_VALUE}@${authority.slice(atIdx + 1)}${out.slice(authorityEnd)}`;
      authorityEnd = authorityStart + REDACTED_VALUE.length + 1 + authority.length - atIdx - 1;
    }
  }

  let pathEnd = out.length;
  for (let i = authorityEnd; i < out.length; i++) {
    const c = out.charCodeAt(i);
    if (c === 0x3f || c === 0x23) {
      pathEnd = i;
      break;
    }
  }

  if (pathEnd > authorityEnd) {
    const path = out.slice(authorityEnd, pathEnd);
    const scrubbedPath = scrubPathPortion(path);
    if (scrubbedPath !== path) {
      out = `${out.slice(0, authorityEnd)}${scrubbedPath}${out.slice(pathEnd)}`;
      pathEnd = authorityEnd + scrubbedPath.length;
    }
  }

  return scrubTrailingQuery(out, pathEnd);
}

function isSensitiveAttributeKey(lowerKey: string): boolean {
  if (hasTokenSegment(lowerKey)) return true;
  for (const substring of SENSITIVE_KEY_SUBSTRINGS) {
    if (lowerKey.includes(substring)) {
      return true;
    }
  }
  if (isCredentialIntentKey(lowerKey)) return true;
  return false;
}

function hasOpaqueDotSegment(value: string): boolean {
  let start = 0;
  const len = value.length;
  while (start < len) {
    const dot = value.indexOf('.', start);
    const end = dot === -1 ? len : dot;
    if (
      end - start >= OPAQUE_CREDENTIAL_MIN_LENGTH &&
      isOpaqueCredentialShaped(value.slice(start, end))
    ) {
      return true;
    }
    if (dot === -1) break;
    start = dot + 1;
  }
  return false;
}

export function scrubSecretString(value: string, skipOpaqueShape = false): string {
  const len = value.length;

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
  } else if (!skipOpaqueShape) {
    if ((mask & 105) === 0 && isOpaqueCredentialShaped(out)) {
      return REDACTED_VALUE;
    }
    if ((mask & 97) === 0 && (mask & 8) !== 0 && hasOpaqueDotSegment(out)) {
      return REDACTED_VALUE;
    }
  }

  return out;
}

function toAttributePrimitive(
  value: unknown,
  scrubSecrets: boolean,
  skipOpaqueShape = false
): AttributeValue | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') {
    const safe = scrubSecrets ? scrubSecretString(value, skipOpaqueShape) : value;
    return clampString(safe);
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'boolean') return value;
  if (typeof value === 'symbol' || typeof value === 'bigint' || typeof value === 'function') {
    return clampString(value.toString());
  }
  try {
    const serialized = JSON.stringify(value);
    return clampString(scrubSecrets ? scrubSecretString(serialized, skipOpaqueShape) : serialized);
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
    let isHeaderAttr = false;
    let allowOpaqueHeader = false;

    if (c0 === 0x68) {
      if (lowerKey.startsWith(HTTP_REQUEST_HEADER_PREFIX) || lowerKey.startsWith(HTTP_RESPONSE_HEADER_PREFIX)) {
        isHeaderAttr = true;
        const headerName = lowerKey.slice(
          lowerKey.startsWith(HTTP_REQUEST_HEADER_PREFIX)
            ? HTTP_REQUEST_HEADER_PREFIX.length
            : HTTP_RESPONSE_HEADER_PREFIX.length
        );
        if (deniedSet.has(headerName)) {
          return REDACTED_VALUE;
        }
        if (scrubSecrets && isOpaqueHeaderSecret(headerName)) {
          return REDACTED_VALUE;
        }
        allowOpaqueHeader = OPAQUE_ALLOWED_HEADERS.has(headerName);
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
      if (typeof value === 'string' && /^Bearer\s+\S+$/i.test(value.trim())) {
        return `Bearer ${REDACTED_VALUE}`;
      }
      return REDACTED_VALUE;
    }

    const allowOpaque = isHeaderAttr ? allowOpaqueHeader : isAllowListedOpaqueKey(lowerKey);

    if (customRedact) {
      try {
        const result = customRedact(key, value);
        return toAttributePrimitive(result, scrubSecrets, allowOpaque);
      } catch {
        return REDACTED_ERROR_VALUE;
      }
    }

    if (allowOpaque) {
      return toAttributePrimitive(value, scrubSecrets, true);
    }

    return toAttributePrimitive(value, scrubSecrets);
  };

  return {
    isDeniedHeader(name: string): boolean {
      return deniedSet.has(name.toLowerCase());
    },

    redactUrl(rawUrl: string): string {
      if (captureQueryString) return clampString(scrubSecrets ? scrubUrlCredentials(rawUrl) : rawUrl);
      const qIdx = rawUrl.indexOf('?');
      const withoutQuery = qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx);
      return clampString(scrubSecrets ? scrubUrlCredentials(withoutQuery) : withoutQuery);
    },

    redactHeader(name: string, value: string): string {
      const lowerName = name.toLowerCase();
      if (deniedSet.has(lowerName)) {
        return REDACTED_VALUE;
      }
      if (!scrubSecrets) return clampString(value);
      if (isOpaqueHeaderSecret(lowerName)) return REDACTED_VALUE;
      return clampString(scrubSecretString(value, OPAQUE_ALLOWED_HEADERS.has(lowerName)));
    },

    redactHeaders(headers: Readonly<Record<string, string | undefined>>): Record<string, string> {
      const out: Record<string, string> = Object.create(null) as Record<string, string>;
      for (const key in headers) {
        if (!Object.hasOwn(headers, key)) continue;
        if (isForbiddenProtoKey(key)) continue;
        const val = headers[key];
        if (val === undefined) continue;
        const lower = key.toLowerCase();
        if (isForbiddenProtoKey(lower)) continue;
        if (deniedSet.has(lower)) {
          out[lower] = REDACTED_VALUE;
          continue;
        }
        if (!scrubSecrets) {
          out[lower] = clampString(val);
          continue;
        }
        out[lower] = isOpaqueHeaderSecret(lower)
          ? REDACTED_VALUE
          : clampString(scrubSecretString(val, OPAQUE_ALLOWED_HEADERS.has(lower)));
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
