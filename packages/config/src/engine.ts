import type { TokenCarrier } from '@nextrush/types';
import { ConfigError, ConfigSourceError, ConfigValidationError } from './errors';
import { assertTimeoutMs, isForbiddenKey, stripForbiddenKeysDeep } from './env-parser';
import {
  finalizeConfigObject,
  isPlainObject,
  isSecretKeyName,
  scrubSecretsInText,
} from './redaction';
import { CONFIG_META } from './symbols';
import type {
  BaseConfigOptions,
  BindingConfigOptions,
  ConfigKeyManifestEntry,
  ConfigLoadContext,
  ConfigManifestV1,
  ConfigSchemaInput,
  ConfigSource,
  ConfigSourceInput,
  ConfigSourceKind,
  ConfigSourceStatus,
  DefineConfigOptions,
  InferConfigOutput,
  LoadConfigOptions,
} from './types';
import {
  detectNearMisses,
  isEnvFieldMap,
  validateAsync,
  validateSync,
  type ValidationOutcome,
} from './validator';

const DEFAULT_SOURCE_TIMEOUT_MS = 10_000;

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

function isConfigSource(value: unknown): value is ConfigSource {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { name?: unknown }).name === 'string' &&
    typeof (value as { load?: unknown }).load === 'function'
  );
}

function sanitizeCause(
  err: unknown,
  secretValues: ReadonlySet<string>
): { readonly name: string; readonly code?: string; readonly message: string } | undefined {
  if (err === undefined || err === null) return undefined;
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    return {
      name: scrubSecretsInText(err.name, secretValues),
      ...(typeof code === 'string' ? { code: scrubSecretsInText(code, secretValues) } : {}),
      message: scrubSecretsInText(err.message, secretValues),
    };
  }
  return {
    name: 'Error',
    message: scrubSecretsInText(typeof err === 'string' ? err : 'source error', secretValues),
  };
}

function sanitizeSourceError(
  err: ConfigSourceError,
  secretValues: ReadonlySet<string>
): ConfigSourceError {
  const validCode =
    err.code === 'CONFIG_SOURCE_FAILED' ||
    err.code === 'CONFIG_SOURCE_TIMEOUT' ||
    err.code === 'CONFIG_FILE_PARSE_FAILED' ||
    err.code === 'CONFIG_FILE_NOT_FOUND'
      ? err.code
      : 'CONFIG_SOURCE_FAILED';
  return new ConfigSourceError(err.sourceName, err.message, validCode, {
    fix: err.fix ? scrubSecretsInText(err.fix, secretValues) : undefined,
    cause: sanitizeCause(err.cause, secretValues),
    secretValues,
  });
}

export function readRuntimeEnvironment(): Record<string, unknown> {
  const out = Object.create(null) as Record<string, unknown>;
  const g = globalThis as {
    process?: { env?: Record<string, string | undefined> };
    Deno?: { env?: { toObject?: () => Record<string, string> } };
  };
  let raw: Record<string, string | undefined> | undefined;
  if (g.process?.env !== undefined) {
    raw = g.process.env;
  } else if (typeof g.Deno?.env?.toObject === 'function') {
    raw = g.Deno.env.toObject();
  }
  if (raw !== undefined) {
    for (const key of Object.keys(raw)) {
      if (!isForbiddenKey(key)) out[key] = raw[key];
    }
  }
  return out;
}

function normalizeSources(from: ConfigSourceInput | undefined): readonly ConfigSource[] {
  if (from === undefined) {
    return [
      {
        name: 'runtime-env',
        kind: 'env',
        load: () => readRuntimeEnvironment(),
      },
    ];
  }

  const queue: unknown[] = Array.isArray(from) ? (from as readonly unknown[]).slice() : [from];
  const normalized: ConfigSource[] = [];
  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    if (Array.isArray(item)) {
      queue.splice(i, 1, ...(item as readonly unknown[]));
      i--;
      continue;
    }
    if (isConfigSource(item)) {
      normalized.push(item);
    } else if (isPlainObject(item)) {
      const record = stripForbiddenKeysDeep(item) as Record<string, unknown>;
      normalized.push({
        name: `inline#${String(normalized.length)}`,
        kind: 'override',
        load: () => record,
      });
    } else {
      throw new ConfigError(
        `[@nextrush/config] Invalid source at index ${String(i)}: expected a ConfigSource or plain object.`,
        'CONFIG_INVALID_SOURCE',
        { fix: 'Pass a ConfigSource ({ name, load }), a plain object, or an array of sources.' }
      );
    }
  }
  return normalized;
}

interface MergedInputs {
  readonly mergedAll: Record<string, unknown>;
  readonly scopedInput: Record<string, unknown>;
  readonly sourceByKey: Map<string, string>;
  readonly envVarByKey: Map<string, string>;
  readonly secretEnvKeys: Set<string>;
  readonly secretValues: Set<string>;
  readonly sourceStatuses: ConfigSourceStatus[];
}

function mergeRecordInto(
  mergedAll: Record<string, unknown>,
  rawSourceByEnvVar: Map<string, string>,
  secretEnvKeys: Set<string>,
  record: Record<string, unknown>,
  sourceName: string,
  isSecretSource: boolean,
  emptyAsUndefined: boolean
): void {
  const clean = stripForbiddenKeysDeep(record) as Record<string, unknown>;
  for (const key of Object.keys(clean)) {
    if (isForbiddenKey(key)) continue;
    const val = clean[key];
    if (val === undefined) continue;
    if (emptyAsUndefined && val === '') {
      mergedAll[key] = undefined;
      rawSourceByEnvVar.set(key, sourceName);
      if (isSecretSource) secretEnvKeys.add(key);
      continue;
    }
    mergedAll[key] = val;
    rawSourceByEnvVar.set(key, sourceName);
    if (isSecretSource) secretEnvKeys.add(key);
  }
}

const TRIVIAL_SECRET_LITERAL_RE = /^(?:true|false|null|undefined|\d{1,6})$/i;

function collectSecretsFromValue(
  value: unknown,
  out: Set<string>,
  isExplicit = false,
  seen = new WeakSet<object>()
): void {
  if (typeof value === 'string') {
    if (value.length >= 4 && (isExplicit || !TRIVIAL_SECRET_LITERAL_RE.test(value.trim()))) {
      out.add(value);
    }
    return;
  }
  if (typeof value !== 'object' || value === null || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) collectSecretsFromValue(item, out, isExplicit, seen);
    return;
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) collectSecretsFromValue(value[key], out, isExplicit, seen);
  }
}

function scanObjectTreeForSecrets(
  value: unknown,
  keyPath: string,
  explicitSecrets: ReadonlySet<string>,
  extraPatterns: readonly RegExp[] | undefined,
  values: Set<string>,
  seen = new WeakSet<object>()
): void {
  if (typeof value !== 'object' || value === null || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      scanObjectTreeForSecrets(value[i], `${keyPath}[${String(i)}]`, explicitSecrets, extraPatterns, values, seen);
    }
    return;
  }
  if (!isPlainObject(value)) return;
  for (const key of Object.keys(value)) {
    const childPath = keyPath.length > 0 ? `${keyPath}.${key}` : key;
    const child = value[key];
    if (
      isSecretKeyName(key, explicitSecrets, extraPatterns) ||
      isSecretKeyName(childPath, explicitSecrets, extraPatterns)
    ) {
      const explicit = explicitSecrets.has(key) || explicitSecrets.has(childPath);
      collectSecretsFromValue(child, values, explicit);
    } else {
      scanObjectTreeForSecrets(child, childPath, explicitSecrets, extraPatterns, values, seen);
    }
  }
}

function collectKnownSecretValues(
  mergedAll: Record<string, unknown>,
  secretEnvKeys: ReadonlySet<string>,
  scopedInput: Record<string, unknown> | undefined,
  schema: ConfigSchemaInput | undefined,
  options: BaseConfigOptions<Record<string, unknown>> | undefined
): Set<string> {
  const explicitSecrets = new Set<string>(secretEnvKeys);
  if (options?.secrets !== undefined) {
    for (const s of options.secrets) explicitSecrets.add(s);
  }
  if (schema !== undefined && isEnvFieldMap(schema)) {
    for (const key of Object.keys(schema)) {
      if (schema[key]?.secret === true) {
        explicitSecrets.add(key);
        if (options?.prefix) explicitSecrets.add(`${options.prefix}${key}`);
      }
    }
  }
  const values = new Set<string>();
  for (const envKey of secretEnvKeys) {
    if (Object.hasOwn(mergedAll, envKey)) collectSecretsFromValue(mergedAll[envKey], values, true);
  }
  if (options?.secrets !== undefined) {
    for (const key of options.secrets) {
      if (Object.hasOwn(mergedAll, key)) collectSecretsFromValue(mergedAll[key], values, true);
    }
  }
  if (scopedInput !== undefined) {
    scanObjectTreeForSecrets(scopedInput, '', explicitSecrets, options?.redactPatterns, values);
  } else {
    scanObjectTreeForSecrets(mergedAll, '', explicitSecrets, options?.redactPatterns, values);
  }
  return values;
}

function buildScopedInputs(
  schema: ConfigSchemaInput,
  mergedAll: Record<string, unknown>,
  rawSourceByEnvVar: Map<string, string>,
  secretEnvKeys: Set<string>,
  sourceStatuses: ConfigSourceStatus[],
  options: BaseConfigOptions<Record<string, unknown>> | undefined
): MergedInputs {
  const prefix = options?.prefix;
  const hasPrefix = prefix !== undefined && prefix.length > 0;
  const scoped = Object.create(null) as Record<string, unknown>;
  const sourceByKey = new Map<string, string>();
  const envVarByKey = new Map<string, string>();
  const scopedSecrets = new Set<string>();

  if (hasPrefix) {
    for (const envVar of Object.keys(mergedAll)) {
      if (!envVar.startsWith(prefix)) continue;
      if (mergedAll[envVar] === undefined) continue;
      const stripped = envVar.slice(prefix.length);
      if (stripped.length === 0 || isForbiddenKey(stripped)) continue;
      scoped[stripped] = mergedAll[envVar];
      envVarByKey.set(stripped, envVar);
      const src = rawSourceByEnvVar.get(envVar);
      if (src !== undefined) sourceByKey.set(stripped, src);
      if (
        secretEnvKeys.has(envVar) ||
        isSecretKeyName(envVar, secretEnvKeys, options?.redactPatterns) ||
        (options?.secrets !== undefined && options.secrets.includes(envVar))
      ) {
        scopedSecrets.add(stripped);
      }
    }
  } else {
    for (const key of Object.keys(mergedAll)) {
      if (mergedAll[key] === undefined) continue;
      scoped[key] = mergedAll[key];
      envVarByKey.set(key, key);
      const src = rawSourceByEnvVar.get(key);
      if (src !== undefined) sourceByKey.set(key, src);
      if (secretEnvKeys.has(key)) scopedSecrets.add(key);
    }
  }

  const secretValues = collectKnownSecretValues(mergedAll, secretEnvKeys, scoped, schema, options);
  let finalInput = scoped;
  if (options?.map !== undefined) {
    try {
      const mapped = options.map(scoped);
      if (!isPlainObject(mapped)) {
        throw new ConfigValidationError(
          [{ key: '<map>', envVar: prefix ?? '<map>', message: 'options.map() must return a plain object' }],
          { prefix, secretValues }
        );
      }
      finalInput = mapped;
      const postMapSecrets = collectKnownSecretValues(
        mergedAll,
        secretEnvKeys,
        finalInput,
        schema,
        options
      );
      for (const s of postMapSecrets) secretValues.add(s);
    } catch (err) {
      if (err instanceof ConfigValidationError) throw err;
      const msg = err instanceof Error ? err.message : 'options.map() failed';
      throw new ConfigValidationError([{ key: '<map>', envVar: prefix ?? '<map>', message: msg }], {
        prefix,
        secretValues,
      });
    }
  }

  return {
    mergedAll,
    scopedInput: finalInput,
    sourceByKey,
    envVarByKey,
    secretEnvKeys: scopedSecrets,
    secretValues,
    sourceStatuses,
  };
}

function freezeCurrentSnapshot(mergedAll: Record<string, unknown>): Readonly<Record<string, unknown>> {
  const snap = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(mergedAll)) {
    snap[key] = mergedAll[key];
  }
  return Object.freeze(snap);
}

function shouldSwallowOptionalError(
  source: ConfigSource,
  err: unknown,
  outerSignal?: AbortSignal
): boolean {
  if (source.optional !== true) return false;
  if (outerSignal?.aborted === true) return false;
  if (err instanceof ConfigSourceError && err.code === 'CONFIG_FILE_PARSE_FAILED') {
    return false;
  }
  return true;
}

function collectSourcesSync(
  schema: ConfigSchemaInput,
  sources: readonly ConfigSource[],
  options: BaseConfigOptions<Record<string, unknown>> | undefined
): MergedInputs {
  const emptyAsUndefined = options?.emptyAsUndefined !== false;
  const mergedAll = Object.create(null) as Record<string, unknown>;
  const rawSourceByEnvVar = new Map<string, string>();
  const secretEnvKeys = new Set<string>();
  const sourceStatuses: ConfigSourceStatus[] = [];
  const controller = new AbortController();

  for (const source of sources) {
    const kind: ConfigSourceKind = source.kind ?? 'override';
    let loaded: unknown;
    try {
      const ctx: ConfigLoadContext = {
        signal: controller.signal,
        current: freezeCurrentSnapshot(mergedAll),
      };
      loaded = source.load(ctx);
    } catch (err) {
      if (shouldSwallowOptionalError(source, err)) {
        sourceStatuses.push({ name: source.name, kind, status: 'skipped' });
        continue;
      }
      const secretValues = collectKnownSecretValues(mergedAll, secretEnvKeys, undefined, schema, options);
      if (err instanceof ConfigSourceError) throw sanitizeSourceError(err, secretValues);
      throw new ConfigSourceError(
        source.name,
        err instanceof Error ? err.message : 'failed to load source',
        'CONFIG_SOURCE_FAILED',
        { cause: sanitizeCause(err, secretValues), secretValues }
      );
    }

    if (isThenable(loaded)) {
      Promise.resolve(loaded).catch(() => undefined);
      controller.abort();
      throw new ConfigError(
        `[@nextrush/config] Asynchronous source "${source.name}" cannot run inside synchronous defineConfig().`,
        'CONFIG_ASYNC_REQUIRED',
        { fix: 'Use await loadConfig(schema, options) for async or remote sources.' }
      );
    }

    if (!isPlainObject(loaded)) {
      const secretValues = collectKnownSecretValues(mergedAll, secretEnvKeys, undefined, schema, options);
      throw new ConfigSourceError(
        source.name,
        'source load() must return a plain object record.',
        'CONFIG_SOURCE_FAILED',
        {
          fix: `Return a plain object ({ KEY: value }) from source "${source.name}".`,
          secretValues,
        }
      );
    }

    mergeRecordInto(
      mergedAll,
      rawSourceByEnvVar,
      secretEnvKeys,
      loaded,
      source.name,
      source.secret === true,
      emptyAsUndefined
    );
    sourceStatuses.push({ name: source.name, kind, status: 'loaded' });
  }

  return buildScopedInputs(schema, mergedAll, rawSourceByEnvVar, secretEnvKeys, sourceStatuses, options);
}

async function runWithTimeoutAndAbort<T>(
  label: string,
  fn: (signal: AbortSignal) => T | Promise<T>,
  timeoutMs: number,
  outerSignal: AbortSignal | undefined,
  secretValues: ReadonlySet<string>
): Promise<T> {
  if (outerSignal?.aborted === true) {
    throw new ConfigSourceError(label, 'aborted before loading', 'CONFIG_SOURCE_FAILED', {
      cause: sanitizeCause(outerSignal.reason, secretValues),
      secretValues,
    });
  }

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onOuterAbort: (() => void) | undefined;

  const racers: Promise<T>[] = [];

  if (outerSignal !== undefined) {
    const abortPromise = new Promise<never>((_resolve, reject) => {
      onOuterAbort = (): void => {
        const err = new ConfigSourceError(label, 'aborted', 'CONFIG_SOURCE_FAILED', {
          cause: sanitizeCause(outerSignal.reason, secretValues),
          secretValues,
        });
        controller.abort(outerSignal.reason);
        reject(err);
      };
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    });
    racers.push(abortPromise);
  }

  if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const err = new ConfigSourceError(
          label,
          `timed out after ${String(timeoutMs)}ms`,
          'CONFIG_SOURCE_TIMEOUT',
          { fix: `Increase timeoutMs for "${label}" or check network connectivity.` }
        );
        controller.abort(err);
        reject(err);
      }, timeoutMs);
    });
    racers.push(timeoutPromise);
  }

  const taskPromise = Promise.resolve().then(() => fn(controller.signal));
  // WHY: prevents late post-timeout/abort rejection from escaping as unhandledRejection.
  taskPromise.catch(() => undefined);
  racers.unshift(taskPromise);

  try {
    return racers.length > 1 ? await Promise.race(racers) : await taskPromise;
  } catch (err) {
    if (err instanceof ConfigSourceError) throw sanitizeSourceError(err, secretValues);
    if (err instanceof ConfigValidationError || err instanceof ConfigError) throw err;
    throw new ConfigSourceError(
      label,
      err instanceof Error ? err.message : 'failed to load source',
      'CONFIG_SOURCE_FAILED',
      { cause: sanitizeCause(err, secretValues), secretValues }
    );
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (outerSignal !== undefined && onOuterAbort !== undefined) {
      outerSignal.removeEventListener('abort', onOuterAbort);
    }
  }
}

async function collectSourcesAsync(
  schema: ConfigSchemaInput,
  sources: readonly ConfigSource[],
  options: LoadConfigOptions<Record<string, unknown>> | undefined
): Promise<MergedInputs> {
  const emptyAsUndefined = options?.emptyAsUndefined !== false;
  const defaultTimeout = assertTimeoutMs(options?.timeoutMs ?? DEFAULT_SOURCE_TIMEOUT_MS, 'timeoutMs');
  const mergedAll = Object.create(null) as Record<string, unknown>;
  const rawSourceByEnvVar = new Map<string, string>();
  const secretEnvKeys = new Set<string>();
  const sourceStatuses: ConfigSourceStatus[] = [];

  for (const source of sources) {
    const kind: ConfigSourceKind = source.kind ?? 'override';
    const timeoutMs = assertTimeoutMs(source.timeoutMs ?? defaultTimeout, 'timeoutMs', source.name);
    const secretValues = collectKnownSecretValues(mergedAll, secretEnvKeys, undefined, schema, options);
    let loaded: unknown;
    try {
      loaded = await runWithTimeoutAndAbort(
        source.name,
        (signal) =>
          source.load({
            signal,
            current: freezeCurrentSnapshot(mergedAll),
          }),
        timeoutMs,
        options?.signal,
        secretValues
      );
    } catch (err) {
      if (shouldSwallowOptionalError(source, err, options?.signal)) {
        sourceStatuses.push({ name: source.name, kind, status: 'skipped' });
        continue;
      }
      throw err;
    }

    if (!isPlainObject(loaded)) {
      throw new ConfigSourceError(
        source.name,
        'source load() must return a plain object record.',
        'CONFIG_SOURCE_FAILED',
        {
          fix: `Return a plain object ({ KEY: value }) from source "${source.name}".`,
          secretValues,
        }
      );
    }

    mergeRecordInto(
      mergedAll,
      rawSourceByEnvVar,
      secretEnvKeys,
      loaded,
      source.name,
      source.secret === true,
      emptyAsUndefined
    );
    sourceStatuses.push({ name: source.name, kind, status: 'loaded' });
  }

  return buildScopedInputs(schema, mergedAll, rawSourceByEnvVar, secretEnvKeys, sourceStatuses, options);
}

function assembleFinalConfig<T extends Record<string, unknown>>(
  merged: MergedInputs,
  outcome: ValidationOutcome<Record<string, unknown>>,
  options: BaseConfigOptions<Record<string, unknown>> | undefined
): Readonly<T> & TokenCarrier<Readonly<T>> {
  const prefix = options?.prefix;
  const explicitSecrets = new Set<string>();
  if (options?.secrets !== undefined) {
    for (const s of options.secrets) explicitSecrets.add(s);
  }
  for (const s of outcome.specSecrets) explicitSecrets.add(s);
  for (const s of merged.secretEnvKeys) explicitSecrets.add(s);

  const outputKeys = Object.keys(outcome.value);
  const expectedEnvVars: string[] = [];
  const keyEntries: ConfigKeyManifestEntry[] = [];

  for (const key of outputKeys) {
    const envVar =
      merged.envVarByKey.get(key) ??
      (prefix !== undefined && prefix.length > 0 ? `${prefix}${key}` : key);
    expectedEnvVars.push(envVar);
    const usedDefault = outcome.defaultKeys.has(key);
    const source = usedDefault
      ? 'default'
      : (merged.sourceByKey.get(key) ?? (outcome.value[key] === undefined ? 'unset' : 'unknown'));
    const redacted =
      isSecretKeyName(key, explicitSecrets, options?.redactPatterns) ||
      isSecretKeyName(envVar, explicitSecrets, options?.redactPatterns);
    keyEntries.push({
      key,
      envVar,
      source,
      usedDefault,
      redacted,
    });
  }

  const nearMisses = detectNearMisses(Object.keys(merged.mergedAll), expectedEnvVars);
  const manifest: ConfigManifestV1 = {
    schema: 'nextrush.config.v1',
    validatorVendor: outcome.vendor,
    ...(prefix !== undefined ? { prefix } : {}),
    sources: merged.sourceStatuses,
    keys: keyEntries,
    nearMisses,
  };

  const secretValues = new Set<string>(merged.secretValues);
  scanObjectTreeForSecrets(outcome.value, '', explicitSecrets, options?.redactPatterns, secretValues);

  return finalizeConfigObject(
    outcome.value as T,
    manifest,
    explicitSecrets,
    options?.redactPatterns,
    prefix ?? 'root',
    secretValues,
    options?.token
  );
}

export function defineConfig<TSchema extends ConfigSchemaInput>(
  schema: TSchema,
  options?: DefineConfigOptions<InferConfigOutput<TSchema>>
): Readonly<InferConfigOutput<TSchema>> & TokenCarrier<Readonly<InferConfigOutput<TSchema>>> {
  const sources = normalizeSources(options?.from);
  const merged = collectSourcesSync(schema, sources, options);
  const outcome = validateSync(
    schema,
    merged.scopedInput,
    merged.sourceByKey,
    options?.prefix,
    merged.secretValues
  );
  return assembleFinalConfig<InferConfigOutput<TSchema>>(merged, outcome, options);
}

defineConfig.fromBinding = function fromBinding<TSchema extends ConfigSchemaInput>(
  schema: TSchema,
  options?: BindingConfigOptions<InferConfigOutput<TSchema>>
): (
  binding: Record<string, unknown>
) => Readonly<InferConfigOutput<TSchema>> & TokenCarrier<Readonly<InferConfigOutput<TSchema>>> {
  const cache = new WeakMap<
    object,
    Readonly<InferConfigOutput<TSchema>> & TokenCarrier<Readonly<InferConfigOutput<TSchema>>>
  >();
  return (
    binding: Record<string, unknown>
  ): Readonly<InferConfigOutput<TSchema>> & TokenCarrier<Readonly<InferConfigOutput<TSchema>>> => {
    const rawBinding: unknown = binding;
    if (typeof rawBinding !== 'object' || rawBinding === null || Array.isArray(rawBinding)) {
      throw new ConfigError(
        '[@nextrush/config] defineConfig.fromBinding() expects a non-null binding object.',
        'CONFIG_INVALID_SOURCE',
        { fix: 'Pass the runtime env binding object (e.g., Cloudflare Workers fetch env).' }
      );
    }
    const existing = cache.get(binding);
    if (existing !== undefined) return existing;
    const plainBinding = Object.create(null) as Record<string, unknown>;
    for (const key of Object.keys(binding)) {
      if (!isForbiddenKey(key)) plainBinding[key] = binding[key];
    }
    const resolved = defineConfig(schema, {
      ...options,
      from: {
        name: 'runtime-binding',
        kind: 'env',
        load: () => plainBinding,
      },
    });
    cache.set(binding, resolved);
    return resolved;
  };
};

export async function loadConfig<TSchema extends ConfigSchemaInput>(
  schema: TSchema,
  options?: LoadConfigOptions<InferConfigOutput<TSchema>>
): Promise<
  Readonly<InferConfigOutput<TSchema>> & TokenCarrier<Readonly<InferConfigOutput<TSchema>>>
> {
  const sources = normalizeSources(options?.from);
  const merged = await collectSourcesAsync(schema, sources, options);
  const timeoutMs = assertTimeoutMs(options?.timeoutMs ?? DEFAULT_SOURCE_TIMEOUT_MS, 'timeoutMs');
  const outcome = await runWithTimeoutAndAbort(
    'validator',
    () =>
      validateAsync(
        schema,
        merged.scopedInput,
        merged.sourceByKey,
        options?.prefix,
        merged.secretValues
      ),
    timeoutMs,
    options?.signal,
    merged.secretValues
  );
  if (options?.signal?.aborted === true) {
    throw new ConfigSourceError('validator', 'aborted', 'CONFIG_SOURCE_FAILED', {
      cause: sanitizeCause(options.signal.reason, merged.secretValues),
      secretValues: merged.secretValues,
    });
  }
  return assembleFinalConfig<InferConfigOutput<TSchema>>(merged, outcome, options);
}

export function describeConfig(config: object): ConfigManifestV1 {
  const meta = (config as Record<symbol, unknown>)[CONFIG_META] as ConfigManifestV1 | undefined;
  if (meta === undefined) {
    throw new ConfigError(
      '[@nextrush/config] describeConfig() expects a config object returned by defineConfig() or loadConfig().',
      'CONFIG_INVALID_INSTANCE',
      { fix: 'Pass the object returned by defineConfig(), loadConfig(), or createTestConfig().' }
    );
  }
  return meta;
}
