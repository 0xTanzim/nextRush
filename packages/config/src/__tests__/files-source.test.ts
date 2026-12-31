import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfigSourceError, defineConfig, describeConfig, env } from '../index';
import { envFiles, jsonFile } from '../files';

const dirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nextrush-config-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('@nextrush/config/files — envFiles and jsonFile precedence, test safety, and isolation', () => {
  it('applies 12-factor precedence (.env < .env.<NODE_ENV> < .env.local < runtime env) without mutating process.env', () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, '.env'), 'PORT=3000\nAPP_NAME=base\nONLY_BASE=yes\nOVERRIDE_ME=from-file\n');
    writeFileSync(join(dir, '.env.development'), 'APP_NAME=dev\nPORT=3001\n');
    writeFileSync(join(dir, '.env.local'), 'PORT=3002\nLOCAL_FLAG=true\n');

    const prevOverride = process.env['OVERRIDE_ME'];
    const prevOnlyBase = process.env['ONLY_BASE'];
    process.env['OVERRIDE_ME'] = 'from-runtime-env';
    delete process.env['ONLY_BASE'];

    try {
      const cfg = defineConfig(
        {
          PORT: env.port(),
          APP_NAME: env.string(),
          ONLY_BASE: env.string(),
          LOCAL_FLAG: env.bool(),
          OVERRIDE_ME: env.string(),
        },
        {
          from: envFiles(undefined, { cwd: dir, nodeEnv: 'development' }),
        }
      );

      expect(cfg.PORT).toBe(3002);
      expect(cfg.APP_NAME).toBe('dev');
      expect(cfg.ONLY_BASE).toBe('yes');
      expect(cfg.LOCAL_FLAG).toBe(true);
      expect(cfg.OVERRIDE_ME).toBe('from-runtime-env');
      expect(process.env['ONLY_BASE']).toBeUndefined();
    } finally {
      if (prevOverride === undefined) delete process.env['OVERRIDE_ME'];
      else process.env['OVERRIDE_ME'] = prevOverride;
      if (prevOnlyBase !== undefined) process.env['ONLY_BASE'] = prevOnlyBase;
    }
  });

  it('skips .env.local automatically when nodeEnv is test so local dev credentials never leak into tests', () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, '.env'), 'DB_HOST=test-safe-host\n');
    writeFileSync(join(dir, '.env.local'), 'DB_HOST=dev-laptop-staging-db\n');

    const cfg = defineConfig(
      { DB_HOST: env.string() },
      { from: envFiles(undefined, { cwd: dir, nodeEnv: 'test', includeRuntimeEnv: false }) }
    );

    expect(cfg.DB_HOST).toBe('test-safe-host');
    const manifest = describeConfig(cfg);
    expect(manifest.sources.some((s) => s.name.endsWith('.env.local'))).toBe(false);
  });

  it('loads explicit .env and .json files, enforces optional vs required semantics, and strips prototype keys in JSON', () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, '.env'), 'PORT=4100\n');
    writeFileSync(
      join(dir, 'settings.json'),
      '{"PORT": 4200, "FEATURE": "enabled", "__proto__": {"polluted": true}}'
    );
    writeFileSync(join(dir, 'broken.json'), '{not-json');

    const cfg = defineConfig(
      { PORT: env.port(), FEATURE: env.string() },
      {
        from: [
          ...envFiles(['.env', 'settings.json'], { cwd: dir, includeRuntimeEnv: false }),
          jsonFile(join(dir, 'missing.json'), { optional: true }),
        ],
      }
    );

    expect(cfg.PORT).toBe(4200);
    expect(cfg.FEATURE).toBe('enabled');
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();

    expect(() =>
      defineConfig({ PORT: env.port() }, { from: jsonFile(join(dir, 'missing.json')) })
    ).toThrow(ConfigSourceError);

    try {
      defineConfig({ PORT: env.port() }, { from: jsonFile(join(dir, 'broken.json')) });
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigSourceError);
      expect((err as ConfigSourceError).code).toBe('CONFIG_FILE_PARSE_FAILED');
    }
  });
});
