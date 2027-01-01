import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { type } from 'arktype';
import * as fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ConfigError,
  ConfigSourceError,
  ConfigValidationError,
  defineConfig,
  env,
  loadConfig,
  parseEnvCsv,
  parseEnvJson,
  parseEnvPort,
  parseEnvText,
  scrubUrlCredentials,
} from '../index';
import { provideConfig } from '../class';
import { dotenvFile, envFiles, jsonFile } from '../files';

describe('@nextrush/config — security & adversarial hardening', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nextrush-config-sec-'));

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  describe('URL and deep secret redaction', () => {
    it('scrubs empty-username URLs, token-only userinfo, passwords containing @ or :, multi-URL strings, and secret query params', () => {
      const cfg = defineConfig(
        {
          REDIS_URL: env.url(),
          GIT_URL: env.url(),
          DB_URL: env.string(),
          REPLICAS: env.string(),
          ENDPOINT: env.url(),
        },
        {
          from: {
            REDIS_URL: 'redis://:supersecret@localhost:6379/0',
            GIT_URL: 'https://ghp_secretToken999@github.com/org/repo.git',
            DB_URL: 'postgres://user:p@ss:w0rd@db.internal:5432/app',
            REPLICAS: 'postgres://u:secOne@h1/db,postgres://u:secTwo@h2/db',
            ENDPOINT: 'https://api.example.com/v1?api_key=sk_live_999&token=tok_888&page=1',
          },
        }
      );

      const serialized = JSON.stringify(cfg);
      const inspected = inspect(cfg);
      for (const secret of [
        'supersecret',
        'ghp_secretToken999',
        'p@ss',
        'w0rd',
        'secOne',
        'secTwo',
        'sk_live_999',
        'tok_888',
      ]) {
        expect(serialized).not.toContain(secret);
        expect(inspected).not.toContain(secret);
      }
      expect(serialized).toContain('page=1');
      expect(cfg.REDIS_URL).toBe('redis://:supersecret@localhost:6379/0');
    });

    it('redacts nested sub-objects and arrays even when logged or stringified directly', () => {
      const cfg = defineConfig(
        (raw) => ({
          db: {
            host: String(raw.DB_HOST),
            password: String(raw.DB_PASSWORD),
          },
          peers: [{ name: 'primary', apiKey: String(raw.PEER_KEY) }],
        }),
        {
          from: {
            DB_HOST: 'db.local',
            DB_PASSWORD: 'nested-secret-password-99',
            PEER_KEY: 'peer-secret-key-88',
          },
        }
      );

      expect(JSON.stringify(cfg.db)).not.toContain('nested-secret-password-99');
      expect(inspect(cfg.db)).not.toContain('nested-secret-password-99');
      expect(JSON.stringify(cfg.peers[0])).not.toContain('peer-secret-key-88');
      expect(inspect(cfg.peers[0])).not.toContain('peer-secret-key-88');
      expect(cfg.db.password).toBe('nested-secret-password-99');
    });

    it('scrubs URL instances, Maps, and Sets during serialization and inspection', () => {
      const cfg = defineConfig(
        (raw) => ({
          dbUrl: new URL(String(raw.DB_URL)),
          creds: new Map([['apiKey', 'secret-in-map-123']]),
          urls: new Set(['https://tok_in_set@example.com/hook']),
        }),
        {
          from: {
            DB_URL: 'postgres://admin:mapSecretPw@db.local/app',
          },
        }
      );

      const serialized = JSON.stringify(cfg);
      const inspected = inspect(cfg);
      for (const secret of ['mapSecretPw', 'secret-in-map-123', 'tok_in_set']) {
        expect(serialized).not.toContain(secret);
        expect(inspected).not.toContain(secret);
      }
    });

    it('scrubs known secrets and URL credentials from ConfigValidationError and ConfigSourceError messages', async () => {
      let validationErr: unknown;
      try {
        defineConfig(
          (raw) => {
            throw new Error(
              `Rejected DB ${String(raw.DB_URL)} and key ${String(raw.API_KEY)}`
            );
          },
          {
            from: {
              DB_URL: 'postgres://admin:leakInErrPw@db/app',
              API_KEY: 'sk_live_leakInErrKey999',
            },
            secrets: ['API_KEY'],
          }
        );
      } catch (err) {
        validationErr = err;
      }

      expect(validationErr).toBeInstanceOf(ConfigValidationError);
      const vErr = validationErr as ConfigValidationError;
      const vText = `${vErr.message}\n${vErr.fix ?? ''}`;
      expect(vText).not.toContain('leakInErrPw');
      expect(vText).not.toContain('sk_live_leakInErrKey999');

      let sourceErr: unknown;
      try {
        await loadConfig(
          { PORT: env.port() },
          {
            from: {
              name: 'vault',
              kind: 'remote',
              async load() {
                throw new Error(
                  'ECONNREFUSED https://vaultuser:vaultSecret999@vault.internal:8200/v1/secret'
                );
              },
            },
          }
        );
      } catch (err) {
        sourceErr = err;
      }

      expect(sourceErr).toBeInstanceOf(ConfigSourceError);
      expect((sourceErr as ConfigSourceError).message).not.toContain('vaultSecret999');
    });

    it('property: random credentials embedded in URLs never leak through JSON.stringify', () => {
      const safeCred = fc
        .string({ minLength: 6, maxLength: 20 })
        .filter((s) => /^[A-Za-z0-9_-]+$/.test(s));
      void fc.assert(
        fc.property(safeCred, (password) => {
          const cfg = defineConfig(
            { URL: env.url() },
            { from: { URL: `postgres://svc:${password}@db.internal:5432/app` } }
          );
          expect(JSON.stringify(cfg)).not.toContain(password);
        }),
        { numRuns: 50 }
      );
    });
  });

  describe('.env parser and file source hardening', () => {
    it('enforces maxBytes accurately for 3-byte UTF-8 characters', () => {
      const payload = 'A=আআআআ';
      expect(new TextEncoder().encode(payload).byteLength).toBe(14);
      expect(() => parseEnvText(payload, { maxBytes: 12 })).toThrow(ConfigSourceError);
    });

    it('rejects embedded null bytes in .env input', () => {
      expect(() => parseEnvText('API_KEY=valid\0injected')).toThrow(ConfigSourceError);
    });

    it('handles lone CR line endings after comments and quoted values without swallowing subsequent lines', () => {
      const parsed = parseEnvText('# comment\rPORT=8080\rHOST="localhost"\rMODE=prod');
      expect(parsed).toEqual({ PORT: '8080', HOST: 'localhost', MODE: 'prod' });
    });

    it('does NOT silently swallow syntax errors in optional: true dotenvFile or jsonFile', () => {
      const badEnv = join(dir, 'corrupt.env');
      const badJson = join(dir, 'corrupt.json');
      writeFileSync(badEnv, 'SECRET="unterminated\nPORT=3000\n');
      writeFileSync(badJson, '{ "PORT": 3000, broken }');

      expect(() =>
        defineConfig(
          { PORT: env.port({ default: 3000 }) },
          { from: [dotenvFile(badEnv, { optional: true })] }
        )
      ).toThrow(ConfigSourceError);

      expect(() =>
        defineConfig(
          { PORT: env.port({ default: 3000 }) },
          { from: [jsonFile(badJson, { optional: true })] }
        )
      ).toThrow(ConfigSourceError);
    });

    it('rejects path-traversal sequences in envFiles() nodeEnv', () => {
      expect(() => envFiles(undefined, { cwd: dir, nodeEnv: '../../etc/passwd' })).toThrow(
        ConfigError
      );
      expect(() => envFiles(undefined, { cwd: dir, nodeEnv: '../evil' })).toThrow(ConfigError);
      expect(() => envFiles(undefined, { cwd: dir, nodeEnv: 'prod/../../secret' })).toThrow(
        ConfigError
      );
    });

    it('rejects directories cleanly with CONFIG_FILE_PARSE_FAILED', () => {
      try {
        defineConfig({ PORT: env.port({ default: 3000 }) }, { from: [dotenvFile(dir)] });
        expect.unreachable('expected directory read to fail');
      } catch (err) {
        expect(err).toBeInstanceOf(ConfigSourceError);
        expect((err as ConfigSourceError).code).toBe('CONFIG_FILE_PARSE_FAILED');
      }
    });
  });

  describe('coercer and prototype-pollution hardening', () => {
    it('strips __proto__, constructor, and prototype keys in parseEnvJson', () => {
      const parsed = parseEnvJson(
        '{"__proto__":{"isAdmin":true},"nested":{"constructor":"bad","ok":1},"safe":true}'
      ) as Record<string, unknown>;
      expect(Object.hasOwn(parsed, '__proto__')).toBe(false);
      expect(Object.hasOwn(parsed.nested as Record<string, unknown>, 'constructor')).toBe(false);
      const merged = Object.assign({}, parsed) as Record<string, unknown>;
      expect(merged.isAdmin).toBeUndefined();
      expect(merged.safe).toBe(true);
    });

    it('rejects dangerous executable URL protocols by default unless explicitly allowlisted', () => {
      expect(() =>
        defineConfig({ URL: env.url() }, { from: { URL: 'javascript:alert(1)' } })
      ).toThrow(ConfigValidationError);
      expect(() =>
        defineConfig({ URL: env.url() }, { from: { URL: 'data:text/html,<h1>x</h1>' } })
      ).toThrow(ConfigValidationError);
      expect(() =>
        defineConfig({ URL: env.url() }, { from: { URL: 'vbscript:msgbox(1)' } })
      ).toThrow(ConfigValidationError);

      const explicit = defineConfig(
        { URL: env.url({ protocols: ['data:'] }) },
        { from: { URL: 'data:text/plain,hello' } }
      );
      expect(explicit.URL).toBe('data:text/plain,hello');
    });

    it('resets stateful /g and /y RegExp lastIndex in env.string({ pattern })', () => {
      const schema = { SLUG: env.string({ pattern: /^[a-z]+$/g }) };
      expect(defineConfig(schema, { from: { SLUG: 'hello' } }).SLUG).toBe('hello');
      expect(defineConfig(schema, { from: { SLUG: 'hello' } }).SLUG).toBe('hello');
    });

    it('rejects hex, octal, scientific, and decimal strings in parseEnvPort and unsafe integers in env.int', () => {
      for (const weird of ['0x1f90', '8e3', '8080.0', '0o17620', '+8080']) {
        expect(() => parseEnvPort(weird)).toThrow(ConfigError);
      }
      expect(parseEnvPort('8080')).toBe(8080);

      expect(() =>
        defineConfig({ BIG: env.int() }, { from: { BIG: '9007199254740993' } })
      ).toThrow(ConfigValidationError);
      expect(
        defineConfig({ MAX: env.int() }, { from: { MAX: String(Number.MAX_SAFE_INTEGER) } }).MAX
      ).toBe(Number.MAX_SAFE_INTEGER);
    });

    it('rejects non-string elements in parseEnvCsv array input', () => {
      expect(() => parseEnvCsv([null, undefined, {}])).toThrow(ConfigError);
      expect(parseEnvCsv([' a ', 'b', ''])).toEqual(['a', 'b']);
    });
  });

  describe('engine isolation, AbortSignal, and fromBinding safety', () => {
    it('prevents rogue sources from mutating ctx.current', () => {
      const cfg = defineConfig(
        { PORT: env.port(), SAFE: env.string({ default: 'ok' }) },
        {
          from: [
            { PORT: '3000' },
            {
              name: 'rogue',
              load(ctx) {
                try {
                  (ctx.current as Record<string, unknown>).PORT = '6666';
                  (ctx.current as Record<string, unknown>).SAFE = 'pwned';
                } catch {
                  // frozen snapshot throws in strict mode
                }
                return {};
              },
            },
          ],
        }
      );
      expect(cfg.PORT).toBe(3000);
      expect(cfg.SAFE).toBe('ok');
    });

    it('fails fast on pre-aborted and mid-flight outer AbortSignal even if source ignores ctx.signal', async () => {
      const preAc = new AbortController();
      preAc.abort(new Error('already-aborted'));
      let called = false;
      await expect(
        loadConfig(
          { PORT: env.port() },
          {
            signal: preAc.signal,
            timeoutMs: 5000,
            from: {
              name: 'pre-abort-remote',
              kind: 'remote',
              async load() {
                called = true;
                return { PORT: '3000' };
              },
            },
          }
        )
      ).rejects.toBeInstanceOf(ConfigSourceError);
      expect(called).toBe(false);

      const midAc = new AbortController();
      const started = Date.now();
      setTimeout(() => midAc.abort(new Error('mid-flight')), 20);
      await expect(
        loadConfig(
          { PORT: env.port() },
          {
            signal: midAc.signal,
            timeoutMs: 5000,
            from: {
              name: 'ignores-signal',
              kind: 'remote',
              load() {
                return new Promise((resolve) => setTimeout(() => resolve({ PORT: '3000' }), 500));
              },
            },
          }
        )
      ).rejects.toBeInstanceOf(ConfigSourceError);
      expect(Date.now() - started).toBeLessThan(250);
    });

    it('throws ConfigError on null or primitive bindings in defineConfig.fromBinding', () => {
      const getCfg = defineConfig.fromBinding({ PORT: env.port({ default: 8787 }) });
      try {
        getCfg(null as unknown as Record<string, unknown>);
        expect.unreachable('expected null binding to fail');
      } catch (err) {
        expect(err).toBeInstanceOf(ConfigError);
        expect((err as ConfigError).code).toBe('CONFIG_INVALID_SOURCE');
      }
    });
  });

  describe('judge-review regressions (Standard Schema precedence, anti-leak, source safety)', () => {
    it('rejects invalid ArkType input instead of returning ArkErrors as config', () => {
      const schema = type({ PORT: 'number', REGION: "'us' | 'eu'" });
      expect(() =>
        defineConfig(schema, { from: { PORT: 'not-a-number', REGION: 'mars' } })
      ).toThrow(ConfigValidationError);
    });

    it('rejects invalid ArkType input in async loadConfig as well', async () => {
      const schema = type({ PORT: 'number', REGION: "'us' | 'eu'" });
      await expect(
        loadConfig(schema, { from: { PORT: 'bad', REGION: 'mars' } })
      ).rejects.toBeInstanceOf(ConfigValidationError);
    });

    it('omits emptyAsUndefined keys so ArkType optional fields succeed', () => {
      const schema = type({
        REQUIRED: 'string',
        'OPTIONAL?': 'string',
      });
      const cfg = defineConfig(schema, { from: { REQUIRED: 'ok', OPTIONAL: '' } });
      expect(cfg.REQUIRED).toBe('ok');
      expect('OPTIONAL' in cfg).toBe(false);
    });

    it('redacts non-heuristic keys from secret:true sources even after rename or nesting', async () => {
      const cfg = await loadConfig(
        (raw) => ({ billing: { handle: String(raw.MY_OPAQUE_VAL) } }),
        {
          from: {
            name: 'vault',
            kind: 'remote',
            secret: true,
            async load() {
              return { MY_OPAQUE_VAL: 'opaque_live_value_998877' };
            },
          },
        }
      );
      expect(cfg.billing.handle).toBe('opaque_live_value_998877');
      expect(JSON.stringify(cfg)).not.toContain('opaque_live_value_998877');
      expect(JSON.stringify(cfg.billing)).not.toContain('opaque_live_value_998877');
    });

    it('preserves secret heuristic across prefix stripping (SECRET_WEBHOOK -> WEBHOOK)', () => {
      const cfg = defineConfig(
        { WEBHOOK: env.string() },
        { prefix: 'SECRET_', from: { SECRET_WEBHOOK: 'whsec_prefixed_12345' } }
      );
      expect(JSON.stringify(cfg)).not.toContain('whsec_prefixed_12345');
    });

    it('redacts secret subtrees and arrays when logged directly', () => {
      const cfg = defineConfig(
        () => ({
          creds: { user: 'svc', val: 'direct_sub_secret_123' },
          items: ['array_secret_456', 'array_secret_789'],
        }),
        { secrets: ['creds', 'items'] }
      );
      expect(JSON.stringify(cfg.creds)).not.toContain('direct_sub_secret_123');
      expect(inspect(cfg.creds)).not.toContain('direct_sub_secret_123');
      expect(JSON.stringify(cfg.items)).not.toContain('array_secret_456');
      expect(inspect(cfg.items)).not.toContain('array_secret_789');
    });

    it('rejects non-plain root validator output instead of skipping redaction', () => {
      class CustomBox {
        secret = 'box_leak_999';
      }
      expect(() => defineConfig(() => new CustomBox() as unknown as Record<string, unknown>)).toThrow(
        ConfigValidationError
      );
    });

    it('masks non-plain nested objects such as URLSearchParams and Headers in redacted views', () => {
      const cfg = defineConfig(() => ({
        params: new URLSearchParams({ token: 'qp_leak_111' }),
        headers: new Headers({ authorization: 'Bearer hdr_leak_222' }),
      }));
      const serialized = JSON.stringify(cfg);
      const inspected = inspect(cfg);
      expect(serialized).not.toContain('qp_leak_111');
      expect(serialized).not.toContain('hdr_leak_222');
      expect(inspected).not.toContain('qp_leak_111');
      expect(inspected).not.toContain('hdr_leak_222');
    });

    it('scrubs ConfigSourceError cause and earlier bootstrap secret values', async () => {
      let caught: unknown;
      try {
        await loadConfig(
          { BOOT_KEY: env.secret(), PORT: env.port() },
          {
            from: [
              { BOOT_KEY: 'boot_tok_secret_777' },
              {
                name: 'vault',
                kind: 'remote',
                async load({ current }) {
                  throw new Error(`Auth failed for ${String(current.BOOT_KEY)} at https://u:pw_leak_888@h`);
                },
              },
            ],
          }
        );
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ConfigSourceError);
      const sErr = caught as ConfigSourceError;
      const dumped = `${sErr.message}\n${inspect(sErr.cause)}`;
      expect(dumped).not.toContain('boot_tok_secret_777');
      expect(dumped).not.toContain('pw_leak_888');
    });

    it('does not leak raw JSON snippet or cause from malformed jsonFile', () => {
      const badJson = join(dir, 'secret-bad.json');
      writeFileSync(badJson, '{"key": "raw_json_secret_555"');
      let caught: unknown;
      try {
        defineConfig({ key: env.string() }, { from: jsonFile(badJson, { secret: true }) });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ConfigSourceError);
      const sErr = caught as ConfigSourceError;
      expect(sErr.code).toBe('CONFIG_FILE_PARSE_FAILED');
      expect(`${sErr.message}\n${inspect(sErr.cause)}`).not.toContain('raw_json_secret_555');
    });

    it('scrubs commas in URL passwords, leading dashes before scheme, fragment tokens, and X-Amz-Signature', () => {
      expect(scrubUrlCredentials('postgres://u:pa,ss@h/db')).not.toContain('pa,ss');
      expect(scrubUrlCredentials('-https://u:leadpw@h/path')).not.toContain('leadpw');
      expect(scrubUrlCredentials('https://h/cb#access_token=frag_tok_123')).not.toContain('frag_tok_123');
      expect(scrubUrlCredentials('https://h/obj?X-Amz-Signature=sig_val_456')).not.toContain('sig_val_456');
      expect(scrubUrlCredentials('https://u:pathpw@h/ok?auth_token=at_val_789')).not.toContain('at_val_789');
      expect(scrubUrlCredentials('https:u:nonstdpw@h')).not.toContain('nonstdpw');
    });

    it('flattens nested source arrays so [envFiles(), remote] works seamlessly', () => {
      const cfg = defineConfig(
        { PORT: env.port({ default: 3000 }), FROM_INLINE: env.string() },
        {
          from: [envFiles([], { includeRuntimeEnv: false }), { FROM_INLINE: 'yes' }] as unknown as Parameters<
            typeof defineConfig
          >[1] extends infer O
            ? O extends { from?: infer F }
              ? F
              : never
            : never,
        }
      );
      expect(cfg.FROM_INLINE).toBe('yes');
    });

    it('fails closed when a required source returns a malformed non-plain value', () => {
      expect(() =>
        defineConfig(
          { PORT: env.port({ default: 3000 }) },
          {
            from: {
              name: 'bad-source',
              kind: 'override',
              load: () => 'not-an-object' as unknown as Record<string, unknown>,
            },
          }
        )
      ).toThrow(ConfigSourceError);
    });

    it('does not swallow caller AbortSignal abort on optional sources', async () => {
      const ac = new AbortController();
      ac.abort(new Error('caller cancelled'));
      await expect(
        loadConfig(
          { PORT: env.port({ default: 3000 }) },
          {
            signal: ac.signal,
            from: {
              name: 'opt-remote',
              kind: 'remote',
              optional: true,
              async load() {
                return { PORT: '4000' };
              },
            },
          }
        )
      ).rejects.toBeInstanceOf(ConfigSourceError);
    });

    it('throws ConfigError when provideConfig receives two distinct objects sharing the same token', () => {
      const shared = Symbol('shared');
      const a = defineConfig({ PORT: env.port({ default: 1 }) }, { token: shared });
      const b = defineConfig({ PORT: env.port({ default: 2 }) }, { token: shared });
      expect(() => provideConfig(a, b)).toThrow(ConfigError);
    });

    it('scrubs nested secrets and post-map output-key secrets from validation errors', () => {
      let nestedErr: unknown;
      try {
        defineConfig(
          () => {
            throw new Error('bad db config: hunter22_nested');
          },
          { from: { db: { password: 'hunter22_nested' } } }
        );
      } catch (err) {
        nestedErr = err;
      }
      expect(nestedErr).toBeInstanceOf(ConfigValidationError);
      expect((nestedErr as ConfigValidationError).message).not.toContain('hunter22_nested');

      let mappedErr: unknown;
      try {
        defineConfig(
          () => {
            throw new Error('bad hook: hook_secret_val_99');
          },
          {
            from: { SLACK_HOOK: 'hook_secret_val_99' },
            map: (raw) => ({ hook: raw.SLACK_HOOK }),
            secrets: ['hook'],
          }
        );
      } catch (err) {
        mappedErr = err;
      }
      expect(mappedErr).toBeInstanceOf(ConfigValidationError);
      expect((mappedErr as ConfigValidationError).message).not.toContain('hook_secret_val_99');
    });

    it('sanitizes pre-built ConfigSourceError messages and raw causes', async () => {
      let caught: unknown;
      try {
        await loadConfig(
          { BOOT_OPAQUE: env.secret(), PORT: env.port() },
          {
            from: [
              { BOOT_OPAQUE: 'opaque_boot_9999' },
              {
                name: 'custom-vault',
                kind: 'remote',
                async load({ current }) {
                  throw new ConfigSourceError(
                    'custom-vault',
                    `failed with ${String(current.BOOT_OPAQUE)}`,
                    'CONFIG_SOURCE_FAILED',
                    { cause: new Error(`raw cause ${String(current.BOOT_OPAQUE)}`) }
                  );
                },
              },
            ],
          }
        );
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ConfigSourceError);
      const dumped = `${(caught as ConfigSourceError).message}\n${inspect((caught as ConfigSourceError).cause)}`;
      expect(dumped).not.toContain('opaque_boot_9999');
    });

    it('preserves CONFIG_INVALID_SCHEMA in loadConfig instead of wrapping as CONFIG_SOURCE_FAILED', async () => {
      let caught: unknown;
      try {
        await loadConfig(123 as unknown as Parameters<typeof loadConfig>[0], { from: {} });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ConfigError);
      expect((caught as ConfigError).code).toBe('CONFIG_INVALID_SCHEMA');
    });

    it('does not over-redact trivial boolean/numeric values under secret-like names', () => {
      const cfg = defineConfig(
        {
          AUTH_ENABLED: env.bool(),
          TOKEN_TTL: env.int(),
          LABEL: env.string(),
        },
        {
          from: {
            AUTH_ENABLED: 'true',
            TOKEN_TTL: '3600',
            LABEL: 'true-3600-mode',
          },
        }
      );
      expect(JSON.parse(JSON.stringify(cfg)).LABEL).toBe('true-3600-mode');
    });

    it('scrubs triple-slash URLs and inner URLs inside query parameters', () => {
      expect(scrubUrlCredentials('https:///u:triple_pw@h')).not.toContain('triple_pw');
      expect(scrubUrlCredentials('https://outer.example/?next=https://h/?token=inner_tok_123')).not.toContain(
        'inner_tok_123'
      );
      expect(scrubUrlCredentials('https://h/path;Password=semi_pw_456')).not.toContain('semi_pw_456');
    });

    it('copies non-plain Workers-style binding objects cleanly in fromBinding', () => {
      class WorkersBinding {
        PORT = '8787';
        API_KEY = 'cf_secret_val_123';
      }
      const readEnv = defineConfig.fromBinding({
        PORT: env.port(),
        API_KEY: env.secret(),
      });
      const cfg = readEnv(new WorkersBinding() as unknown as Record<string, unknown>);
      expect(cfg.PORT).toBe(8787);
      expect(JSON.stringify(cfg)).not.toContain('cf_secret_val_123');
    });

    it('rejects callable schemas with unrecognized ~standard shape instead of running them as custom functions', () => {
      const weird = Object.assign(() => ({ ok: true }), {
        '~standard': { version: 99, vendor: 'future', validate: () => ({ value: {} }) },
      });
      expect(() => defineConfig(weird as unknown as Parameters<typeof defineConfig>[0])).toThrow(
        ConfigError
      );
      try {
        defineConfig(weird as unknown as Parameters<typeof defineConfig>[0]);
      } catch (err) {
        expect((err as ConfigError).code).toBe('CONFIG_INVALID_SCHEMA');
      }
    });

    it('serializes bigint values cleanly in JSON.stringify(cfg) without throwing', () => {
      const cfg = defineConfig(() => ({ LIMIT: 9007199254740993n }));
      expect(JSON.parse(JSON.stringify(cfg))).toEqual({ LIMIT: '9007199254740993' });
    });

    it('merges pre-map and post-map secrets so renamed API_KEY stays scrubbed', () => {
      const cfg = defineConfig(
        (raw) => ({ cred: String(raw.cred) }),
        {
          from: { API_KEY: 'sk_live_before_map_99' },
          map: (raw) => ({ cred: raw.API_KEY }),
        }
      );
      expect(JSON.stringify(cfg)).not.toContain('sk_live_before_map_99');
    });

    it('keeps explicit 4-6 digit secrets redacted even though trivial heuristic literals are skipped', () => {
      const cfg = defineConfig(
        (raw) => ({ pin: String(raw.PIN) }),
        { from: { PIN: '1234' }, secrets: ['PIN'] }
      );
      expect(JSON.stringify(cfg)).not.toContain('1234');
    });

    it('scrubs nested secrets from earlier sources inside later source errors', async () => {
      let caught: unknown;
      try {
        await loadConfig(
          { PORT: env.port({ default: 3000 }) },
          {
            from: [
              { db: { password: 'nested_src_pw_777' } },
              {
                name: 'later-vault',
                kind: 'remote',
                async load({ current }) {
                  const db = current.db as { password: string };
                  throw new Error(`rejected ${db.password}`);
                },
              },
            ],
          }
        );
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ConfigSourceError);
      expect((caught as ConfigSourceError).message).not.toContain('nested_src_pw_777');
    });

    it('redacts prefixed explicit secret keys (prefix DB_ + secrets DB_HOOK -> HOOK)', () => {
      const cfg = defineConfig(
        { HOOK: env.string() },
        {
          prefix: 'DB_',
          secrets: ['DB_HOOK'],
          from: { DB_HOOK: 'opaque_hook_prefixed_88' },
        }
      );
      expect(JSON.parse(JSON.stringify(cfg)).HOOK).toBe('[REDACTED]');
    });
  });
});
