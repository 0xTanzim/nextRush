import type { Token, TokenCarrier } from '@nextrush/types';
import { isForbiddenKey } from './env-parser';
import { CONFIG_META, DI_TOKEN, NODE_INSPECT_CUSTOM } from './symbols';
import type { ConfigManifestV1 } from './types';

export const REDACTED_VALUE = '[REDACTED]';

const DEFAULT_SECRET_KEY_RE =
  /secret|password|passwd|passphrase|pwd|token|credential|signing[_-]?key|cookie[_-]?key|salt|dsn|(?:^|[_.-])(?:pass|key|sig|signature|auth)(?:$|[_.-])|(?:api|private|access|auth|encryption|master|stripe)[_-]?key/i;

const PARAM_PAIR_RE = /([?&#;])([A-Za-z0-9_.\-%[\]]+)=([^?&#;\s"',<>]*)/g;
const EMPTY_SECRET_SET: ReadonlySet<string> = new Set();

function isSchemeChar(code: number): boolean {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 43 ||
    code === 45 ||
    code === 46
  );
}

function isAuthorityStop(code: number): boolean {
  return code <= 32 || code === 47 || code === 63 || code === 35;
}

function scrubUserinfoLinear(value: string): string {
  let out = '';
  let cursor = 0;
  const len = value.length;

  while (cursor < len) {
    const schemeEnd = value.indexOf('://', cursor);
    if (schemeEnd === -1) {
      out += value.slice(cursor);
      break;
    }

    let s = schemeEnd;
    const minS = Math.max(cursor, schemeEnd - 64);
    while (s > minS && isSchemeChar(value.charCodeAt(s - 1))) s--;
    let validScheme = s < schemeEnd;
    if (validScheme) {
      while (s < schemeEnd) {
        const ch = value.charCodeAt(s);
        if ((ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122)) break;
        s++;
      }
      validScheme = s < schemeEnd;
    }

    let authStart = schemeEnd + 3;
    while (authStart < len && value.charCodeAt(authStart) === 47) authStart++;
    const nextScheme = value.indexOf('://', authStart);
    const maxEnd = nextScheme === -1 ? len : nextScheme;
    let authEnd = authStart;
    while (authEnd < maxEnd && !isAuthorityStop(value.charCodeAt(authEnd))) {
      authEnd++;
    }

    let atIdx = -1;
    if (validScheme) {
      for (let k = authEnd - 1; k >= authStart; k--) {
        if (value.charCodeAt(k) === 64) {
          atIdx = k;
          break;
        }
      }
    }
    if (atIdx >= authStart) {
      out += value.slice(cursor, authStart);
      const userinfo = value.slice(authStart, atIdx);
      const colonIdx = userinfo.indexOf(':');
      out += colonIdx === -1 ? REDACTED_VALUE : `${userinfo.slice(0, colonIdx)}:${REDACTED_VALUE}`;
      out += value.slice(atIdx, authEnd);
      cursor = authEnd;
    } else {
      out += value.slice(cursor, authStart);
      cursor = authStart;
    }
  }
  return out;
}

function scrubNonStandardUrl(value: string): string {
  if (value.includes(' ') || value.includes('\n') || value.includes('\t')) return value;
  if (!value.includes(':') || !value.includes('@')) return value;
  try {
    const parsed = new URL(value);
    if (parsed.username.length === 0 && parsed.password.length === 0) return value;
    const userPart =
      parsed.password.length > 0
        ? `${parsed.username}:${REDACTED_VALUE}`
        : REDACTED_VALUE;
    const rest = `${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`;
    return `${parsed.protocol}//${userPart}@${rest}`;
  } catch {
    return value;
  }
}

export function isSecretKeyName(
  key: string,
  explicitSecrets: ReadonlySet<string>,
  extraPatterns?: readonly RegExp[]
): boolean {
  if (explicitSecrets.has(key)) return true;
  if (DEFAULT_SECRET_KEY_RE.test(key)) return true;
  if (extraPatterns !== undefined) {
    for (const pattern of extraPatterns) {
      pattern.lastIndex = 0;
      if (pattern.test(key)) return true;
    }
  }
  return false;
}

function isSecretParamName(name: string): boolean {
  return isSecretKeyName(name, EMPTY_SECRET_SET);
}

export function scrubUrlCredentials(value: string): string {
  let out = value;
  if (out.includes('@')) {
    if (out.includes('://')) {
      out = scrubUserinfoLinear(out);
    }
    if (out.includes(':') && out.includes('@')) {
      out = scrubNonStandardUrl(out);
    }
  }
  if (out.includes('?') || out.includes('&') || out.includes('#') || out.includes(';')) {
    out = out.replace(PARAM_PAIR_RE, (full, sep: string, name: string) =>
      isSecretParamName(name) ? `${sep}${name}=${REDACTED_VALUE}` : full
    );
  }
  return out;
}

export function scrubSecretsInText(
  text: string,
  secretValues?: ReadonlySet<string>
): string {
  let out = text;
  if (secretValues !== undefined && secretValues.size > 0) {
    const variants = new Set<string>();
    for (const raw of secretValues) {
      if (raw.length < 4) continue;
      variants.add(raw);
      const trimmed = raw.trim();
      if (trimmed.length >= 4) variants.add(trimmed);
      const escaped = JSON.stringify(raw).slice(1, -1);
      if (escaped.length >= 4) variants.add(escaped);
    }
    const sorted = Array.from(variants).sort((a, b) => b.length - a.length);
    for (const secret of sorted) {
      if (out.includes(secret)) {
        out = out.replaceAll(secret, REDACTED_VALUE);
      }
    }
  }
  return scrubUrlCredentials(out);
}

export function redactValue(_value: unknown): string {
  return REDACTED_VALUE;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function deepFreezePlain<T>(value: T, seen = new WeakSet<object>()): T {
  if (typeof value !== 'object' || value === null) return value;
  if (seen.has(value)) return value;

  if (Array.isArray(value)) {
    seen.add(value);
    for (const item of value) {
      deepFreezePlain(item, seen);
    }
    return Object.freeze(value);
  }

  if (isPlainObject(value)) {
    seen.add(value);
    for (const key of Object.keys(value)) {
      deepFreezePlain(value[key], seen);
    }
    return Object.freeze(value);
  }

  return value;
}

function scrubStringValue(value: string, secretValues: ReadonlySet<string>): string {
  return scrubSecretsInText(value, secretValues);
}

function sanitizeForView(
  value: unknown,
  keyPath: string,
  explicitSecrets: ReadonlySet<string>,
  extraPatterns: readonly RegExp[] | undefined,
  secretValues: ReadonlySet<string>,
  ancestors: WeakSet<object>
): unknown {
  if (typeof value === 'string') {
    return scrubStringValue(value, secretValues);
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value !== 'object' || value === null) return value;
  if (value instanceof Date) return value;
  if (value instanceof RegExp) {
    return scrubStringValue(value.source, secretValues) === value.source ? value : REDACTED_VALUE;
  }
  if (value instanceof URL) {
    return scrubStringValue(value.href, secretValues);
  }
  if (ancestors.has(value)) return '[Circular]';

  if (value instanceof Map) {
    ancestors.add(value);
    try {
      const out: Record<string, unknown> = {};
      for (const [k, v] of value.entries()) {
        const kStr = String(k);
        const nestedPath = keyPath.length > 0 ? `${keyPath}.${kStr}` : kStr;
        if (
          isSecretKeyName(kStr, explicitSecrets, extraPatterns) ||
          isSecretKeyName(nestedPath, explicitSecrets, extraPatterns)
        ) {
          out[kStr] = REDACTED_VALUE;
        } else {
          out[kStr] = sanitizeForView(
            v,
            nestedPath,
            explicitSecrets,
            extraPatterns,
            secretValues,
            ancestors
          );
        }
      }
      return out;
    } finally {
      ancestors.delete(value);
    }
  }

  if (value instanceof Set) {
    ancestors.add(value);
    try {
      const items: unknown[] = [];
      let idx = 0;
      for (const item of value.values()) {
        items.push(
          sanitizeForView(
            item,
            `${keyPath}[${String(idx)}]`,
            explicitSecrets,
            extraPatterns,
            secretValues,
            ancestors
          )
        );
        idx++;
      }
      return items;
    } finally {
      ancestors.delete(value);
    }
  }

  if (Array.isArray(value)) {
    ancestors.add(value);
    try {
      return value.map((item, idx) =>
        sanitizeForView(
          item,
          `${keyPath}[${String(idx)}]`,
          explicitSecrets,
          extraPatterns,
          secretValues,
          ancestors
        )
      );
    } finally {
      ancestors.delete(value);
    }
  }

  if (!isPlainObject(value)) {
    return REDACTED_VALUE;
  }

  ancestors.add(value);
  try {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      if (isForbiddenKey(key)) continue;
      const nestedPath = keyPath.length > 0 ? `${keyPath}.${key}` : key;
      if (
        isSecretKeyName(key, explicitSecrets, extraPatterns) ||
        isSecretKeyName(nestedPath, explicitSecrets, extraPatterns)
      ) {
        out[key] = REDACTED_VALUE;
      } else {
        out[key] = sanitizeForView(
          value[key],
          nestedPath,
          explicitSecrets,
          extraPatterns,
          secretValues,
          ancestors
        );
      }
    }
    return out;
  } finally {
    ancestors.delete(value);
  }
}

function attachRedactionHooks(
  target: object,
  keyPath: string,
  underSecret: boolean,
  explicitSecrets: ReadonlySet<string>,
  extraPatterns: readonly RegExp[] | undefined,
  secretValues: ReadonlySet<string>
): void {
  const redactedSnapshot = underSecret
    ? (): string => REDACTED_VALUE
    : (): unknown =>
        sanitizeForView(
          target,
          keyPath,
          explicitSecrets,
          extraPatterns,
          secretValues,
          new WeakSet<object>()
        );

  Object.defineProperty(target, 'toJSON', {
    value: redactedSnapshot,
    enumerable: false,
    configurable: false,
    writable: false,
  });

  Object.defineProperty(target, NODE_INSPECT_CUSTOM, {
    value: redactedSnapshot,
    enumerable: false,
    configurable: false,
    writable: false,
  });
}

function cloneAndInstrumentPlain(
  value: unknown,
  keyPath: string,
  underSecret: boolean,
  explicitSecrets: ReadonlySet<string>,
  extraPatterns: readonly RegExp[] | undefined,
  secretValues: ReadonlySet<string>,
  seen: WeakMap<object, unknown>
): unknown {
  if (typeof value !== 'object' || value === null) return value;
  const existing = seen.get(value);
  if (existing !== undefined) return existing;

  if (Array.isArray(value)) {
    const arr: unknown[] = [];
    seen.set(value, arr);
    for (let i = 0; i < value.length; i++) {
      arr.push(
        cloneAndInstrumentPlain(
          value[i],
          `${keyPath}[${String(i)}]`,
          underSecret,
          explicitSecrets,
          extraPatterns,
          secretValues,
          seen
        )
      );
    }
    attachRedactionHooks(arr, keyPath, underSecret, explicitSecrets, extraPatterns, secretValues);
    return arr;
  }

  if (value instanceof Map) {
    const map = new Map<unknown, unknown>(value);
    seen.set(value, map);
    attachRedactionHooks(map, keyPath, underSecret, explicitSecrets, extraPatterns, secretValues);
    return map;
  }

  if (value instanceof Set) {
    const set = new Set<unknown>(value);
    seen.set(value, set);
    attachRedactionHooks(set, keyPath, underSecret, explicitSecrets, extraPatterns, secretValues);
    return set;
  }

  if (isPlainObject(value)) {
    const clone: Record<string, unknown> = {};
    seen.set(value, clone);
    for (const key of Object.keys(value)) {
      if (isForbiddenKey(key) || key === 'toJSON') continue;
      const nestedPath = keyPath.length > 0 ? `${keyPath}.${key}` : key;
      const childUnderSecret =
        underSecret ||
        isSecretKeyName(key, explicitSecrets, extraPatterns) ||
        isSecretKeyName(nestedPath, explicitSecrets, extraPatterns);
      const clonedChild = cloneAndInstrumentPlain(
        value[key],
        nestedPath,
        childUnderSecret,
        explicitSecrets,
        extraPatterns,
        secretValues,
        seen
      );
      Object.defineProperty(clone, key, {
        value: clonedChild,
        enumerable: true,
        configurable: false,
        writable: false,
      });
    }
    attachRedactionHooks(clone, keyPath, underSecret, explicitSecrets, extraPatterns, secretValues);
    return clone;
  }

  if (value instanceof URL) {
    const clonedUrl = new URL(value.href);
    seen.set(value, clonedUrl);
    attachRedactionHooks(clonedUrl, keyPath, underSecret, explicitSecrets, extraPatterns, secretValues);
    return clonedUrl;
  }

  if (value instanceof RegExp) {
    const clonedRegex = new RegExp(value.source, value.flags);
    seen.set(value, clonedRegex);
    attachRedactionHooks(clonedRegex, keyPath, underSecret, explicitSecrets, extraPatterns, secretValues);
    return clonedRegex;
  }

  if (value instanceof Date) {
    if (!underSecret) return value;
    const clonedDate = new Date(value.getTime());
    seen.set(value, clonedDate);
    attachRedactionHooks(clonedDate, keyPath, true, explicitSecrets, extraPatterns, secretValues);
    return clonedDate;
  }

  if (ArrayBuffer.isView(value)) {
    const maybeSliceable = value as { slice?: () => ArrayBufferView };
    const clonedView: object =
      typeof maybeSliceable.slice === 'function'
        ? maybeSliceable.slice()
        : new DataView(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    seen.set(value, clonedView);
    attachRedactionHooks(clonedView, keyPath, underSecret, explicitSecrets, extraPatterns, secretValues);
    return clonedView;
  }

  const proto: unknown = Object.getPrototypeOf(value);
  if (typeof proto === 'object' && proto !== null) {
    const clonedObj = Object.create(proto, Object.getOwnPropertyDescriptors(value)) as object;
    seen.set(value, clonedObj);
    attachRedactionHooks(clonedObj, keyPath, underSecret, explicitSecrets, extraPatterns, secretValues);
    return clonedObj;
  }

  return value;
}

export function finalizeConfigObject<T extends Record<string, unknown>>(
  validated: T,
  manifest: ConfigManifestV1,
  explicitSecrets: ReadonlySet<string>,
  extraPatterns: readonly RegExp[] | undefined,
  tokenLabel: string,
  secretValues: ReadonlySet<string>,
  explicitToken?: Token | symbol
): Readonly<T> & TokenCarrier<Readonly<T>> {
  const clone = cloneAndInstrumentPlain(
    validated,
    '',
    false,
    explicitSecrets,
    extraPatterns,
    secretValues,
    new WeakMap<object, unknown>()
  ) as Record<string, unknown>;

  Object.defineProperty(clone, CONFIG_META, {
    value: deepFreezePlain(manifest),
    enumerable: false,
    configurable: false,
    writable: false,
  });

  Object.defineProperty(clone, DI_TOKEN, {
    value: explicitToken ?? Symbol(`@nextrush/config:${tokenLabel}`),
    enumerable: false,
    configurable: false,
    writable: false,
  });

  return deepFreezePlain(clone) as Readonly<T> & TokenCarrier<Readonly<T>>;
}
