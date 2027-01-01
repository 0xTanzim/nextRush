import { describe, expect, it } from 'vitest';
import {
  ConfigError,
  ConfigSourceError,
  defineConfig,
  describeConfig,
  env,
  loadConfig,
  type ConfigSource,
} from '../index';

describe('loadConfig — async sources, remote secret bootstrap chaining, timeouts, and sync guard', () => {
  it('passes ctx.current from earlier sources into async remote secret sources and auto-redacts secret:true keys', async () => {
    let seenArn: unknown;
    const remoteVault: ConfigSource = {
      name: 'aws-secrets-manager',
      kind: 'remote',
      secret: true,
      timeoutMs: 2_000,
      async load({ current, signal }) {
        expect(signal.aborted).toBe(false);
        seenArn = current['SECRET_ARN'];
        await Promise.resolve();
        return {
          STRIPE_WEBHOOK_SALT: 'whsec_live_1234567890',
          DB_DSN: 'postgres://svc:VaultPass99@prod.db/main',
        };
      },
    };

    const cfg = await loadConfig(
      {
        SECRET_ARN: env.string(),
        STRIPE_WEBHOOK_SALT: env.string(),
        DB_DSN: env.url(),
      },
      {
        from: [
          { SECRET_ARN: 'arn:aws:secretsmanager:us-east-1:123:secret/prod' },
          remoteVault,
        ],
      }
    );

    expect(seenArn).toBe('arn:aws:secretsmanager:us-east-1:123:secret/prod');
    expect(cfg.STRIPE_WEBHOOK_SALT).toBe('whsec_live_1234567890');
    expect(JSON.stringify(cfg)).not.toContain('whsec_live_1234567890');
    expect(JSON.stringify(cfg)).not.toContain('VaultPass99');

    const manifest = describeConfig(cfg);
    const saltEntry = manifest.keys.find((k) => k.key === 'STRIPE_WEBHOOK_SALT');
    expect(saltEntry?.redacted).toBe(true);
    expect(saltEntry?.source).toBe('aws-secrets-manager');
  });

  it('aborts hung remote secret sources after timeoutMs and fails closed by default', async () => {
    let aborted = false;
    const hungVault: ConfigSource = {
      name: 'hung-vault',
      kind: 'remote',
      secret: true,
      timeoutMs: 30,
      load({ signal }) {
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            aborted = true;
            reject(signal.reason ?? new Error('aborted'));
          });
        });
      },
    };

    let caught: unknown;
    try {
      await loadConfig({ TOKEN: env.string() }, { from: [hungVault] });
    } catch (err) {
      caught = err;
    }

    expect(aborted).toBe(true);
    expect(caught).toBeInstanceOf(ConfigSourceError);
    expect((caught as ConfigSourceError).code).toBe('CONFIG_SOURCE_TIMEOUT');
  });

  it('skips failing remote source only when optional:true is explicitly set and records it in describeConfig', async () => {
    const optionalVault: ConfigSource = {
      name: 'dev-vault',
      kind: 'remote',
      optional: true,
      async load() {
        throw new Error('vault unreachable');
      },
    };

    const cfg = await loadConfig(
      { API_KEY: env.string({ default: 'local-dev-key' }) },
      { from: [optionalVault] }
    );

    expect(cfg.API_KEY).toBe('local-dev-key');
    const manifest = describeConfig(cfg);
    expect(manifest.sources).toEqual([
      { name: 'dev-vault', kind: 'remote', status: 'skipped' },
    ]);
  });

  it('rejects async sources and async Standard Schemas in synchronous defineConfig with CONFIG_ASYNC_REQUIRED', () => {
    const asyncSource: ConfigSource = {
      name: 'remote',
      kind: 'remote',
      async load() {
        return { PORT: '3000' };
      },
    };

    expect(() => defineConfig({ PORT: env.port() }, { from: [asyncSource] })).toThrow(ConfigError);
    try {
      defineConfig({ PORT: env.port() }, { from: [asyncSource] });
    } catch (err) {
      expect((err as ConfigError).code).toBe('CONFIG_ASYNC_REQUIRED');
      expect((err as ConfigError).fix).toContain('loadConfig');
    }

    const asyncStdSchema = {
      '~standard': {
        version: 1 as const,
        vendor: 'async-test',
        async validate(val: unknown) {
          return { value: val as { PORT: string } };
        },
      },
    };
    expect(() => defineConfig(asyncStdSchema, { from: { PORT: '3000' } })).toThrow(ConfigError);
  });
});
