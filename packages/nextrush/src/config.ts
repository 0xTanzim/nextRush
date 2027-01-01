import { describeThrown, NextRushError } from '@nextrush/errors';
import { detectInstallCommand } from './peer-guard.js';

type ConfigModulePkg = typeof import('@nextrush/config');
type ConfigClassPkg = typeof import('@nextrush/config/class');

const MISSING_CONFIG_PATTERN = /Cannot find (?:module|package) '(@nextrush\/config(?:\/class)?)'/;

let configPkg: ConfigModulePkg;
let configClassPkg: ConfigClassPkg;

try {
  [configPkg, configClassPkg] = await Promise.all([
    import('@nextrush/config'),
    import('@nextrush/config/class'),
  ]);
} catch (err) {
  const message = err instanceof Error ? err.message : describeThrown(err);
  if (!MISSING_CONFIG_PATTERN.test(message)) throw err;
  throw new NextRushError(
    `[CONFIG_PEER_MISSING] \`nextrush/config\` requires \`@nextrush/config\`. Install it with \`${detectInstallCommand()} @nextrush/config\`.`,
    {
      code: 'CONFIG_PEER_MISSING',
      status: 500,
      fix: `Run \`${detectInstallCommand()} @nextrush/config\` and retry.`,
      cause: err,
    }
  );
}

export const ConfigError = configPkg.ConfigError;
export type ConfigError = import('@nextrush/config').ConfigError;
export const ConfigSourceError = configPkg.ConfigSourceError;
export type ConfigSourceError = import('@nextrush/config').ConfigSourceError;
export const ConfigValidationError = configPkg.ConfigValidationError;
export type ConfigValidationError = import('@nextrush/config').ConfigValidationError;
export const CONFIG_META = configPkg.CONFIG_META;
export const DI_TOKEN = configPkg.DI_TOKEN;
export const ENV_FIELD_SPEC = configPkg.ENV_FIELD_SPEC;
export const REDACTED_VALUE = configPkg.REDACTED_VALUE;
export const defineConfig = configPkg.defineConfig;
export const describeConfig = configPkg.describeConfig;
export const env = configPkg.env;
export const loadConfig = configPkg.loadConfig;
export const parseEnvBool = configPkg.parseEnvBool;
export const parseEnvCsv = configPkg.parseEnvCsv;
export const parseEnvJson = configPkg.parseEnvJson;
export const parseEnvNumber = configPkg.parseEnvNumber;
export const parseEnvPort = configPkg.parseEnvPort;
export const parseEnvText = configPkg.parseEnvText;
export const redactValue = configPkg.redactValue;
export const scrubUrlCredentials = configPkg.scrubUrlCredentials;
export const ConfigModule = configClassPkg.ConfigModule;
export const createConfigToken = configClassPkg.createConfigToken;
export const provideConfig = configClassPkg.provideConfig;

export type {
  ConfigDynamicModule,
  ConfigModuleOptions,
  ConfigValueProvider,
} from '@nextrush/config/class';

export type {
  BaseConfigOptions,
  BaseFieldOptions,
  BindingConfigOptions,
  BoolFieldOptions,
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
  CsvFieldOptions,
  CustomConfigValidator,
  DefineConfigOptions,
  EnumFieldOptions,
  EnvFieldMap,
  EnvFieldSpec,
  InferConfigOutput,
  InferFieldMap,
  JsonFieldOptions,
  LoadConfigOptions,
  NumberFieldOptions,
  ParseEnvTextOptions,
  PortFieldOptions,
  SecretFieldOptions,
  StringFieldOptions,
  UrlFieldOptions,
} from '@nextrush/config';
