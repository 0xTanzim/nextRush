import {
  formatStandardIssues,
  readStandardSchema,
  type StandardSchemaSnapshot,
} from '@nextrush/schema';
import { ConfigError, ConfigValidationError } from './errors';
import { isPlainObject } from './redaction';
import { ENV_FIELD_SPEC } from './symbols';
import type {
  ConfigNearMiss,
  ConfigSchemaInput,
  ConfigValidationIssue,
  EnvFieldMap,
} from './types';

export interface ValidationOutcome<T extends Record<string, unknown>> {
  readonly value: T;
  readonly vendor: string;
  readonly specSecrets: ReadonlySet<string>;
  readonly defaultKeys: ReadonlySet<string>;
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

export function isEnvFieldMap(schema: unknown): schema is EnvFieldMap {
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) return false;
  if (readStandardSchema(schema) !== undefined) return false;
  const keys = Object.keys(schema);
  if (keys.length === 0) return true;
  const rec = schema as Record<string, unknown>;
  for (const key of keys) {
    const entry = rec[key];
    if (
      typeof entry !== 'object' ||
      entry === null ||
      (entry as Record<symbol, unknown>)[ENV_FIELD_SPEC] !== true
    ) {
      return false;
    }
  }
  return true;
}

function envVarFor(key: string, prefix: string | undefined): string {
  return prefix !== undefined && prefix.length > 0 ? `${prefix}${key}` : key;
}

function validateEnvFieldMap(
  fieldMap: EnvFieldMap,
  input: Record<string, unknown>,
  sourceByKey: ReadonlyMap<string, string>,
  prefix: string | undefined,
  secretValues: ReadonlySet<string>
): ValidationOutcome<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const issues: ConfigValidationIssue[] = [];
  const specSecrets = new Set<string>();
  const defaultKeys = new Set<string>();

  for (const key of Object.keys(fieldMap)) {
    const spec = fieldMap[key];
    if (spec === undefined) continue;
    if (spec.secret) specSecrets.add(key);

    const raw = input[key];
    const envVar = envVarFor(key, prefix);
    const source = sourceByKey.get(key);

    if (raw === undefined) {
      if (spec.hasDefault) {
        out[key] = spec.defaultValue;
        defaultKeys.add(key);
        continue;
      }
      if (spec.optional) {
        out[key] = undefined;
        continue;
      }
      issues.push({
        key,
        envVar,
        message: `missing required ${spec.kind}`,
        source,
      });
      continue;
    }

    try {
      out[key] = spec.parse(raw, key);
    } catch (err) {
      const msg = err instanceof Error ? err.message : `invalid ${spec.kind}`;
      issues.push({
        key,
        envVar,
        message: msg,
        source,
      });
    }
  }

  if (issues.length > 0) {
    throw new ConfigValidationError(issues, { prefix, secretValues });
  }

  return {
    value: out,
    vendor: 'nextrush-env',
    specSecrets,
    defaultKeys,
  };
}

function settleStandardResult(
  result: unknown,
  vendor: string,
  input: Record<string, unknown>,
  sourceByKey: ReadonlyMap<string, string>,
  prefix: string | undefined,
  secretValues: ReadonlySet<string>
): ValidationOutcome<Record<string, unknown>> {
  if (typeof result !== 'object' || result === null || Array.isArray(result)) {
    throw new ConfigValidationError(
      [{ key: '<root>', envVar: prefix ?? '<root>', message: 'validator returned malformed result' }],
      { prefix, secretValues }
    );
  }
  const rec = result as { issues?: unknown; value?: unknown };
  if (rec.issues !== undefined) {
    const rawIssues = Array.isArray(rec.issues)
      ? formatStandardIssues(rec.issues as Parameters<typeof formatStandardIssues>[0])
      : [{ path: '<root>', message: 'validation failed' }];
    const mapped: ConfigValidationIssue[] = rawIssues.map((item) => {
      const key = item.path || '<root>';
      const rootKey = key.split('.')[0] ?? key;
      return {
        key,
        envVar: envVarFor(rootKey, prefix),
        message: item.message,
        source: sourceByKey.get(rootKey),
      };
    });
    throw new ConfigValidationError(mapped, { prefix, secretValues });
  }

  if (!isPlainObject(rec.value)) {
    throw new ConfigValidationError(
      [{ key: '<root>', envVar: prefix ?? '<root>', message: 'schema must resolve to a plain object' }],
      { prefix, secretValues }
    );
  }

  const output = rec.value;
  const defaultKeys = new Set<string>();
  for (const key of Object.keys(output)) {
    if (input[key] === undefined && output[key] !== undefined) {
      defaultKeys.add(key);
    }
  }

  return {
    value: output,
    vendor,
    specSecrets: new Set<string>(),
    defaultKeys,
  };
}

function finalizeCustomOutput(
  output: unknown,
  prefix: string | undefined,
  secretValues: ReadonlySet<string>
): ValidationOutcome<Record<string, unknown>> {
  if (!isPlainObject(output)) {
    throw new ConfigValidationError(
      [{ key: '<root>', envVar: prefix ?? '<root>', message: 'custom validator must return a plain object' }],
      { prefix, secretValues }
    );
  }
  return {
    value: output,
    vendor: 'custom',
    specSecrets: new Set<string>(),
    defaultKeys: new Set<string>(),
  };
}

function wrapCustomError(
  err: unknown,
  prefix: string | undefined,
  secretValues: ReadonlySet<string>
): never {
  if (err instanceof ConfigValidationError) throw err;
  const message = err instanceof Error ? err.message : 'custom validator failed';
  throw new ConfigValidationError(
    [{ key: '<root>', envVar: prefix ?? '<root>', message }],
    { prefix, secretValues }
  );
}

function isUnrecognizedStandardSchema(schema: unknown): boolean {
  return (
    ((typeof schema === 'object' && schema !== null) || typeof schema === 'function') &&
    '~standard' in schema
  );
}

export function validateSync(
  schema: ConfigSchemaInput,
  input: Record<string, unknown>,
  sourceByKey: ReadonlyMap<string, string>,
  prefix: string | undefined,
  secretValues: ReadonlySet<string>
): ValidationOutcome<Record<string, unknown>> {
  // Check Standard Schema before typeof === 'function' because ArkType schemas are callable functions.
  const snap: StandardSchemaSnapshot<Record<string, unknown>> | undefined =
    readStandardSchema<Record<string, unknown>>(schema);
  if (snap !== undefined) {
    let res: unknown;
    try {
      res = snap.validate.call(snap.std, input);
    } catch (err) {
      wrapCustomError(err, prefix, secretValues);
    }
    if (isThenable(res)) {
      Promise.resolve(res).catch(() => undefined);
      throw new ConfigError(
        `[@nextrush/config] Asynchronous Standard Schema ("${snap.vendor}") cannot run inside synchronous defineConfig().`,
        'CONFIG_ASYNC_REQUIRED',
        { fix: 'Use await loadConfig(schema, options) for async schemas or remote sources.' }
      );
    }
    return settleStandardResult(res, snap.vendor, input, sourceByKey, prefix, secretValues);
  }

  if (isUnrecognizedStandardSchema(schema)) {
    throw new ConfigError(
      '[@nextrush/config] Unrecognized Standard Schema version or shape.',
      'CONFIG_INVALID_SCHEMA',
      { fix: 'Ensure the schema implements Standard Schema v1 (~standard.version === 1).' }
    );
  }

  if (typeof schema === 'function') {
    let out: unknown;
    try {
      out = schema(input);
    } catch (err) {
      wrapCustomError(err, prefix, secretValues);
    }
    if (isThenable(out)) {
      Promise.resolve(out).catch(() => undefined);
      throw new ConfigError(
        '[@nextrush/config] Asynchronous validator cannot run inside synchronous defineConfig().',
        'CONFIG_ASYNC_REQUIRED',
        { fix: 'Use await loadConfig(schema, options) for async validators or remote sources.' }
      );
    }
    return finalizeCustomOutput(out, prefix, secretValues);
  }

  if (isEnvFieldMap(schema)) {
    return validateEnvFieldMap(schema, input, sourceByKey, prefix, secretValues);
  }

  throw new ConfigError(
    '[@nextrush/config] Invalid schema: expected env.* field map, Standard Schema v1 object, or custom validator function.',
    'CONFIG_INVALID_SCHEMA',
    {
      fix: 'Pass { PORT: env.port() }, a Standard Schema v1 validator (Zod/Valibot/ArkType/Effect), or a custom (raw) => config function.',
    }
  );
}

export async function validateAsync(
  schema: ConfigSchemaInput,
  input: Record<string, unknown>,
  sourceByKey: ReadonlyMap<string, string>,
  prefix: string | undefined,
  secretValues: ReadonlySet<string>
): Promise<ValidationOutcome<Record<string, unknown>>> {
  const snap: StandardSchemaSnapshot<Record<string, unknown>> | undefined =
    readStandardSchema<Record<string, unknown>>(schema);
  if (snap !== undefined) {
    let res: unknown;
    try {
      res = await snap.validate.call(snap.std, input);
    } catch (err) {
      wrapCustomError(err, prefix, secretValues);
    }
    return settleStandardResult(res, snap.vendor, input, sourceByKey, prefix, secretValues);
  }

  if (isUnrecognizedStandardSchema(schema)) {
    throw new ConfigError(
      '[@nextrush/config] Unrecognized Standard Schema version or shape.',
      'CONFIG_INVALID_SCHEMA',
      { fix: 'Ensure the schema implements Standard Schema v1 (~standard.version === 1).' }
    );
  }

  if (typeof schema === 'function') {
    let out: unknown;
    try {
      out = await schema(input);
    } catch (err) {
      wrapCustomError(err, prefix, secretValues);
    }
    return finalizeCustomOutput(out, prefix, secretValues);
  }

  if (isEnvFieldMap(schema)) {
    return validateEnvFieldMap(schema, input, sourceByKey, prefix, secretValues);
  }

  throw new ConfigError(
    '[@nextrush/config] Invalid schema: expected env.* field map, Standard Schema v1 object, or custom validator function.',
    'CONFIG_INVALID_SCHEMA',
    {
      fix: 'Pass { PORT: env.port() }, a Standard Schema v1 validator (Zod/Valibot/ArkType/Effect), or a custom (raw) => config function.',
    }
  );
}

function editDistanceBounded(a: string, b: string, maxDist: number): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  let prev = new Int32Array(n + 1);
  let curr = new Int32Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    let rowMin = i;
    for (let j = 1; j <= n; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      const val = Math.min((prev[j] ?? 0) + 1, (curr[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n] ?? maxDist + 1;
}

const MAX_NEAR_MISS_KEYS = 64;

export function detectNearMisses(
  providedEnvVars: readonly string[],
  expectedEnvVars: readonly string[]
): ConfigNearMiss[] {
  if (providedEnvVars.length === 0 || expectedEnvVars.length === 0) return [];
  const expectedSet = new Set(expectedEnvVars);
  const cappedExpected = expectedEnvVars.slice(0, MAX_NEAR_MISS_KEYS);
  const hits: ConfigNearMiss[] = [];

  for (const rawKey of providedEnvVars) {
    if (hits.length >= MAX_NEAR_MISS_KEYS) break;
    if (expectedSet.has(rawKey) || rawKey.length < 4) continue;
    let bestKey: string | undefined;
    let bestDist = 3;
    for (const target of cappedExpected) {
      if (target.length < 4 || Math.abs(rawKey.length - target.length) > 2) continue;
      const d = editDistanceBounded(rawKey, target, 2);
      if (d < bestDist) {
        bestDist = d;
        bestKey = target;
      }
    }
    if (bestKey !== undefined) {
      hits.push({ provided: rawKey, suggestion: bestKey });
    }
  }
  return hits;
}
