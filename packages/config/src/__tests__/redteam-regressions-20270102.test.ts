import { describe, expect, it } from 'vitest';
import { inspect } from 'node:util';
import { defineConfig, env, loadConfig, parseEnvText } from '../index';
import { dotenvFile, jsonFile } from '../files';

describe('red-team regressions: nested config redaction', () => {
  it('redacts explicit secret Map values when the nested value is inspected directly', () => {
    const secret = 'nested_map_secret_12345';
    const cfg = defineConfig(
      () => ({ credentials: new Map([['apiKey', secret]]) }),
      { secrets: ['credentials'] }
    );
    expect(inspect(cfg.credentials)).not.toContain(secret);
  });

  it('redacts explicit secret Set values when the nested value is inspected directly', () => {
    const secret = 'nested_set_secret_67890';
    const cfg = defineConfig(
      () => ({ signingMaterial: new Set([secret]) }),
      { secrets: ['signingMaterial'] }
    );
    expect(inspect(cfg.signingMaterial)).not.toContain(secret);
  });
});

describe('red-team regressions: configuration input resource limits', () => {
  it('rejects non-finite and invalid maxBytes/maxKeys values in parseEnvText()', () => {
    const badMaxBytes = [Number.NaN, Number.POSITIVE_INFINITY, 1.5, 0, -1];
    const badMaxKeys = [Number.NaN, Number.POSITIVE_INFINITY, 1.5, 0, -1];
    const byteResults = badMaxBytes.map((maxBytes) => {
      try { parseEnvText('A=1', { maxBytes }); return false; } catch { return true; }
    });
    const keyResults = badMaxKeys.map((maxKeys) => {
      try { parseEnvText('A=1', { maxKeys }); return false; } catch { return true; }
    });
    expect({ byteResults, keyResults }).toEqual({
      byteResults: badMaxBytes.map(() => true),
      keyResults: badMaxKeys.map(() => true),
    });
  });

  it('rejects non-finite or invalid maxBytes when creating file config sources', () => {
    const badValues = [Number.NaN, Number.POSITIVE_INFINITY, 1.5, 0, -1];
    const dotenvResults = badValues.map((maxBytes) => {
      try { dotenvFile('.env', { maxBytes }); return false; } catch { return true; }
    });
    const jsonResults = badValues.map((maxBytes) => {
      try { jsonFile('settings.json', { maxBytes }); return false; } catch { return true; }
    });
    expect({ dotenvResults, jsonResults }).toEqual({
      dotenvResults: badValues.map(() => true),
      jsonResults: badValues.map(() => true),
    });
  });
});

describe('red-team regression: bounded remote source timeouts', () => {
  it('rejects NaN timeoutMs before invoking the remote source loader', async () => {
    let called = false;
    await expect(
      loadConfig(
        { TOKEN: env.string() },
        {
          timeoutMs: 1_000,
          from: {
            name: 'hung-vault',
            kind: 'remote',
            timeoutMs: Number.NaN,
            load() {
              called = true;
              return new Promise<Record<string, unknown>>(() => {});
            },
          },
        }
      )
    ).rejects.toThrow(/timeoutMs/i);
    expect(called).toBe(false);
  });
});

describe('red-team regression: explicit env parser budgets', () => {
  it('does not allow NaN maxBytes to accept input larger than the default 1 MiB cap', () => {
    const oversized = `TOKEN=${'x'.repeat(1_100_000)}`;
    expect(() => parseEnvText(oversized, { maxBytes: Number.NaN })).toThrow();
  });

  it('does not allow NaN maxKeys to accept more than the default 4096 keys', () => {
    const oversized = Array.from({ length: 4_097 }, (_, index) => `KEY_${String(index)}=value`).join('\n');
    expect(() => parseEnvText(oversized, { maxKeys: Number.NaN })).toThrow();
  });
});
