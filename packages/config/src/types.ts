import type { StandardSchemaV1, Token } from '@nextrush/types';
import type { ENV_FIELD_SPEC } from './symbols';

export type ConfigSourceKind = 'env' | 'file' | 'remote' | 'override';

export interface ConfigLoadContext {
  readonly signal: AbortSignal;
  readonly current: Readonly<Record<string, unknown>>;
}

export interface ConfigSource {
  readonly name: string;
  readonly kind?: ConfigSourceKind;
  readonly secret?: boolean;
  readonly optional?: boolean;
  readonly timeoutMs?: number;
  load(ctx: ConfigLoadContext): Record<string, unknown> | Promise<Record<string, unknown>>;
}

export type ConfigSourceInput =
  | ConfigSource
  | Readonly<Record<string, unknown>>
  | readonly (ConfigSource | readonly ConfigSource[] | Readonly<Record<string, unknown>>)[];

export interface EnvFieldSpec<T = unknown> {
  readonly [ENV_FIELD_SPEC]: true;
  readonly kind: string;
  readonly optional: boolean;
  readonly hasDefault: boolean;
  readonly defaultValue?: T;
  readonly secret: boolean;
  readonly parse: (raw: unknown, key: string) => T;
}

export type EnvFieldMap = Readonly<Record<string, EnvFieldSpec>>;

export type InferFieldMap<TMap extends EnvFieldMap> = {
  readonly [K in keyof TMap]: TMap[K] extends EnvFieldSpec<infer TVal> ? TVal : never;
};

export type CustomConfigValidator<T extends Record<string, unknown> = Record<string, unknown>> = (
  raw: Readonly<Record<string, unknown>>
) => T | Promise<T>;

export type ConfigSchemaInput =
  | StandardSchemaV1<unknown, Record<string, unknown>>
  | EnvFieldMap
  | CustomConfigValidator;

export type InferConfigOutput<TSchema> =
  TSchema extends StandardSchemaV1<unknown, infer TOut>
    ? TOut extends Record<string, unknown>
      ? TOut
      : Record<string, unknown>
    : TSchema extends CustomConfigValidator<infer TOut>
      ? TOut
      : TSchema extends EnvFieldMap
        ? InferFieldMap<TSchema>
        : Record<string, unknown>;

export interface ConfigValidationIssue {
  readonly key: string;
  readonly envVar: string;
  readonly message: string;
  readonly source?: string;
}

export interface ConfigSourceStatus {
  readonly name: string;
  readonly kind: ConfigSourceKind;
  readonly status: 'loaded' | 'skipped';
}

export interface ConfigKeyManifestEntry {
  readonly key: string;
  readonly envVar: string;
  readonly source: string;
  readonly usedDefault: boolean;
  readonly redacted: boolean;
}

export interface ConfigNearMiss {
  readonly provided: string;
  readonly suggestion: string;
}

export interface ConfigManifestV1 {
  readonly schema: 'nextrush.config.v1';
  readonly validatorVendor: string;
  readonly prefix?: string;
  readonly sources: readonly ConfigSourceStatus[];
  readonly keys: readonly ConfigKeyManifestEntry[];
  readonly nearMisses: readonly ConfigNearMiss[];
}

export interface BaseConfigOptions<TOut extends Record<string, unknown>> {
  readonly prefix?: string;
  readonly emptyAsUndefined?: boolean;
  readonly secrets?: readonly (Extract<keyof TOut, string> | string)[];
  readonly redactPatterns?: readonly RegExp[];
  readonly map?: (raw: Readonly<Record<string, unknown>>) => Record<string, unknown>;
  readonly token?: Token<TOut> | symbol;
}

export interface DefineConfigOptions<TOut extends Record<string, unknown>>
  extends BaseConfigOptions<TOut> {
  readonly from?: ConfigSourceInput;
}

export interface LoadConfigOptions<TOut extends Record<string, unknown>>
  extends BaseConfigOptions<TOut> {
  readonly from?: ConfigSourceInput;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export type BindingConfigOptions<TOut extends Record<string, unknown>> = BaseConfigOptions<TOut>;

export interface ParseEnvTextOptions {
  readonly maxBytes?: number;
  readonly maxKeys?: number;
  readonly sourceName?: string;
}
