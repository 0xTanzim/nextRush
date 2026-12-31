export {
  env,
  parseEnvBool,
  parseEnvCsv,
  parseEnvJson,
  parseEnvNumber,
  parseEnvPort,
  type BaseFieldOptions,
  type BoolFieldOptions,
  type CsvFieldOptions,
  type EnumFieldOptions,
  type JsonFieldOptions,
  type NumberFieldOptions,
  type PortFieldOptions,
  type SecretFieldOptions,
  type StringFieldOptions,
  type UrlFieldOptions,
} from './coercers';

export { defineConfig, describeConfig, loadConfig } from './engine';
export { parseEnvText } from './env-parser';
export { ConfigError, ConfigSourceError, ConfigValidationError } from './errors';
export { REDACTED_VALUE, redactValue, scrubUrlCredentials } from './redaction';
export { CONFIG_META, DI_TOKEN, ENV_FIELD_SPEC } from './symbols';

export type {
  BaseConfigOptions,
  BindingConfigOptions,
  ConfigKeyManifestEntry,
  ConfigLoadContext,
  ConfigManifestV1,
  ConfigNearMiss,
  ConfigSchemaInput,
  ConfigSource,
  ConfigSourceInput,
  ConfigSourceKind,
  ConfigSourceStatus,
  ConfigValidationIssue,
  CustomConfigValidator,
  DefineConfigOptions,
  EnvFieldMap,
  EnvFieldSpec,
  InferConfigOutput,
  InferFieldMap,
  LoadConfigOptions,
  ParseEnvTextOptions,
} from './types';
