import { ConfigSourceError } from './errors';
import type { ParseEnvTextOptions } from './types';

const DEFAULT_MAX_BYTES = 1_048_576;
const DEFAULT_MAX_KEYS = 4_096;

export function isForbiddenKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

export function stripForbiddenKeysDeep(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (seen.has(value)) return value;
  if (Array.isArray(value)) {
    seen.add(value);
    return value.map((item) => stripForbiddenKeysDeep(item, seen));
  }
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  seen.add(value);
  const out = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(value)) {
    if (isForbiddenKey(key)) continue;
    out[key] = stripForbiddenKeysDeep((value as Record<string, unknown>)[key], seen);
  }
  return out;
}

function isValidEnvKey(key: string): boolean {
  if (key.length === 0 || isForbiddenKey(key)) return false;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    const isAlpha = (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 46 || c === 45;
    const isDigit = c >= 48 && c <= 57;
    if (i === 0 ? !isAlpha : !isAlpha && !isDigit) return false;
  }
  return true;
}

function unescapeDoubleQuoted(raw: string): string {
  if (!raw.includes('\\')) return raw;
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charAt(i);
    if (ch === '\\' && i + 1 < raw.length) {
      const next = raw.charAt(i + 1);
      if (next === 'n') {
        out += '\n';
        i++;
        continue;
      }
      if (next === 'r') {
        out += '\r';
        i++;
        continue;
      }
      if (next === 't') {
        out += '\t';
        i++;
        continue;
      }
      if (next === '"' || next === '\\') {
        out += next;
        i++;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

export function assertPositiveSafeInt(
  value: number,
  name: string,
  sourceName = 'config'
): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new ConfigSourceError(
      sourceName,
      `${name} must be a positive safe integer.`,
      'CONFIG_FILE_PARSE_FAILED',
      { fix: `Pass a positive integer for ${name} (e.g. 1048576).` }
    );
  }
  return value;
}

export function assertTimeoutMs(
  value: number,
  name: string,
  sourceName = 'config'
): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new ConfigSourceError(
      sourceName,
      `${name} must be a finite positive number.`,
      'CONFIG_SOURCE_FAILED',
      { fix: `Pass a positive number of milliseconds for ${name} (e.g. 10000).` }
    );
  }
  return value;
}

export function parseEnvText(
  text: string,
  options: ParseEnvTextOptions = {}
): Record<string, string> {
  const sourceName = options.sourceName ?? 'env-text';
  const maxBytes = assertPositiveSafeInt(options.maxBytes ?? DEFAULT_MAX_BYTES, 'maxBytes', sourceName);
  const maxKeys = assertPositiveSafeInt(options.maxKeys ?? DEFAULT_MAX_KEYS, 'maxKeys', sourceName);

  if (text.length * 3 > maxBytes && new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new ConfigSourceError(
      sourceName,
      `Input exceeds maximum allowed size (${String(maxBytes)} bytes).`,
      'CONFIG_FILE_PARSE_FAILED',
      { fix: `Keep .env files under ${String(maxBytes)} bytes or pass a higher maxBytes option.` }
    );
  }

  if (text.includes('\0')) {
    throw new ConfigSourceError(
      sourceName,
      'Null byte (\\0) is not allowed in .env input.',
      'CONFIG_FILE_PARSE_FAILED',
      { fix: 'Remove binary or null-byte characters from the .env file.' }
    );
  }

  const out = Object.create(null) as Record<string, string>;
  let keyCount = 0;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let line = 1;
  const len = text.length;

  while (i < len) {
    while (i < len) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 9) {
        i++;
      } else if (c === 13) {
        i++;
        if (i < len && text.charCodeAt(i) === 10) i++;
        line++;
      } else if (c === 10) {
        i++;
        line++;
      } else {
        break;
      }
    }
    if (i >= len) break;

    if (text.charCodeAt(i) === 35) {
      while (i < len && text.charCodeAt(i) !== 10 && text.charCodeAt(i) !== 13) i++;
      continue;
    }

    if (
      text.startsWith('export', i) &&
      i + 6 < len &&
      (text.charCodeAt(i + 6) === 32 || text.charCodeAt(i + 6) === 9)
    ) {
      i += 6;
      while (i < len && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 9)) i++;
    }

    const keyStart = i;
    while (i < len) {
      const c = text.charCodeAt(i);
      if (c === 61 || c === 10 || c === 13) break;
      i++;
    }

    if (i >= len || text.charCodeAt(i) !== 61) {
      while (i < len && text.charCodeAt(i) !== 10 && text.charCodeAt(i) !== 13) i++;
      continue;
    }

    const key = text.slice(keyStart, i).trim();
    i++;

    while (i < len && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 9)) i++;

    let value = '';
    const quoteCode = i < len ? text.charCodeAt(i) : 0;
    if (quoteCode === 34 || quoteCode === 39) {
      const startLine = line;
      i++;
      const valStart = i;
      let closed = false;
      while (i < len) {
        const c = text.charCodeAt(i);
        if (quoteCode === 34 && c === 92 && i + 1 < len) {
          if (text.charCodeAt(i + 1) === 10) line++;
          i += 2;
          continue;
        }
        if (c === quoteCode) {
          const rawVal = text.slice(valStart, i);
          value =
            quoteCode === 34
              ? unescapeDoubleQuoted(rawVal.replaceAll('\r\n', '\n'))
              : rawVal.replaceAll('\r\n', '\n');
          i++;
          closed = true;
          break;
        }
        if (c === 10) line++;
        i++;
      }
      if (!closed) {
        throw new ConfigSourceError(
          sourceName,
          `Unterminated quoted value for key "${key}" starting at line ${String(startLine)}.`,
          'CONFIG_FILE_PARSE_FAILED',
          { fix: `Close the matching quote for ${key} on line ${String(startLine)}.` }
        );
      }
      while (i < len && text.charCodeAt(i) !== 10 && text.charCodeAt(i) !== 13) i++;
    } else {
      const valStart = i;
      let valEnd = i;
      while (i < len) {
        const c = text.charCodeAt(i);
        if (c === 10 || c === 13) break;
        if (c === 35 && (i === valStart || text.charCodeAt(i - 1) === 32 || text.charCodeAt(i - 1) === 9)) {
          while (i < len && text.charCodeAt(i) !== 10 && text.charCodeAt(i) !== 13) i++;
          break;
        }
        i++;
        valEnd = i;
      }
      value = text.slice(valStart, valEnd).trim();
    }

    if (!isValidEnvKey(key)) continue;

    if (!Object.hasOwn(out, key)) {
      keyCount++;
      if (keyCount > maxKeys) {
        throw new ConfigSourceError(
          sourceName,
          `Input exceeds maximum allowed key count (${String(maxKeys)}).`,
          'CONFIG_FILE_PARSE_FAILED',
          { fix: `Reduce keys below ${String(maxKeys)} or pass a higher maxKeys option.` }
        );
      }
    }
    out[key] = value;
  }

  return out;
}
