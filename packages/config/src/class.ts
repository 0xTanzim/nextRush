import type { Token } from '@nextrush/types';
import { ConfigError } from './errors';
import { DI_TOKEN } from './symbols';

export interface ConfigValueProvider<T extends object = object> {
  readonly provide: Token<T>;
  readonly useValue: T;
}

export interface ConfigDynamicModule {
  readonly module: typeof ConfigModule;
  readonly global: boolean;
  readonly providers: readonly ConfigValueProvider[];
  readonly exports: readonly Token[];
}

export interface ConfigModuleOptions {
  readonly global?: boolean;
}

let nextConfigModuleId = 0;

export function createConfigToken<T extends object>(name: string): Token<T> {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    throw new ConfigError(
      '[@nextrush/config/class] createConfigToken(name) requires a non-empty string name.',
      'CONFIG_INVALID_TOKEN',
      { fix: 'Pass a descriptive token name, e.g. createConfigToken<DbConfig>("DB_CONFIG").' }
    );
  }
  return Symbol(`@nextrush/config:${trimmed}`);
}

function readConfigToken<T extends object>(config: T): Token<T> {
  const token = (config as Record<symbol, unknown>)[DI_TOKEN] as Token<T> | undefined;
  if (token === undefined) {
    throw new ConfigError(
      '[@nextrush/config/class] Expected a config object returned by defineConfig(), loadConfig(), or createTestConfig().',
      'CONFIG_INVALID_INSTANCE',
      { fix: 'Pass the object returned by defineConfig(), loadConfig(), or createTestConfig().' }
    );
  }
  return token;
}

export function provideConfig(...configs: readonly object[]): ConfigValueProvider[] {
  const seen = new Map<Token, object>();
  const out: ConfigValueProvider[] = [];
  for (const cfg of configs) {
    const token = readConfigToken(cfg);
    const existing = seen.get(token);
    if (existing !== undefined) {
      if (existing === cfg) continue;
      throw new ConfigError(
        `[@nextrush/config/class] Duplicate config token "${String(token)}" bound to two different config objects.`,
        'CONFIG_INVALID_TOKEN',
        { fix: 'Give each distinct config object its own token via createConfigToken().' }
      );
    }
    seen.set(token, cfg);
    out.push({
      provide: token,
      useValue: cfg,
    });
  }
  return out;
}

export class ConfigModule {
  readonly moduleName = 'ConfigModule';

  static forRoot(
    configs: readonly object[],
    options: ConfigModuleOptions = {}
  ): ConfigDynamicModule {
    const providers = provideConfig(...configs);
    const exportsList = providers.map((p) => p.provide);
    nextConfigModuleId++;
    class ScopedConfigModule extends ConfigModule {}
    Object.defineProperty(ScopedConfigModule, 'name', {
      value: `ConfigModule#${String(nextConfigModuleId)}`,
    });
    return {
      module: ScopedConfigModule,
      global: options.global ?? true,
      providers,
      exports: exportsList,
    };
  }

  static async forRootAsync(
    factory: () => readonly object[] | Promise<readonly object[]>,
    options: ConfigModuleOptions = {}
  ): Promise<ConfigDynamicModule> {
    const resolved = await factory();
    return ConfigModule.forRoot(resolved, options);
  }
}
