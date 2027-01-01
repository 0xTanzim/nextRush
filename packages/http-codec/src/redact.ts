import { isForbiddenProtoKey } from './metadata.js';

export const REDACTED = '[REDACTED]' as const;
export const REDACTION_POLICY_VERSION = 1 as const;

export const DEFAULT_DENIED_HEADERS: readonly string[] = Object.freeze([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'x-access-token',
  'x-csrf-token',
  'dpop',
  'www-authenticate',
  'proxy-authenticate',
  'x-amz-security-token',
]);

const DENIED_HEADER_SET: ReadonlySet<string> = new Set(DEFAULT_DENIED_HEADERS);
export const SENSITIVE_HEADER_RE = /(secret|token|password|passwd|api[-_]?key|auth|cookie|session|dpop|signature)/i;

export const DEFAULT_SENSITIVE_KEYS: readonly string[] = Object.freeze([
  ...DEFAULT_DENIED_HEADERS,
  'password',
  'passwd',
  'secret',
  'token',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'apikey',
  'api_key',
  'clientsecret',
  'client_secret',
  'privatekey',
  'private_key',
  'accesskey',
  'access_key',
  'sessiontoken',
  'session_token',
  'authtoken',
  'auth_token',
  'idtoken',
  'id_token',
  'jwt',
  'credential',
  'credentials',
]);

const SENSITIVE_KEY_SET: ReadonlySet<string> = new Set(DEFAULT_SENSITIVE_KEYS);
const SENSITIVE_KEY_DELIMITED_RE =
  /(?:^|[-_.])(?:secret|token|password|passwd|api[-_]?key|private[-_]?key|access[-_]?key|client[-_]?secret|jwt|credential|credentials)(?:$|[-_.])/i;
const SENSITIVE_KEY_CAMEL_SUFFIX_RE =
  /(?:ApiKey|Secret|Token|Password|Passwd|PrivateKey|AccessKey|ClientSecret)$/;

export function isSensitiveHeader(name: string): boolean {
  const lower = name.toLowerCase();
  return DENIED_HEADER_SET.has(lower) || SENSITIVE_HEADER_RE.test(lower);
}

export function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  return (
    SENSITIVE_KEY_SET.has(lower) ||
    SENSITIVE_KEY_DELIMITED_RE.test(lower) ||
    SENSITIVE_KEY_CAMEL_SUFFIX_RE.test(key)
  );
}

export interface RedactJsonOptions {
  readonly extraPatterns?: readonly (string | RegExp)[];
}

function scrubStringWithPatterns(
  input: string,
  patterns: readonly (string | RegExp)[],
): { readonly value: string; readonly redacted: boolean } {
  let out = input;
  let redacted = false;
  for (const pat of patterns) {
    if (typeof pat === 'string') {
      if (pat.length > 0 && out.includes(pat)) {
        out = out.replaceAll(pat, REDACTED);
        redacted = true;
      }
    } else {
      const re = pat.global ? new RegExp(pat.source, pat.flags) : new RegExp(pat.source, `${pat.flags}g`);
      if (re.test(out)) {
        re.lastIndex = 0;
        out = out.replace(re, REDACTED);
        redacted = true;
      }
    }
  }
  return { value: out, redacted };
}

export function redactJsonValue(
  value: unknown,
  options?: RedactJsonOptions,
  seen = new WeakSet<object>(),
): { readonly value: unknown; readonly redacted: boolean } {
  const patterns = options?.extraPatterns;
  if (typeof value === 'string') {
    if (patterns !== undefined && patterns.length > 0) {
      return scrubStringWithPatterns(value, patterns);
    }
    return { value, redacted: false };
  }
  if (value === null || typeof value !== 'object') {
    return { value, redacted: false };
  }
  if (seen.has(value)) return { value, redacted: false };
  seen.add(value);
  let redacted = false;
  if (Array.isArray(value)) {
    const out = value.map((item) => {
      const next = redactJsonValue(item, options, seen);
      if (next.redacted) redacted = true;
      return next.value;
    });
    return { value: out, redacted };
  }
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(value)) {
    if (isForbiddenProtoKey(key)) continue;
    if (isSensitiveKey(key)) {
      out[key] = REDACTED;
      redacted = true;
      continue;
    }
    const next = redactJsonValue((value as Record<string, unknown>)[key], options, seen);
    if (next.redacted) redacted = true;
    out[key] = next.value;
  }
  return { value: out, redacted };
}
