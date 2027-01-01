import { inspect } from 'node:util';
import { type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  ConfigValidationError,
  defineConfig,
  describeConfig,
  env,
  loadConfig,
  parseEnvBool,
  parseEnvCsv,
  parseEnvJson,
  parseEnvPort,
} from '../index';

describe('defineConfig — vendor-agnostic 3-mode validation, coercers, redaction, and Workers bindings', () => {
  it('supports Mode A zero-dependency built-in env.* field specs with exact inference and edge-case coercers', () => {
    const cfg = defineConfig(
      {
        NODE_ENV: env.enum(['development', 'test', 'production'], { default: 'development' }),
        PORT: env.port({ default: 3000 }),
        DEBUG: env.bool({ default: false }),
        RATE_LIMIT: env.int({ min: 1, max: 1000, default: 60 }),
        API_URL: env.url(),
        CORS_ORIGINS: env.csv({ default: ['http://localhost:3000'] }),
        FEATURE_FLAGS: env.json<{ beta: boolean }>({ default: { beta: false } }),
        JWT_SECRET: env.secret({ minLength: 32 }),
      },
      {
        from: {
          PORT: '8080',
          DEBUG: 'false',
          API_URL: 'https://api.example.com',
          CORS_ORIGINS: ' https://a.com , https://b.com , ',
          FEATURE_FLAGS: '{"beta":true}',
          JWT_SECRET: 's'.repeat(32),
        },
      }
    );

    expect(cfg.NODE_ENV).toBe('development');
    expect(cfg.PORT).toBe(8080);
    expect(cfg.DEBUG).toBe(false);
    expect(cfg.RATE_LIMIT).toBe(60);
    expect(cfg.API_URL).toBe('https://api.example.com');
    expect(cfg.CORS_ORIGINS).toEqual(['https://a.com', 'https://b.com']);
    expect(cfg.FEATURE_FLAGS).toEqual({ beta: true });
    expect(cfg.JWT_SECRET).toBe('s'.repeat(32));
    expect(Object.isFrozen(cfg)).toBe(true);
    expect(Object.isFrozen(cfg.CORS_ORIGINS)).toBe(true);
    expect(Object.isFrozen(cfg.FEATURE_FLAGS)).toBe(true);
    expect(Object.keys(cfg).sort()).toEqual([
      'API_URL',
      'CORS_ORIGINS',
      'DEBUG',
      'FEATURE_FLAGS',
      'JWT_SECRET',
      'NODE_ENV',
      'PORT',
      'RATE_LIMIT',
    ]);
  });

  it('supports Mode B Standard Schema v1 across Zod, ArkType, and vendor-agnostic Standard Schema objects', () => {
    const zodCfg = defineConfig(
      z.object({
        PORT: z.coerce.number().int().default(3000),
        DEBUG: z.preprocess(parseEnvBool, z.boolean()).default(false),
        JWT_SECRET: z.string().min(16),
      }),
      {
        from: { PORT: '4000', DEBUG: 'no', JWT_SECRET: 'super-secret-value-123' },
        secrets: ['JWT_SECRET'],
      }
    );
    expect(zodCfg).toEqual({ PORT: 4000, DEBUG: false, JWT_SECRET: 'super-secret-value-123' });

    const arkCfg = defineConfig(
      type({
        APP_NAME: 'string',
        REGION: "'us' | 'eu'",
      }),
      { from: { APP_NAME: 'billing', REGION: 'eu' } }
    );
    expect(arkCfg).toEqual({ APP_NAME: 'billing', REGION: 'eu' });

    const customStdSchema = {
      '~standard': {
        version: 1 as const,
        vendor: 'custom-std',
        validate(input: unknown) {
          const rec = input as Record<string, unknown>;
          if (typeof rec['HOST'] !== 'string') {
            return { issues: [{ path: ['HOST'], message: 'HOST must be a string' }] };
          }
          return { value: { HOST: rec['HOST'] } };
        },
      },
    };
    const stdCfg = defineConfig(customStdSchema, { from: { HOST: '0.0.0.0' } });
    expect(stdCfg.HOST).toBe('0.0.0.0');
  });

  it('supports Mode C plain custom validator functions with zero schema library', () => {
    const cfg = defineConfig(
      (raw) => ({
        port: parseEnvPort(raw['PORT'] ?? 3000),
        debug: parseEnvBool(raw['DEBUG'] ?? false),
        origins: parseEnvCsv(raw['ORIGINS'] ?? 'a,b'),
        meta: parseEnvJson(raw['META'] ?? '{"env":"prod"}') as { env: string },
        parsedUrl: new URL(String(raw['URL'])),
      }),
      {
        from: { PORT: '9000', DEBUG: '0', URL: 'https://nextrush.dev' },
      }
    );
    expect(cfg.port).toBe(9000);
    expect(cfg.debug).toBe(false);
    expect(cfg.origins).toEqual(['a', 'b']);
    expect(cfg.meta).toEqual({ env: 'prod' });
    expect(cfg.parsedUrl).toBeInstanceOf(URL);
    expect(cfg.parsedUrl.hostname).toBe('nextrush.dev');
  });

  it('normalizes empty strings to undefined by default and rejects ambiguous booleans and invalid ports', () => {
    const withDefault = defineConfig(
      {
        REDIS_URL: env.string({ default: 'redis://localhost:6379' }),
        OPTIONAL_TAG: env.string({ optional: true }),
      },
      { from: { REDIS_URL: '', OPTIONAL_TAG: '' } }
    );
    expect(withDefault.REDIS_URL).toBe('redis://localhost:6379');
    expect(withDefault.OPTIONAL_TAG).toBeUndefined();

    expect(() => parseEnvBool('maybe')).toThrow();
    expect(() => parseEnvPort('')).toThrow();
    expect(() => parseEnvPort('3000abc')).toThrow();
    expect(() => parseEnvPort('70000')).toThrow();
    expect(() => parseEnvPort('0')).toThrow();
  });

  it('strips explicit prefix deterministically, aggregates all validation errors at once, and never echoes secret values', () => {
    const rawSecret = 'ULTRA_SECRET_DO_NOT_ECHO_999';
    let caught: unknown;
    try {
      defineConfig(
        {
          URL: env.url({ secret: true }),
          SECRET: env.secret({ minLength: 40 }),
          PORT: env.port(),
        },
        {
          prefix: 'DB_',
          from: {
            DB_URL: 'not-a-url',
            DB_SECRET: rawSecret,
            DB_PORT: 'bad-port',
          },
        }
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ConfigValidationError);
    const err = caught as ConfigValidationError;
    expect(err.code).toBe('CONFIG_VALIDATION_FAILED');
    expect(err.issues).toHaveLength(3);
    expect(err.issues.map((i) => i.envVar).sort()).toEqual(['DB_PORT', 'DB_SECRET', 'DB_URL']);
    expect(err.message).not.toContain(rawSecret);
    expect(err.fix).toBeDefined();
    expect(err.fix).not.toContain(rawSecret);
    expect(JSON.stringify(err.issues)).not.toContain(rawSecret);
  });

  it('auto-redacts secrets and URL credentials in JSON.stringify, util.inspect, and describeConfig while keeping code access intact', () => {
    const cfg = defineConfig(
      {
        DATABASE_URL: env.url(),
        JWT_SECRET: env.string(),
        PUBLIC_NAME: env.string(),
        PORT: env.port({ default: 3000 }),
      },
      {
        from: {
          DATABASE_URL: 'postgres://admin:SuperSecretPass@db.internal:5432/app',
          JWT_SECRET: 'jwt-top-secret-token-value',
          PUBLIC_NAME: 'orders-api',
          DATABSE_URL: 'typo-unused',
        },
      }
    );

    expect(cfg.JWT_SECRET).toBe('jwt-top-secret-token-value');
    expect(cfg.DATABASE_URL).toBe('postgres://admin:SuperSecretPass@db.internal:5432/app');

    const json = JSON.stringify(cfg);
    expect(json).not.toContain('jwt-top-secret-token-value');
    expect(json).not.toContain('SuperSecretPass');
    expect(json).toContain('"[REDACTED]"');
    expect(json).toContain('postgres://admin:[REDACTED]@db.internal:5432/app');
    expect(json).toContain('"orders-api"');

    const inspected = inspect(cfg);
    expect(inspected).not.toContain('jwt-top-secret-token-value');
    expect(inspected).not.toContain('SuperSecretPass');

    const manifest = describeConfig(cfg);
    expect(manifest.schema).toBe('nextrush.config.v1');
    expect(JSON.stringify(manifest)).not.toContain('jwt-top-secret-token-value');
    expect(JSON.stringify(manifest)).not.toContain('SuperSecretPass');
    expect(manifest.keys.find((k) => k.key === 'JWT_SECRET')?.redacted).toBe(true);
    expect(manifest.keys.find((k) => k.key === 'PORT')?.usedDefault).toBe(true);
    expect(manifest.nearMisses).toEqual([
      { provided: 'DATABSE_URL', suggestion: 'DATABASE_URL' },
    ]);
  });

  it('memoizes Cloudflare Workers / Edge bindings via defineConfig.fromBinding using WeakMap', () => {
    let calls = 0;
    const readEnv = defineConfig.fromBinding((raw) => {
      calls++;
      return { apiKey: String(raw['API_KEY']), port: parseEnvPort(raw['PORT'] ?? 8787) };
    });

    const bindingA = { API_KEY: 'k-alpha', PORT: '8787' };
    const bindingB = { API_KEY: 'k-beta', PORT: '9000' };

    const a1 = readEnv(bindingA);
    const a2 = readEnv(bindingA);
    const b1 = readEnv(bindingB);

    expect(a1).toBe(a2);
    expect(a1).not.toBe(b1);
    expect(a1.apiKey).toBe('k-alpha');
    expect(b1.port).toBe(9000);
    expect(calls).toBe(2);
    expect(JSON.stringify(a1)).not.toContain('k-alpha');
  });

  it('rejects non-function objects with an unrecognized ~standard version in sync and async loaders', async () => {
    const futureSchema = {
      '~standard': {
        version: 2,
        vendor: 'future-validator',
        validate: (v: unknown) => ({ value: v }),
      },
    };

    expect(() =>
      defineConfig(futureSchema as unknown as Parameters<typeof defineConfig>[0], {})
    ).toThrow(/Unrecognized Standard Schema version or shape/);

    await expect(
      loadConfig(futureSchema as unknown as Parameters<typeof loadConfig>[0], {})
    ).rejects.toThrow(/Unrecognized Standard Schema version or shape/);
  });
});
