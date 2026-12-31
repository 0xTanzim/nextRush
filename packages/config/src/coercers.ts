import { stripForbiddenKeysDeep } from './env-parser';
import { ConfigError } from './errors';
import { ENV_FIELD_SPEC } from './symbols';
import type { EnvFieldSpec } from './types';

const STRICT_PORT_RE = /^\d+$/;
const STRICT_INT_RE = /^[+-]?\d+$/;
const DISALLOWED_DEFAULT_URL_PROTOCOLS = new Set(['javascript:', 'vbscript:', 'data:']);

function coerceError(message: string): ConfigError {
  return new ConfigError(message, 'CONFIG_COERCE_FAILED');
}

export function parseEnvBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (value === 1) return true;
    if (value === 0) return false;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on') {
      return true;
    }
    if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === 'off') {
      return false;
    }
  }
  throw coerceError('expected boolean (true/false/1/0/yes/no/on/off)');
}

export function parseEnvNumber(value: unknown): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw coerceError('expected finite number');
    return value === 0 ? 0 : value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) throw coerceError('expected non-empty number');
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) throw coerceError('expected finite number');
    return parsed === 0 ? 0 : parsed;
  }
  throw coerceError('expected number');
}

export function parseEnvPort(value: unknown): number {
  let num: number;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw coerceError('expected integer port between 1 and 65535');
    }
    num = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!STRICT_PORT_RE.test(trimmed)) {
      throw coerceError('expected base-10 integer port between 1 and 65535');
    }
    num = Number(trimmed);
  } else {
    throw coerceError('expected integer port between 1 and 65535');
  }
  if (!Number.isSafeInteger(num) || num < 1 || num > 65535) {
    throw coerceError('expected integer port between 1 and 65535');
  }
  return num;
}

export function parseEnvCsv(value: unknown, separator = ','): string[] {
  if (Array.isArray(value)) {
    const items: string[] = [];
    for (const item of value) {
      if (typeof item !== 'string') {
        throw coerceError('expected comma-separated string or string array');
      }
      const trimmed = item.trim();
      if (trimmed.length > 0) items.push(trimmed);
    }
    return items;
  }
  if (typeof value !== 'string') {
    throw coerceError('expected comma-separated string or string array');
  }
  return value
    .split(separator)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function parseEnvJson(value: unknown): unknown {
  if (typeof value !== 'string') {
    if (value !== null && typeof value === 'object') return stripForbiddenKeysDeep(value);
    throw coerceError('expected JSON string');
  }
  try {
    return stripForbiddenKeysDeep(JSON.parse(value) as unknown);
  } catch {
    throw coerceError('expected valid JSON');
  }
}

export interface BaseFieldOptions<T> {
  readonly default?: T;
  readonly optional?: boolean;
  readonly secret?: boolean;
}

export interface StringFieldOptions extends BaseFieldOptions<string> {
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly pattern?: RegExp;
  readonly trim?: boolean;
}

export interface NumberFieldOptions extends BaseFieldOptions<number> {
  readonly min?: number;
  readonly max?: number;
}

export type PortFieldOptions = BaseFieldOptions<number>;
export type BoolFieldOptions = BaseFieldOptions<boolean>;

export interface UrlFieldOptions extends BaseFieldOptions<string> {
  readonly protocols?: readonly string[];
}

export type EnumFieldOptions<T extends string> = BaseFieldOptions<T>;

export interface CsvFieldOptions extends BaseFieldOptions<readonly string[]> {
  readonly separator?: string;
  readonly minItems?: number;
}

export interface JsonFieldOptions<T> extends BaseFieldOptions<T> {
  readonly validate?: (value: unknown) => T;
}

export interface SecretFieldOptions extends BaseFieldOptions<string> {
  readonly minLength?: number;
}

function makeField<T>(
  kind: string,
  opts: BaseFieldOptions<T> | undefined,
  parse: (raw: unknown, key: string) => T,
  defaultSecret = false
): EnvFieldSpec<T> {
  const hasDefault = opts !== undefined && Object.hasOwn(opts, 'default') && opts.default !== undefined;
  return Object.freeze({
    [ENV_FIELD_SPEC]: true as const,
    kind,
    optional: opts?.optional === true,
    hasDefault,
    defaultValue: opts?.default,
    secret: opts?.secret ?? defaultSecret,
    parse,
  });
}

function stringField(
  options: StringFieldOptions & { readonly optional: true }
): EnvFieldSpec<string | undefined>;
function stringField(options?: StringFieldOptions): EnvFieldSpec<string>;
function stringField(options?: StringFieldOptions): EnvFieldSpec<string | undefined> {
  return makeField('string', options, (raw) => {
    if (typeof raw !== 'string') throw coerceError('expected string');
    const val = options?.trim === true ? raw.trim() : raw;
    if (options?.minLength !== undefined && val.length < options.minLength) {
      throw coerceError(`expected length >= ${String(options.minLength)}`);
    }
    if (options?.maxLength !== undefined && val.length > options.maxLength) {
      throw coerceError(`expected length <= ${String(options.maxLength)}`);
    }
    if (options?.pattern !== undefined) {
      options.pattern.lastIndex = 0;
      if (!options.pattern.test(val)) {
        throw coerceError('does not match required pattern');
      }
    }
    return val;
  });
}

function numberField(
  options: NumberFieldOptions & { readonly optional: true }
): EnvFieldSpec<number | undefined>;
function numberField(options?: NumberFieldOptions): EnvFieldSpec<number>;
function numberField(options?: NumberFieldOptions): EnvFieldSpec<number | undefined> {
  return makeField('number', options, (raw) => {
    const val = parseEnvNumber(raw);
    if (options?.min !== undefined && val < options.min) {
      throw coerceError(`expected number >= ${String(options.min)}`);
    }
    if (options?.max !== undefined && val > options.max) {
      throw coerceError(`expected number <= ${String(options.max)}`);
    }
    return val;
  });
}

function intField(
  options: NumberFieldOptions & { readonly optional: true }
): EnvFieldSpec<number | undefined>;
function intField(options?: NumberFieldOptions): EnvFieldSpec<number>;
function intField(options?: NumberFieldOptions): EnvFieldSpec<number | undefined> {
  return makeField('int', options, (raw) => {
    let val: number;
    if (typeof raw === 'number') {
      if (!Number.isSafeInteger(raw)) throw coerceError('expected safe integer');
      val = raw === 0 ? 0 : raw;
    } else if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!STRICT_INT_RE.test(trimmed)) throw coerceError('expected base-10 integer');
      val = Number(trimmed);
      if (!Number.isSafeInteger(val) || BigInt(trimmed) !== BigInt(val)) {
        throw coerceError('expected safe integer within IEEE-754 range');
      }
      val = val === 0 ? 0 : val;
    } else {
      throw coerceError('expected integer');
    }
    if (options?.min !== undefined && val < options.min) {
      throw coerceError(`expected integer >= ${String(options.min)}`);
    }
    if (options?.max !== undefined && val > options.max) {
      throw coerceError(`expected integer <= ${String(options.max)}`);
    }
    return val;
  });
}

function portField(
  options: PortFieldOptions & { readonly optional: true }
): EnvFieldSpec<number | undefined>;
function portField(options?: PortFieldOptions): EnvFieldSpec<number>;
function portField(options?: PortFieldOptions): EnvFieldSpec<number | undefined> {
  return makeField('port', options, (raw) => parseEnvPort(raw));
}

function boolField(
  options: BoolFieldOptions & { readonly optional: true }
): EnvFieldSpec<boolean | undefined>;
function boolField(options?: BoolFieldOptions): EnvFieldSpec<boolean>;
function boolField(options?: BoolFieldOptions): EnvFieldSpec<boolean | undefined> {
  return makeField('bool', options, (raw) => parseEnvBool(raw));
}

function urlField(
  options: UrlFieldOptions & { readonly optional: true }
): EnvFieldSpec<string | undefined>;
function urlField(options?: UrlFieldOptions): EnvFieldSpec<string>;
function urlField(options?: UrlFieldOptions): EnvFieldSpec<string | undefined> {
  return makeField('url', options, (raw) => {
    if (typeof raw !== 'string') throw coerceError('expected valid URL');
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      throw coerceError('expected valid URL');
    }
    if (options?.protocols !== undefined) {
      if (!options.protocols.includes(parsed.protocol)) {
        throw coerceError(`expected URL protocol in [${options.protocols.join(', ')}]`);
      }
    } else if (DISALLOWED_DEFAULT_URL_PROTOCOLS.has(parsed.protocol)) {
      throw coerceError(
        `disallowed URL protocol "${parsed.protocol}"; pass explicit protocols option if intended`
      );
    }
    return raw;
  });
}

function enumField<const T extends readonly [string, ...string[]]>(
  values: T,
  options: EnumFieldOptions<T[number]> & { readonly optional: true }
): EnvFieldSpec<T[number] | undefined>;
function enumField<const T extends readonly [string, ...string[]]>(
  values: T,
  options?: EnumFieldOptions<T[number]>
): EnvFieldSpec<T[number]>;
function enumField<const T extends readonly [string, ...string[]]>(
  values: T,
  options?: EnumFieldOptions<T[number]>
): EnvFieldSpec<T[number] | undefined> {
  return makeField('enum', options, (raw) => {
    if (typeof raw !== 'string' || !values.includes(raw)) {
      throw coerceError(`expected one of: ${values.join(', ')}`);
    }
    return raw;
  });
}

function csvField(
  options: CsvFieldOptions & { readonly optional: true }
): EnvFieldSpec<readonly string[] | undefined>;
function csvField(options?: CsvFieldOptions): EnvFieldSpec<readonly string[]>;
function csvField(options?: CsvFieldOptions): EnvFieldSpec<readonly string[] | undefined> {
  return makeField('csv', options, (raw) => {
    const items = parseEnvCsv(raw, options?.separator);
    if (options?.minItems !== undefined && items.length < options.minItems) {
      throw coerceError(`expected at least ${String(options.minItems)} item(s)`);
    }
    return items;
  });
}

function jsonField<T = unknown>(
  options: JsonFieldOptions<T> & { readonly optional: true }
): EnvFieldSpec<T | undefined>;
function jsonField<T = unknown>(options?: JsonFieldOptions<T>): EnvFieldSpec<T>;
function jsonField<T = unknown>(options?: JsonFieldOptions<T>): EnvFieldSpec<T | undefined> {
  return makeField('json', options, (raw) => {
    const parsed = parseEnvJson(raw);
    return options?.validate !== undefined ? options.validate(parsed) : (parsed as T);
  });
}

function secretField(
  options: SecretFieldOptions & { readonly optional: true }
): EnvFieldSpec<string | undefined>;
function secretField(options?: SecretFieldOptions): EnvFieldSpec<string>;
function secretField(options?: SecretFieldOptions): EnvFieldSpec<string | undefined> {
  return makeField(
    'secret',
    options,
    (raw) => {
      if (typeof raw !== 'string') throw coerceError('expected non-empty secret string');
      const min = options?.minLength ?? 1;
      if (raw.length < min) {
        throw coerceError(`expected secret length >= ${String(min)}`);
      }
      return raw;
    },
    true
  );
}

export const env = Object.freeze({
  string: stringField,
  number: numberField,
  int: intField,
  port: portField,
  bool: boolField,
  url: urlField,
  enum: enumField,
  csv: csvField,
  json: jsonField,
  secret: secretField,
});
