import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { defineConfig } from '../index';
import { dotenvFile, jsonFile } from '../files';

class SecretBox {
  readonly apiKey: string;
  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }
}

describe('non-plain config redaction and symlink rejection', () => {
  it('redacts nested Buffer, TypedArray, Error, URL, RegExp, and custom class instances', () => {
    const cfg = defineConfig(
      () => ({
        tokenBuf: Buffer.from('super-secret-buffer-111'),
        tokenArr: new TextEncoder().encode('secret-typed-222'),
        err: new Error('password=error-secret-999'),
        boxed: new SecretBox('custom-class-secret-777'),
        url: new URL('https://alice:url-secret-888@example.com/x'),
        regex: /secret-regex-555/,
      }),
      { secrets: ['tokenBuf', 'tokenArr', 'err', 'boxed', 'regex'] }
    );

    expect(inspect(cfg)).not.toContain('secret-regex-555');
    expect(inspect(cfg.tokenBuf)).not.toContain('73 75 70 65 72');
    expect(JSON.stringify(cfg.tokenBuf)).not.toContain('115,117');
    expect(inspect(cfg.tokenArr)).not.toContain('115');
    expect(inspect(cfg.err)).not.toContain('error-secret-999');
    expect(inspect(cfg.boxed)).not.toContain('custom-class-secret-777');
    expect(inspect(cfg.url)).not.toContain('url-secret-888');
    expect(JSON.stringify(cfg.url)).not.toContain('url-secret-888');
    expect(inspect(cfg.regex)).not.toContain('secret-regex-555');
    expect(cfg.url.hostname).toBe('example.com');
    expect(cfg.boxed instanceof SecretBox).toBe(true);
    expect(cfg.err instanceof Error).toBe(true);
    expect(cfg.regex instanceof RegExp).toBe(true);
  });

  it('refuses to follow symlinks in dotenvFile() and jsonFile()', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nr-config-symlink-'));
    try {
      const realEnv = join(dir, 'real.env');
      const linkEnv = join(dir, '.env');
      writeFileSync(realEnv, 'JWT_SECRET=symlink-secret\n');
      symlinkSync(realEnv, linkEnv);

      const realJson = join(dir, 'real.json');
      const linkJson = join(dir, 'settings.json');
      writeFileSync(realJson, JSON.stringify({ secret: 'symlink-json-secret' }));
      symlinkSync(realJson, linkJson);

      expect(() => dotenvFile(linkEnv).load({ signal: new AbortController().signal, current: {} })).toThrow(/symlink|ELOOP/i);
      expect(() => jsonFile(linkJson).load({ signal: new AbortController().signal, current: {} })).toThrow(/symlink|ELOOP/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
